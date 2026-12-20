import { expect, test, type Locator, type Page, type Request } from '@playwright/test'
import { readFile, readdir, unlink } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { Pool } from 'pg'
import { loadApiSettings } from '../../apps/api/src/config/env'

import sharp from 'sharp'

async function thumbnailPixels(image: Locator) {
  await expect(image).toBeVisible({ timeout: 35000 })
  return image.evaluate(async element => {
    const image = element as HTMLImageElement
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const drawing = canvas.getContext('2d')!
    drawing.drawImage(image, 0, 0)
    const pixels = drawing.getImageData(0, 0, canvas.width, canvas.height).data
    let magenta = 0
    let green = 0
    let blue = 0
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index] > 180 && pixels[index + 1] < 100 && pixels[index + 2] > 180) magenta++
      if (pixels[index] < 100 && pixels[index + 1] > 180 && pixels[index + 2] < 100) green++
      if (pixels[index] < 100 && pixels[index + 1] < 100 && pixels[index + 2] > 180) blue++
    }
    return { width: canvas.width, height: canvas.height, magenta, green, blue }
  })
}

async function observeThumbnails(page: Page) {
  await page.addInitScript(() => {
    const active = new Set<string>()
    const revoked: string[] = []
    const created: { url: string; size: number }[] = []
    const requests: { url: string; abortRequested: boolean; terminal: string; processed: boolean }[] = []
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = blob => {
      const url = create(blob)
      active.add(url)
      created.push({ url, size: blob instanceof Blob ? blob.size : -1 })
      return url
    }
    URL.revokeObjectURL = url => { active.delete(url); revoked.push(url); revoke(url) }
    Object.defineProperty(window, 'thumbnailProbe', { value: { active, revoked, created, requests, lateUrl: '' } })
    const nativeFetch = window.fetch.bind(window)
    window.fetch = async (input, options) => {
      const url = input instanceof Request ? input.url : String(input)
      if (!url.includes('/thumbnail?revision=')) return nativeFetch(input, options)
      const entry = { url, abortRequested: false, terminal: '', processed: false }
      requests.push(entry)
      const signal = options?.signal
      const abort = () => { entry.abortRequested = true }
      signal?.addEventListener('abort', abort, { once: true })
      const settled = (terminal: string) => {
        entry.terminal = terminal
        signal?.removeEventListener('abort', abort)
        // A queued task runs after the resolved/rejected body and its application
        // promise continuations drain; this observes handling, not elapsed time.
        const channel = new MessageChannel()
        channel.port1.onmessage = () => {
          entry.processed = true
          channel.port1.close()
          channel.port2.close()
        }
        channel.port2.postMessage(null)
      }
      try {
        // One explicit test path keeps transport alive after the component aborts,
        // so the invalidation guard is tested separately from native cancellation.
        const late = Reflect.get(window, 'thumbnailProbe').lateUrl === url
        const response = await nativeFetch(input, late ? { ...options, signal: undefined } : options)
        const read = response.arrayBuffer.bind(response)
        response.arrayBuffer = async () => {
          try {
            const bytes = await read()
            settled('body-read')
            return bytes
          } catch (error) {
            settled(signal?.aborted ? 'aborted' : 'failed')
            throw error
          }
        }
        return response
      } catch (error) {
        settled(signal?.aborted ? 'aborted' : 'failed')
        throw error
      }
    }
  })
}

async function login(page: Page, account: string) {
  await page.getByLabel('RefOne 账号', { exact: true }).fill(account)
  await page.getByLabel('密码', { exact: true }).fill(account + '-test')
  await page.getByRole('button', { name: '登录', exact: true }).click()
}

test('手机菜单进入我的设计，登录后回到本人空列表并能去选商品', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/products')
  await page.getByRole('button', { name: '打开菜单' }).click()
  const link = page.getByRole('link', { name: '我的设计' })
  await expect(link).toHaveAttribute('href', '/my-designs')
  await link.click()
  await expect(page).toHaveURL(/\/login\?/)
  await login(page, 'demo-b')
  await expect(page).toHaveURL(/\/my-designs$/)
  await expect(page.getByRole('main')).toContainText('还没有保存的设计')
  await expect(page.getByTestId('design-usage')).toHaveText('已用 0 / 100 份')
  await page.getByRole('link', { name: '去选商品' }).click()
  await expect(page).toHaveURL(/\/products$/)
})

test('本人作品按保存规格展示，重试可恢复，换号后迟到的列表不会覆盖新账号', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/login?returnTo=//example.invalid')
  await login(page, 'demo-a')
  await expect(page).toHaveURL(/\/products$/)
  await page.goto('/editor/1?variant=2')
  await page.getByTestId('add-text').click()
  await page.getByRole('button', { name: '改名', exact: true }).click()
  const title = '红色裁判哨练习款'.repeat(5)
  await page.locator('#design-name').fill(title)
  await page.getByRole('button', { name: '确定', exact: true }).click()
  await page.getByRole('button', { name: '保存设计' }).click()
  await expect(page.getByTestId('save-message')).toHaveText('已保存')
  await page.goto('/products')
  const endpoint = '**/api/v2/designs'
  await page.route(endpoint, route => route.fulfill({ status: 503, body: 'private upstream error' }), { times: 1 })
  const nav = page.getByRole('link', { name: '我的设计' })
  await nav.focus()
  await page.keyboard.press('Enter')
  await expect(nav).toHaveAttribute('aria-current', 'page')
  const main = page.getByRole('main')
  await expect(main).toContainText('无法加载设计列表')
  await expect(main).not.toContainText('private upstream error')
  const list = page.waitForResponse(endpoint)
  await main.getByRole('button', { name: '重试' }).click()
  const response = await list
  expect(response.status()).toBe(200)
  const [saved] = (await response.json()).data.items
  expect(saved.variantId).toBe('2')
  const card = main.getByRole('listitem').filter({ hasText: title })
  await expect(card).toContainText(saved.product.name)
  await expect(page.getByTestId('design-usage')).toHaveText('已用 1 / 100 份')
  await expect(card).toContainText('红色')
  await expect(card.getByTestId('design-thumbnail')).toBeVisible()
  const time = await page.evaluate(updated => new Date(updated).toLocaleString('zh-CN', {
    dateStyle: 'short', timeStyle: 'short',
  }), saved.updated)
  await expect(card).toContainText(time)
  await expect.poll(() => card.locator('img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const [width, columns] of [[320, 1], [390, 2], [768, 3], [1024, 4], [1280, 4]] as const) {
      await page.setViewportSize({ width, height: 844 })
      await expect(card.getByRole('heading')).toHaveText(title)
      await expect(card).toBeVisible()
      await expect.poll(() => main.locator('ul').evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length)).toBe(columns)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
  }

  const other = await context.newPage()
  await other.goto('/products')
  let markHeld!: () => void
  let release!: () => void
  const held = new Promise<void>(resolve => { markHeld = resolve })
  const released = new Promise<void>(resolve => { release = resolve })
  await page.route(endpoint, async route => {
    const original = await route.fetch()
    expect(await original.text()).toContain(title)
    markHeld()
    await released
    await route.fulfill({ response: original, headers: { ...original.headers(), 'x-test-delayed': '1' } })
  }, { times: 1 })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await held
  await expect(card).toHaveCount(0)
  await other.locator('header [aria-haspopup="menu"]').click()
  await other.getByRole('menuitem', { name: '退出登录' }).click()
  await expect(other.getByRole('button', { name: '登录', exact: true })).toBeVisible()
  await other.goto('/login')
  await login(other, 'demo-b')
  await expect(other).toHaveURL(/\/products$/)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(main).toContainText('还没有保存的设计')
  await expect(page.getByTestId('design-usage')).toHaveText('已用 0 / 100 份')
  await expect(page.locator('header')).toContainText('练习客户 B')
  const delayed = page.waitForResponse(result => result.headers()['x-test-delayed'] === '1')
  release()
  await (await delayed).finished()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(main).toContainText('还没有保存的设计')
  await expect(card).toHaveCount(0)
  await expect(main.locator('img')).toHaveCount(0)
  await page.locator('header [aria-haspopup="menu"]').click()
  await page.getByRole('menuitem', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login\?/)
})

test('同款不同图文按设计和修订显示真实 PNG，损坏图片降级，换号取消及迟到结果均释放引用', async ({ page, context }) => {
  test.setTimeout(90000)
  await observeThumbnails(page)
  await page.goto('/login')
  await login(page, 'demo-a')
  await expect(page).toHaveURL(/\/products$/)
  const ids: string[] = []
  for (const [name, color] of [['洋红练习稿', '#ff00ff'], ['绿色练习稿', '#00ff00']]) {
    await page.goto('/editor/1?variant=2')
    await page.getByTestId('add-text').click()
    const text = color === '#ff00ff' ? '甲' : '乙'
    await page.getByTestId('layer-text').fill(text)
    await page.getByLabel('横向位置（mm）', { exact: true }).fill('5')
    await page.getByLabel('纵向位置（mm）', { exact: true }).fill('5')
    await page.getByLabel('字号（mm）', { exact: true }).fill('20')
    await page.getByLabel('文字颜色', { exact: true }).fill(color)
    await page.getByRole('button', { name: '改名', exact: true }).click()
    await page.locator('#design-name').fill(name)
    await page.getByRole('button', { name: '确定', exact: true }).click()
    const saved = page.waitForResponse(response => response.url().endsWith('/v2/designs') && response.request().method() === 'POST')
    await page.getByRole('button', { name: '保存设计' }).click()
    const response = await saved
    expect(response.request().postDataJSON().document.regions[0].layers[0]).toMatchObject({ color, fontSizeMm: 20, text })
    ids.push((await response.json()).data.designId)
    await expect(page.getByTestId('save-message')).toHaveText('已保存')
  }
  const firstEndpoint = '**/api/v2/designs/' + ids[0] + '/thumbnail?revision=1'
  const secondEndpoint = '**/api/v2/designs/' + ids[1] + '/thumbnail?revision=1'
  await page.route(firstEndpoint, route => route.fulfill({ status: 202, contentType: 'application/json', json: { ok: true, data: { status: 'pending' }, meta: {} } }), { times: 1 })
  await page.goto('/my-designs')
  const card = (id: string) => page.getByRole('listitem').filter({ has: page.locator('a[href="/my-designs/' + id + '"]') })
  await expect(card(ids[0])).toContainText('缩略图生成中')
  const images = page.getByRole('listitem').filter({
    has: page.locator('a[href="/my-designs/' + ids[0] + '"], a[href="/my-designs/' + ids[1] + '"]'),
  }).getByTestId('design-thumbnail')
  await expect(images).toHaveCount(2, { timeout: 35000 })
  const firstPixels = await thumbnailPixels(card(ids[0]).getByTestId('design-thumbnail'))
  const secondPixels = await thumbnailPixels(card(ids[1]).getByTestId('design-thumbnail'))
  for (const pixels of [firstPixels, secondPixels]) expect(Math.max(pixels.width, pixels.height)).toBe(512)
  // Each design owns its expected text color; swapping the two images must fail.
  expect(firstPixels.magenta).toBeGreaterThan(10)
  expect(firstPixels.green).toBe(0)
  expect(firstPixels.blue).toBe(0)
  expect(secondPixels.green).toBeGreaterThan(10)
  expect(secondPixels.magenta).toBe(0)
  expect(secondPixels.blue).toBe(0)

  await card(ids[0]).getByRole('link', { name: /继续编辑/ }).click()
  await page.getByRole('option', { name: '甲', exact: true }).click()
  await page.getByTestId('layer-text').fill('更新甲')
  await page.getByLabel('文字颜色', { exact: true }).fill('#0000ff')
  const updated = page.waitForResponse(response => response.url().endsWith('/v2/designs/' + ids[0]) && response.request().method() === 'PUT')
  await page.getByRole('button', { name: '保存设计' }).click()
  const write = await updated
  expect(write.request().postDataJSON().document.regions[0].layers[0]).toMatchObject({ text: '更新甲', color: '#0000ff' })
  expect((await write.json()).data).toMatchObject({ designId: ids[0], revision: 2 })
  await expect(page.getByTestId('save-message')).toHaveText('已保存')
  const revisedImage = page.waitForResponse(response => response.url().endsWith('/v2/designs/' + ids[0] + '/thumbnail?revision=2') && response.status() === 200)
  await page.getByRole('link', { name: '返回我的设计' }).click()
  await revisedImage
  await expect(card(ids[0])).toContainText('修订 2')
  const revisedPixels = await thumbnailPixels(card(ids[0]).getByTestId('design-thumbnail'))
  expect(revisedPixels.blue).toBeGreaterThan(10)
  expect(revisedPixels.green).toBe(0)
  expect(revisedPixels.magenta).toBe(0)
  expect(Math.max(revisedPixels.width, revisedPixels.height)).toBe(512)
  const unchangedPixels = await thumbnailPixels(card(ids[1]).getByTestId('design-thumbnail'))
  expect(unchangedPixels.green).toBeGreaterThan(10)
  expect(unchangedPixels.blue).toBe(0)
  expect(unchangedPixels.magenta).toBe(0)

  // Non-empty HTTP 200 image/png must still recover if browser decoding fails.
  await page.route(secondEndpoint, route => route.fulfill({ status: 200, contentType: 'image/png', body: 'not a decodable PNG' }), { times: 1 })
  await page.goto('/products')
  await page.goto('/my-designs')
  await expect(card(ids[1])).toContainText('缩略图暂不可用，商品图占位')
  await expect(card(ids[1]).getByTestId('design-thumbnail')).toHaveCount(0)
  const corruptUrls = await page.evaluate(() => {
    const probe = Reflect.get(window, 'thumbnailProbe')
    return probe.created.filter((entry: { size: number }) => entry.size === 'not a decodable PNG'.length)
      .map((entry: { url: string }) => ({ revoked: probe.revoked.includes(entry.url), active: probe.active.has(entry.url) }))
  })
  expect(corruptUrls).toEqual([{ revoked: true, active: false }])
  expect(await card(ids[1]).locator('img').evaluate(async element => {
    const image = element as HTMLImageElement
    await image.decode()
    return image.naturalWidth > 0
  })).toBe(true)

  await page.route(secondEndpoint, route => route.fulfill({ status: 404, contentType: 'application/json', json: { ok: false, error: { code: 'not_found', message: '缩略图不存在' }, meta: {} } }))
  await page.goto('/products')
  await page.goto('/my-designs')
  await expect(card(ids[1])).toContainText('暂无作品缩略图，商品图占位')
  await page.unroute(secondEndpoint)
  const retried = page.waitForResponse(response => response.url().endsWith('/designs/' + ids[1] + '/thumbnail?revision=1') && response.request().method() === 'POST')
  await card(ids[1]).getByRole('button', { name: /重试缩略图/ }).click()
  expect((await retried).status()).toBe(202)
  const regenerated = await thumbnailPixels(card(ids[1]).getByTestId('design-thumbnail'))
  expect(regenerated.green).toBeGreaterThan(10)
  expect(regenerated.blue).toBe(0)
  await expect(card(ids[1])).toContainText('修订 1')
  await page.route(secondEndpoint, route => route.fulfill({ status: 404, json: { ok: false, error: { code: 'not_found' } } }))
  await page.reload()
  await expect(card(ids[1])).toContainText('暂无作品缩略图，商品图占位')
  await card(ids[1]).getByRole('link', { name: /继续编辑/ }).click()
  await expect(page).toHaveURL('/my-designs/' + ids[1])
  await expect(page.getByTestId('layer-count')).toHaveText('1 / 20')
  await page.unroute(secondEndpoint)

  const currentEndpoint = '**/api/v2/designs/' + ids[0] + '/thumbnail?revision=2'
  const currentPath = '/api/v2/designs/' + ids[0] + '/thumbnail?revision=2'
  const other = await context.newPage()
  await other.goto('/products')
  for (const late of [false, true]) {
    if (late) {
      await other.locator('header [aria-haspopup="menu"]').click()
      await other.getByRole('menuitem', { name: '退出登录' }).click()
      await other.goto('/login')
      await login(other, 'demo-a')
      await expect(other).toHaveURL(/\/products$/)
      await page.goto('/my-designs')
      await expect(images).toHaveCount(2, { timeout: 35000 })
      await card(ids[1]).getByRole('link', { name: /继续编辑/ }).click()
    }
    // Install application probes and request terminal listeners before interception.
    await page.evaluate(({ late, currentPath }) => {
      const probe = Reflect.get(window, 'thumbnailProbe')
      probe.requests.length = 0
      probe.lateUrl = late ? currentPath : ''
    }, { late, currentPath })
    const terminal = new Promise<{ kind: string; error?: string }>(resolve => {
      const finish = (request: Request, kind: string) => {
        if (!request.url().endsWith(currentPath)) return
        page.off('requestfailed', failed)
        page.off('requestfinished', finished)
        resolve({ kind, error: request.failure()?.errorText })
      }
      const failed = (request: Request) => finish(request, 'failed')
      const finished = (request: Request) => finish(request, 'finished')
      page.on('requestfailed', failed)
      page.on('requestfinished', finished)
    })
    let release!: () => void
    let markHeld!: () => void
    let markHandled!: () => void
    const held = new Promise<void>(resolve => { markHeld = resolve })
    const released = new Promise<void>(resolve => { release = resolve })
    const handled = new Promise<void>(resolve => { markHandled = resolve })
    await page.route(currentEndpoint, async route => {
      try {
        const response = await route.fetch()
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('image/png')
        expect(response.headers()['cache-control']).toContain('no-store')
        expect(route.request().headers()['x-expected-account']).toBeTruthy()
        markHeld()
        await released
        await route.fulfill({ response })
      } finally {
        markHandled()
      }
    }, { times: 1 })
    await page.getByRole('link', { name: '返回我的设计' }).click()
    await held
    await expect(card(ids[1]).getByTestId('design-thumbnail')).toBeVisible({ timeout: 35000 })
    const activeBefore = await page.evaluate(() => [...Reflect.get(window, 'thumbnailProbe').active] as string[])
    expect(activeBefore.length).toBeGreaterThan(0)
    await other.locator('header [aria-haspopup="menu"]').click()
    await other.getByRole('menuitem', { name: '退出登录' }).click()
    await other.goto('/login')
    await login(other, 'demo-b')
    await expect(other).toHaveURL(/\/products$/)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('header')).toContainText('练习客户 B')
    await expect(card(ids[0])).toHaveCount(0)
    release()
    await handled
    const outcome = await terminal
    expect(outcome.kind).toBe(late ? 'finished' : 'failed')
    if (!late) expect(outcome.error).toMatch(/abort|cancel/i)
    await expect.poll(() => page.evaluate(currentPath => {
      const entry = Reflect.get(window, 'thumbnailProbe').requests.find((entry: { url: string }) => entry.url === currentPath)
      return entry && { abortRequested: entry.abortRequested, terminal: entry.terminal, processed: entry.processed }
    }, currentPath)).toEqual({ abortRequested: true, terminal: late ? 'body-read' : 'aborted', processed: true })
    await expect(images).toHaveCount(0)
    await expect(page.getByRole('main').locator('img')).toHaveCount(0)
    expect(await page.evaluate(() => Reflect.get(window, 'thumbnailProbe').active.size)).toBe(0)
    const revoked = await page.evaluate(() => Reflect.get(window, 'thumbnailProbe').revoked as string[])
    for (const url of activeBefore) expect(revoked).toContain(url)
  }
  await other.close()
})

test('失焦后单击展开的卡片恢复图层和规格，取消保留修改，保存后列表显示新修订', async ({ page }) => {
  await page.goto('/editor/1?variant=2')
  const add = page.getByTestId('add-text')
  const save = page.getByRole('button', { name: '保存设计' })
  await add.click()
  await page.getByLabel('字体倾斜（°）').fill('8')
  await page.getByLabel('文字间距（%）').fill('5')
  await page.getByLabel('段落间距（%）').fill('12')
  await page.getByLabel('弯曲（度）').fill('-60')
  await save.click()
  const created = page.waitForResponse(response => response.url().endsWith('/v2/designs') && response.request().method() === 'POST')
  await login(page, 'demo-b')
  await expect(page.getByTestId('save-message')).toHaveText('已保存')
  const initial = await created
  const { designId } = (await initial.json()).data
  const detail = '**/api/v2/designs/' + designId
  const path = '/my-designs/' + designId
  // 将真实保存的设计排在第 13 项，复核身份时仍应能点击展开后的卡片。
  const fillerIds = Array.from({ length: 12 }, () => crypto.randomUUID())
  await page.route('**/api/v2/designs', async route => {
    const response = await route.fetch()
    const body = await response.json()
    const filler = fillerIds.map((id, index) => ({
      ...body.data.items[0], designId: id, designName: '练习稿 ' + index,
      product: { ...body.data.items[0].product, id: '9876', name: '另一款练习哨' },
    }))
    body.data.items.unshift(...filler)
    await route.fulfill({ response, json: body })
  }, { times: 2 })
  await page.goto('/my-designs')
  const card = page.getByRole('listitem').filter({ has: page.locator('a[href="' + path + '"]') })
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(12)
  await expect(card).toHaveCount(0)
  const filter = page.getByLabel('按商品筛选')
  await filter.selectOption('9876')
  const designSearch = page.getByRole('searchbox', { name: '搜索设计名称' })
  await designSearch.fill('练习稿 11')
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1)
  await expect(page.locator('header').getByLabel('商品名称或编号')).toHaveValue('')
  await expect(page.getByTestId('design-usage')).toHaveText('已用 1 / 100 份')
  await filter.selectOption('1')
  await expect(page.getByText('没有匹配的设计')).toBeVisible()
  await designSearch.fill('')
  await expect(card).toBeVisible()
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: '加载更多' }).click()
  await expect(card).toContainText('修订 1')
  await expect(card).toContainText('红色')
  const link = card.getByRole('link', { name: /继续编辑/ })
  await link.hover()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.down()
  const identity = page.waitForResponse('**/api/v1/session')
  const refreshed = page.waitForResponse('**/api/v2/designs')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect((await identity).status()).toBe(200)
  await (await refreshed).finished()
  await expect(link).toBeVisible()
  const opened = page.waitForResponse(detail)
  await page.mouse.up()
  await expect(page).toHaveURL(path)
  const original = (await (await opened).json()).data
  expect(original).toMatchObject({ designId, variantId: '2', revision: 1, document: initial.request().postDataJSON().document })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(original.product.name)
  await expect(page.getByTestId('save-state')).toContainText('红色')
  const layers = page.getByTestId('layer-count')
  await expect(layers).toHaveText('1 / 20')
  await add.click()
  await page.getByRole('button', { name: '我的设计' }).click()
  const library = page.getByRole('dialog', { name: '我的设计' })
  await library.getByRole('button', { name: '打开', exact: true }).first().click()
  const cancel = page.getByRole('button', { name: '取消', exact: true })
  await cancel.click()
  await library.getByRole('button', { name: '返回编辑' }).click()
  await expect(layers).toHaveText('2 / 20')
  await expect(page.getByTestId('save-state')).toContainText('未保存更改')
  const back = page.getByRole('link', { name: '返回我的设计' })
  await back.click()
  await cancel.click()
  await expect(layers).toHaveText('2 / 20')
  await expect(page.getByTestId('save-state')).toContainText('未保存更改')
  const updated = page.waitForResponse(detail)
  await save.click()
  const write = await updated
  expect(write.request().method()).toBe('PUT')
  expect(write.request().postDataJSON().expectedRevision).toBe(1)
  expect((await write.json()).data).toMatchObject({ designId, revision: 2 })
  await expect(page.getByTestId('save-message')).toHaveText('已保存')
  await back.click()
  await expect(card).toContainText('修订 2')
  await link.press('Enter')
  await expect(layers).toHaveText('2 / 20')
  await back.click()

  await card.getByRole('button', { name: /^更多操作/ }).click()
  await page.getByRole('button', { name: '改名', exact: true }).click()
  await expect(page.locator('#design-name')).toHaveValue(original.designName || original.product.name)
  await page.locator('#design-name').fill('训练用红哨')
  await page.getByRole('button', { name: '确定', exact: true }).click()
  const renamed = page.waitForResponse(detail)
  await save.click()
  expect((await renamed).request().postDataJSON()).toMatchObject({ expectedRevision: 2, designName: '训练用红哨' })
  await back.click()
  await expect(card.getByRole('heading')).toHaveText('训练用红哨')
  await expect(card).toContainText('修订 3')

  await card.getByRole('button', { name: /^更多操作/ }).click()
  await page.getByRole('button', { name: '复制', exact: true }).click()
  await expect(page.getByTestId('save-message')).toContainText('副本尚未保存')
  const copied = page.waitForResponse(response => response.url().endsWith('/v2/designs') && response.request().method() === 'POST')
  await save.click()
  const copyResponse = await copied
  expect(copyResponse.status()).toBe(200)
  expect(copyResponse.request().postDataJSON()).toMatchObject({ designName: '训练用红哨-副本' })
  expect(copyResponse.request().postDataJSON().document.regions[0].layers[0]).toMatchObject({
    curveDeg: -60, slantDeg: 8, paragraphSpacingPct: 12, letterSpacingPct: 5,
  })
  const copyBody = (await copyResponse.json()).data
  expect(copyBody).toMatchObject({ revision: 1 })
  expect(copyBody.designId).not.toBe(designId)
  await back.click()
  await expect(card).toContainText('训练用红哨')
  const copiedCard = page.getByRole('listitem').filter({ hasText: '训练用红哨-副本' })
  await expect(copiedCard).toContainText('训练用红哨-副本')
  await expect(copiedCard).toContainText('红色')
  const usage = page.getByTestId('design-usage')
  await expect(usage).toHaveText('已用 2 / 100 份')
  const titles = page.getByRole('main').getByRole('listitem').getByRole('heading')
  await expect(titles).toHaveText(['训练用红哨-副本', '训练用红哨'])
  await page.getByLabel('排序方式').selectOption('oldest')
  await expect(titles).toHaveText(['训练用红哨', '训练用红哨-副本'])
  const search = page.getByRole('searchbox', { name: '搜索设计名称' })
  await search.fill(' 副本 ')
  await expect(titles).toHaveText(['训练用红哨-副本'])
  await expect(usage).toHaveText('已用 2 / 100 份')
  await search.fill('不存在的设计')
  await expect(page.getByText('没有匹配的设计')).toBeVisible()
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(titles).toHaveCount(2)

  await page.route(detail, async route => {
    const response = await route.fetch()
    const body = await response.json()
    body.data.listed = false
    await route.fulfill({ response, json: body })
  }, { times: 1 })
  await card.getByRole('link', { name: /继续编辑/ }).click()
  await expect(page.getByTestId('save-message')).toHaveText('商品已下架，仅可查看')
  await expect(save).toBeDisabled()
  await expect(add).toHaveCount(0)
  await expect(page.getByRole('button', { name: '改名' })).toHaveCount(0)
  await back.click()
  await expect(card).toBeVisible()
  await page.route('**/*', route => {
    if (route.request().resourceType() === 'image') return route.fulfill({ status: 404 })
    return route.continue()
  })
  await page.reload()
  await expect(card).toBeVisible()
  await card.getByRole('link', { name: /继续编辑/ }).click()
  await expect(page.getByRole('alert')).toContainText('无法完整打开')
  await expect(page.locator('canvas')).toHaveCount(0)
  await expect(save).toBeDisabled()
  await page.unroute('**/*')
  await page.getByRole('button', { name: '重新打开设计' }).click()
  await expect(layers).toHaveText('2 / 20')
})

test('卡片直接下载效果图与制版练习包，另窗保存不替换原任务，换号不能续取', async ({ page, context }) => {
  test.setTimeout(100_000)
  await page.goto('/editor/1?variant=1')
  const buffer = await sharp({ create: { width: 12, height: 12, channels: 3, background: 'green' } }).png().toBuffer()
  await page.getByTestId('image-file').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer })
  await expect(page.getByTestId('layer-count')).toHaveText('1 / 20')
  await page.getByRole('button', { name: '保存设计' }).click()
  const created = page.waitForResponse(r => r.url().endsWith('/v2/designs') && r.request().method() === 'POST')
  await login(page, 'demo-a')
  const { designId } = (await (await created).json()).data
  await expect(page.getByTestId('save-message')).toHaveText('已保存')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/my-designs')
  const path = '/my-designs/' + designId
  const card = page.getByRole('listitem').filter({ has: page.locator('a[href="' + path + '"]') })
  const trigger = card.getByRole('button', { name: /^下载/ })
  const jobs: string[] = []
  const polledJobIds: string[] = []
  const downloadedJobIds: string[] = []
  const operationIds: string[] = []
  const createdJobIds: string[] = []
  const writes: string[] = []
  let latestDesignList: unknown
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/v1/exports')) {
      const body = request.postDataJSON()
      jobs.push(body.purpose)
      operationIds.push(body.operationId)
    }
    if (request.method() === 'GET' && /\/v1\/exports\/[0-9a-f-]+$/.test(request.url())) polledJobIds.push(request.url().split('/').at(-1)!)
    if (request.method() === 'POST' && /\/v1\/exports\/[0-9a-f-]+\/download$/.test(request.url())) downloadedJobIds.push(request.url().split('/').at(-2)!)
    if ((request.method() === 'POST' && /\/v2\/designs$/.test(request.url())) ||
      (request.method() === 'PUT' && /\/v2\/designs\/[0-9a-f-]+$/.test(request.url()))) writes.push(request.method())
  })
  page.on('response', async response => {
    if (response.request().method() === 'GET' && response.url().endsWith('/v2/designs')) {
      latestDesignList = await response.json()
      return
    }
    if (response.request().method() !== 'POST' || !response.url().endsWith('/v1/exports')) return
    const body = await response.json()
    createdJobIds.push(body.data.jobId)
  })
  await page.route('**/api/v1/exports', async route => {
    const response = await route.fetch()
    const body = await response.json()
    return route.fulfill({ response, json: { ...body, data: { ...body.data, status: 'running', files: [] } } })
  }, { times: 1 })
  await page.route('**/api/v1/exports/*', route => route.abort(), { times: 1 })
  await trigger.press('Enter')
  await page.getByRole('button', { name: '下载效果图', exact: true }).click()
  const effect = page.getByRole('dialog', { name: '下载效果图' })
  await expect(effect.getByRole('alert')).toContainText('无法确认任务')
  expect(jobs).toEqual(['effect'])
  const other = await context.newPage()
  await other.goto(path)
  await other.getByTestId('add-text').click()
  await other.getByRole('button', { name: '保存设计' }).click()
  await expect(other.getByTestId('save-message')).toHaveText('已保存')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(card).toContainText('修订 2')
  await expect.poll(() => latestDesignList).not.toBeUndefined()
  await page.route('**/api/v2/designs', async route => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    const body = await response.json()
    body.data.items = body.data.items.map((item: { designId: string; listed: boolean }) =>
      item.designId === designId ? { ...item, listed: false } : item)
    return route.fulfill({ response, json: body })
  }, { times: 1 })
  await effect.getByRole('button', { name: '重试' }).click()
  const listingConfirm = page.getByRole('alertdialog', { name: '商品已下架' })
  await expect(listingConfirm).toBeVisible()
  await listingConfirm.getByRole('button', { name: '下载已保存版本' }).click()
  await expect(effect).toContainText('已生成第 1 版', { timeout: 25000 })
  expect(jobs).toEqual(['effect'])
  await expect.poll(() => polledJobIds.length).toBeGreaterThan(0)
  expect(new Set(polledJobIds)).toEqual(new Set([createdJobIds[0]]))
  await page.route('**/api/v2/designs', async route => {
    const body = JSON.parse(JSON.stringify(latestDesignList)) as { data: { items: { designId: string; listed: boolean }[] } }
    body.data.items = body.data.items.map((item: { designId: string; listed: boolean }) =>
      item.designId === designId ? { ...item, listed: false } : item)
    return route.fulfill({ status: 200, json: body })
  }, { times: 2 })
  await effect.getByRole('button', { name: '下载正面' }).click()
  const downloadConfirm = page.getByRole('alertdialog', { name: '商品已下架' })
  await expect(downloadConfirm).toBeVisible()
  await downloadConfirm.getByRole('button', { name: '取消' }).click()
  expect(downloadedJobIds).toEqual([])
  const png = page.waitForEvent('download')
  const pngRequest = page.waitForRequest('**/api/v1/exports/*/download')
  await effect.getByRole('button', { name: '下载正面' }).click()
  await expect(downloadConfirm).toBeVisible()
  await downloadConfirm.getByRole('button', { name: '下载已保存版本' }).click()
  expect((await pngRequest).postDataJSON()).toEqual({ key: 'face-0', confirmed: true })
  expect(await sharp(await (await png).path()).metadata()).toMatchObject({ format: 'png' })
  await effect.getByText('返回列表').click()
  await trigger.click()
  await page.getByRole('button', { name: '下载制版资料', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /制版资料 ZIP/ })
  await expect(dialog).toContainText('严重不足', { timeout: 25000 })
  expect(jobs).toEqual(['effect'])
  const confirm = dialog.getByRole('button', { name: '确认风险并继续' })
  await page.route('**/api/v1/exports/*', route => {
    if (route.request().method() === 'GET' && /\/api\/v1\/exports\/[0-9a-f-]+$/.test(route.request().url())) return route.abort()
    return route.continue()
  }, { times: 1 })
  await confirm.click()
  await expect(dialog.getByRole('alert')).toContainText('无法确认生成结果')
  const newer = await context.newPage()
  await newer.goto(path)
  await newer.getByTestId('add-text').click()
  await newer.getByRole('button', { name: '保存设计' }).click()
  await expect(newer.getByTestId('save-message')).toHaveText('已保存')
  const refreshedDesignList = page.waitForResponse(response => response.request().method() === 'GET' && response.url().endsWith('/v2/designs'))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const refreshedList = await refreshedDesignList
  expect((await refreshedList.json()).data.items).toEqual(expect.arrayContaining([expect.objectContaining({ designId, revision: 3 })]))
  await expect(card).toContainText('修订 3')
  await page.route('**/api/v2/designs', async route => {
    const body = JSON.parse(JSON.stringify(latestDesignList)) as { data: { items: { designId: string; listed: boolean }[] } }
    body.data.items = body.data.items.map((item: { designId: string; listed: boolean }) =>
      item.designId === designId ? { ...item, listed: false } : item)
    return route.fulfill({ status: 200, json: body })
  }, { times: 1 })
  await dialog.getByRole('button', { name: '重试' }).click()
  await expect(dialog).toContainText('已保存的第 2 版')
  const retryListingConfirm = page.getByRole('alertdialog', { name: '商品已下架' })
  await expect(retryListingConfirm).toBeVisible()
  await retryListingConfirm.getByRole('button', { name: '下载已保存版本' }).click()
  await expect(dialog).toContainText('严重不足', { timeout: 25000 })
  await expect.poll(() => polledJobIds.length).toBeGreaterThan(1)
  expect(new Set(polledJobIds)).toEqual(new Set([createdJobIds[0], createdJobIds[1]]))
  const confirmRetry = dialog.getByRole('button', { name: '确认风险并继续' })
  await expect(confirmRetry).toBeVisible({ timeout: 35000 })
  const received = page.waitForEvent('download')
  await confirmRetry.click()
  const archive = await received
  expect(archive.suggestedFilename()).toBe('练习，禁止投产-v2.zip')
  expect(await archive.failure()).toBeNull()
  const entries = unzipSync(await readFile(await archive.path()))
  expect(JSON.parse(new TextDecoder().decode(entries['manifest.json']))).toMatchObject({ revision: 2 })
  expect(jobs).toEqual(['effect', 'production'])
  expect(operationIds).toHaveLength(2)
  expect(createdJobIds).toHaveLength(2)
  expect(new Set(polledJobIds)).toEqual(new Set(createdJobIds))
  expect(downloadedJobIds).toEqual(createdJobIds)
  expect(writes).toEqual([])
  await dialog.getByRole('button', { name: '重新检查' }).click()
  await expect(confirm).toBeVisible()
  await other.goto('/products')
  await other.locator('header [aria-haspopup="menu"]').click()
  await other.getByRole('menuitem', { name: '退出登录' }).click()
  await expect(other.getByRole('button', { name: '登录', exact: true })).toBeVisible()
  await other.goto('/login')
  await login(other, 'demo-b')
  await expect(other).toHaveURL(/\/products$/)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(dialog).toHaveCount(0)
  await expect(card).toHaveCount(0)
})

test.describe('卡片下载重试', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

  test('首次核对失败不沿用缓存，创建结果未知时按原操作恢复或处理 409', async ({ page, context }) => {
    test.setTimeout(90_000)
    await page.goto('/login')
    await login(page, 'demo-a')
    await expect(page).toHaveURL(/\/products$/)
    const editor = await context.newPage()
    await editor.goto('/editor/1?variant=1')
    async function saveRevision(revision: number) {
      await editor.getByTestId('add-text').click()
      const saved = editor.waitForResponse(response => response.url().includes('/api/v2/designs') &&
        response.request().method() === (revision === 1 ? 'POST' : 'PUT'))
      await editor.getByRole('button', { name: '保存设计' }).click()
      const { data } = await (await saved).json()
      expect(data.revision).toBe(revision)
      await expect(editor.getByTestId('save-message')).toHaveText('已保存')
      return data.designId as string
    }
    const designId = await saveRevision(1)
    await page.goto('/my-designs')
    const card = page.getByRole('listitem').filter({ has: page.locator('a[href="/my-designs/' + designId + '"]') })
    const dialog = page.getByRole('dialog', { name: '下载效果图' })
    const retry = dialog.getByRole('button', { name: '重试' })
    const back = dialog.getByRole('button', { name: '返回列表', exact: true })
    async function openEffect() {
      await card.getByRole('button', { name: /^下载与更多操作 / }).tap()
      await page.getByRole('button', { name: '下载效果图', exact: true }).tap()
    }
    await openEffect()
    await expect(dialog).toContainText('已生成第 1 版', { timeout: 25000 })
    await back.tap()
    await page.route('**/api/v2/designs/' + designId, route => route.abort(), { times: 1 })
    const requests: Request[] = []
    page.on('request', request => {
      if (request.url().includes('/api/v1/exports')) requests.push(request)
    })
    await openEffect()
    await expect(dialog.getByRole('alert')).toContainText('未能核对保存版本')
    await saveRevision(2)
    await retry.tap()
    await expect(dialog.getByRole('alert')).toContainText('保存版本已变化')
    expect(requests).toHaveLength(0)
    await back.tap()
    await expect(card).toContainText('修订 2')

    await page.route('**/api/v1/exports', route => route.abort(), { times: 1 })
    await openEffect()
    await expect(dialog.getByRole('alert')).toContainText('无法确认任务')
    await saveRevision(3)
    const conflict = page.waitForResponse('**/api/v1/exports')
    await retry.tap()
    expect((await conflict).status()).toBe(409)
    await retry.tap()
    await expect(dialog.getByRole('alert')).toContainText('保存版本已变化')
    await expect(retry).toHaveCount(0)
    expect(requests).toHaveLength(2)
    expect(requests[0].postDataJSON()).toMatchObject({ designId, purpose: 'effect', revision: 2 })
    expect(requests[1].postDataJSON()).toEqual(requests[0].postDataJSON())

    await back.tap()
    await expect(card).toContainText('修订 3')
    // 服务端已接受创建，只有返回浏览器的回执丢失。
    let acceptedJobId: string | undefined
    await page.route('**/api/v1/exports', async route => {
      const accepted = await route.fetch()
      expect(accepted.status()).toBe(200)
      acceptedJobId = (await accepted.json()).data.jobId
      await route.abort()
    }, { times: 1 })
    await openEffect()
    await expect(dialog.getByRole('alert')).toContainText('无法确认任务')
    expect(acceptedJobId).toBeTruthy()
    await saveRevision(4)
    const replay = page.waitForResponse('**/api/v1/exports')
    await retry.tap()
    const recovered = await replay
    expect(recovered.request().postDataJSON()).toEqual(requests[2].postDataJSON())
    expect((await recovered.json()).data).toMatchObject({ jobId: acceptedJobId, revision: 3 })
    await expect(dialog).toContainText('已生成第 3 版', { timeout: 25000 })
  })
})

test('作品列表提供选品和份数进度，加载保留筛选骨架，下架和缺图状态明确', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/login')
  await login(page, 'demo-a')
  await expect(page).toHaveURL(/\/products$/)
  await page.goto('/editor/1?variant=2')
  await page.getByTestId('add-text').click()
  const saved = page.waitForResponse(response => response.url().endsWith('/v2/designs') && response.request().method() === 'POST')
  await page.getByRole('button', { name: '保存设计', exact: true }).click()
  const { designId } = (await (await saved).json()).data
  await expect(page.getByTestId('save-message')).toHaveText('已保存')
  await page.goto('/my-designs')
  const card = page.getByRole('listitem').filter({ has: page.locator('a[href="/my-designs/' + designId + '"]') })
  await expect(card.getByTestId('design-thumbnail')).toBeVisible({ timeout: 35000 })
  await expect(page.getByRole('main').getByRole('link', { name: '去选商品', exact: true })).toHaveAttribute('href', '/products')
  const usage = await page.getByTestId('design-usage').innerText()
  const count = usage.match(/已用 (\d+) \/ (\d+) 份/)!
  const progress = page.getByRole('progressbar', { name: '设计份数使用情况' })
  await expect(progress).toHaveAttribute('value', count[1])
  await expect(progress).toHaveAttribute('max', count[2])
  expect(await card.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(255, 255, 255)')
  expect(await card.evaluate(element => parseFloat(getComputedStyle(element).borderTopWidth))).toBeGreaterThan(0)
  const choose = page.getByRole('main').getByRole('link', { name: '去选商品', exact: true })
  await choose.hover()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.down()
  const identityChecked = page.waitForResponse('**/api/v1/session')
  const refreshed = page.waitForResponse('**/api/v2/designs')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await (await identityChecked).finished()
  await (await refreshed).finished()
  await page.mouse.up()
  await expect(page).toHaveURL('/products')
  await page.goto('/my-designs')
  await expect(card).toBeVisible()
  let release!: () => void
  let held!: () => void
  const waiting = new Promise<void>(resolve => { held = resolve })
  const released = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/v2/designs', async route => {
    const response = await route.fetch()
    held()
    await released
    await route.fulfill({ response })
  }, { times: 1 })
  const settings = loadApiSettings().database
  if (process.env.NODE_ENV !== 'test' || settings.name !== 'customizer_test' || settings.port !== Number(process.env.TEST_DB_PORT)) throw Error('需要独立测试库')
  const pool = new Pool({ ...settings, database: settings.name })
  try {
    await page.reload()
    await waiting
    await expect(page.getByRole('searchbox', { name: '搜索设计名称' })).toBeVisible()
    await expect(page.getByRole('searchbox', { name: '搜索设计名称' })).toBeDisabled()
    await expect(page.locator('[data-slot=skeleton]').first()).toBeVisible()
    release()
    await expect(card).toBeVisible()
    await pool.query('update products set listed=false where external=$1', ['1'])
    const directory = path.join(process.env.PRODUCT_STORAGE_DIR!, 'thumbnails', designId)
    for (const filename of await readdir(directory)) if (filename.endsWith('.png')) await unlink(path.join(directory, filename))
    await page.reload()
    await expect(card.getByText('商品已下架', { exact: true })).toBeVisible()
    await expect(card.getByRole('link', { name: /只读查看/ })).toBeVisible()
    const retry = card.getByRole('button', { name: /重试缩略图/ })
    await expect(retry).toBeVisible()
    const box = (await retry.boundingBox())!
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
    await expect(retry.locator('svg')).toHaveCount(1)
  } finally {
    release()
    await pool.query('update products set listed=true where external=$1', ['1'])
    await pool.end()
  }
})

test('复制超限列出所有区域和文字问题，可定位修正，内容和原作均保留', async ({ page }) => {
  await page.goto('/login')
  await login(page, 'demo-a')
  await expect(page).toHaveURL(/\/products$/)
  await page.goto('/editor/1?variant=2')
  for (const region of ['front-main', 'front-small']) {
    await page.locator('select[aria-label="设计区域"]:visible').selectOption(region)
    for (const text of ['FIRSTTEXT', 'SECONDTEXT']) {
      await page.getByTestId('add-text').click()
      await page.getByTestId('layer-text').fill(text)
      await page.getByLabel('字号（mm）', { exact: true }).fill('2')
      await page.getByRole('button', { name: '保存设计', exact: true }).focus()
    }
  }
  const created = page.waitForResponse(response => response.url().endsWith('/v2/designs') && response.request().method() === 'POST')
  await page.getByRole('button', { name: '保存设计', exact: true }).click()
  const source = await created
  expect(source.status()).toBe(200)
  const original = source.request().postDataJSON().document
  const { designId } = (await source.json()).data
  const settings = loadApiSettings().database
  if (process.env.NODE_ENV !== 'test' || settings.name !== 'customizer_test' || settings.port !== Number(process.env.TEST_DB_PORT)) throw Error('需要独立测试库')
  const pool = new Pool({ ...settings, database: settings.name })
  const [current] = (await pool.query('select v.* from product_versions v join product_publications p on p.version=v.id join products x on x.id=p.product where x.external=$1', ['1'])).rows
  try {
    const templates = structuredClone(current.templates)
    templates['2'].policy.maxLayersPerRegion = 1
    templates['2'].policy.maxCharactersPerLayer = 5
    const digest = createHash('sha256').update(JSON.stringify(templates)).digest('hex')
    const [version] = (await pool.query('insert into product_versions(product,digest,item,templates) values($1,$2,$3,$4) returning id', [current.product, digest, current.item, templates])).rows
    await pool.query('update product_publications set version=$1 where product=$2', [version.id, current.product])
    await page.goto('/my-designs')
    const card = page.getByRole('listitem').filter({ has: page.locator('a[href="/my-designs/' + designId + '"]') })
    await card.getByRole('button', { name: /^更多操作/ }).click()
    await page.getByRole('button', { name: '复制', exact: true }).click()
    const issues = page.getByRole('region', { name: '副本超限项目', exact: true })
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await page.getByRole('button', { name: '平面效果', exact: true }).click()
      const showIssues = page.getByRole('button', { name: /查看超限项目/ })
      await showIssues.focus()
      await page.keyboard.press('Enter')
      await expect(issues.getByRole('button')).toHaveCount(6)
      await expect(issues).toContainText('矩形区域')
      await expect(issues).toContainText('小型标记区')
      const target = width === 320 || width === 768 ? 'front-small' : 'front-main'
      const regionLabel = target === 'front-small' ? '小型标记区' : '矩形区域'
      const issue = issues.getByRole('button').filter({ hasText: regionLabel + ' · 文字图层 1' })
      await issue.focus()
      await page.keyboard.press('Enter')
      await expect(page.locator('select[aria-label="设计区域"]:visible')).toHaveValue(target)
      await expect(page.getByTestId('layer-text')).toHaveValue('FIRSTTEXT')
      await expect(page.getByTestId('layer-text')).toBeFocused()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
    let writes = 0
    page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/v2/designs')) writes++ })
    await page.getByRole('button', { name: '保存设计', exact: true }).click()
    expect(writes).toBe(0)
    let remaining = 6
    for (const region of ['front-main', 'front-small']) {
      await page.locator('select[aria-label="设计区域"]:visible').selectOption(region)
      await expect(page.getByTestId('layer-count')).toHaveText('2 / 1')
      await page.getByRole('listbox').getByRole('option', { name: 'SECONDTEXT', exact: true }).click()
      await page.getByRole('button', { name: '删除图层', exact: true }).click()
      remaining -= 2
      await expect(issues.getByRole('button')).toHaveCount(remaining)
      await page.getByRole('listbox').getByRole('option', { name: 'FIRSTTEXT', exact: true }).click()
      await page.getByTestId('layer-text').fill('短文')
      await page.getByRole('button', { name: '保存设计', exact: true }).focus()
      remaining -= 1
      await expect(issues.getByRole('button')).toHaveCount(remaining)
    }
    await expect(issues).toHaveCount(0)
    await expect(page.getByTestId('save-message')).toContainText('副本内容已符合当前上限')
    await page.getByTestId('undo').click()
    await expect(issues.getByRole('button')).toHaveCount(1)
    await expect(page.getByTestId('save-message')).toContainText('请按当前图层和文字上限调整')
    await page.getByTestId('redo').click()
    await expect(issues).toHaveCount(0)
    await expect(page.getByTestId('save-message')).toContainText('副本内容已符合当前上限')
    const copied = page.waitForResponse(response => response.url().endsWith('/v2/designs') && response.request().method() === 'POST')
    await page.getByRole('button', { name: '保存设计', exact: true }).click()
    const response = await copied
    expect(response.status()).toBe(200)
    expect((await response.json()).data.designId).not.toBe(designId)
    expect(writes).toBe(1)
    await expect(page.getByTestId('save-message')).toHaveText('已保存')
    const account = (await (await page.request.get('/api/v1/session')).json()).data.id
    const restored = await page.request.get('/api/v2/designs/' + designId, { headers: { 'X-Expected-Account': account } })
    expect((await restored.json()).data.document).toEqual(original)
  } finally {
    await pool.query('update product_publications set version=$1 where product=$2', [current.id, current.product])
    await pool.end()
  }
})
