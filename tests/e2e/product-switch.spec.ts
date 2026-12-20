import { expect, test } from '@playwright/test'
import { practiceInput } from '../../apps/api/src/local-mall/practice-input'

test('管理员上下架和客户编辑中换款', async ({ page, browser }) => {
  test.setTimeout(180000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/products')
  const origin = new URL(page.url()).origin
  const headers = { origin, 'X-Mall-Action': 'same-origin' }
  const login = await page.request.post('/api/v1/session', { headers, data: practiceInput('demo-a') })
  expect(login.ok()).toBe(true)
  const admin = { ...headers, 'X-Expected-Account': String((await login.json()).data.id), 'X-Admin-Version': '1' }
  const base = '/api/v1/admin/products'
  const template = (await (await page.request.get(base, { headers: admin })).json()).data.template
  async function publish(name: string) {
    const draft = await page.request.post(base, { headers: admin, data: {
      operationId: crypto.randomUUID(), expectedRevision: 0, draft: { ...template, name, specifications: ['标准', '加大'] },
    } })
    expect(draft.ok()).toBe(true)
    const { id, digest } = (await draft.json()).data
    const check = await page.request.post(base + '/' + id + '/checks', { headers: admin, timeout: 60000,
      data: { operationId: crypto.randomUUID(), revision: 1, digest } })
    expect(check.ok()).toBe(true)
    const { productId, checkId } = (await check.json()).data
    const release = await page.request.post(base + '/' + id + '/publish', { headers: admin,
      data: { operationId: crypto.randomUUID(), checkId, revision: 1, digest, expectedVersion: null, confirmed: true, listOnFirstPublish: true } })
    expect(release.ok()).toBe(true)
    return String(productId)
  }
  const first = await publish('双面原款')
  const second = await publish('双面新款')
  await page.goto('/admin/products')
  const panel = page.getByRole('region', { name: '已发布商品' })
  await expect(panel).toContainText('双面原款 · 已上架')
  async function change(name: string, action: '下架' | '重新上架') {
    const row = panel.getByRole('group', { name })
    await row.getByRole('button', { name: action, exact: true }).click()
    await page.getByRole('button', { name: '确认' + action }).click()
    await expect(panel).toContainText(name + (action === '下架' ? ' · 已下架' : ' · 已上架'))
  }
  const customer = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: 'dark' })
  try {
    const session = await customer.request.post(origin + '/api/v1/session', { headers, data: practiceInput('demo-b') })
    expect(session.ok()).toBe(true)
    const customerId = String((await session.json()).data.id)
    await customer.addInitScript(() => {
      window.EventSource = class extends EventSource {
        constructor(url: string | URL, options?: EventSourceInit) {
          super(url, options)
          const replay = (event: Event) => this.dispatchEvent(new MessageEvent('message', { data: (event as CustomEvent).detail }))
          window.addEventListener('replay-listing', replay)
          this.close = () => {
            window.removeEventListener('replay-listing', replay)
            super.close()
          }
        }
      }
    })
    await customer.goto(origin + '/editor/' + first + '?variant=1')
    const add = customer.getByTestId('add-text')
    await expect(add).toBeVisible()
    const originalState = (await (await customer.request.get(origin + '/api/v2/products/' + first + '/availability')).json()).data
    let operationId = ''
    await page.route('**/api/v1/admin/products/*/availability', async route => {
      if (route.request().method() === 'GET') return route.continue()
      operationId = route.request().postDataJSON().operationId
      expect((await route.fetch()).ok()).toBe(true)
      await route.abort()
    })
    await panel.getByRole('group', { name: '双面原款' }).getByRole('button', { name: '下架' }).click()
    await page.getByRole('button', { name: '确认下架' }).click()
    await expect(panel).toContainText('操作结果待核实')
    await page.unroute('**/api/v1/admin/products/*/availability')
    const receipt = page.waitForResponse('**/api/v1/admin/operations/' + operationId + '?action=availability')
    await page.reload()
    expect((await receipt).ok()).toBe(true)
    await expect(panel).toContainText('双面原款 · 下架操作已完成')
    expect((await customer.request.get(origin + '/api/v2/products/' + first)).status()).toBe(410)
    const state = customer.getByTestId('save-state')
    const save = customer.getByRole('button', { name: '保存设计' })
    const download = customer.getByRole('button', { name: '下载', exact: true })
    await expect(state).toContainText('已下架')
    await expect(save).toBeDisabled()
    await expect(download).toBeDisabled()
    await expect(add).toBeHidden()
    const replay = (snapshot: unknown) => customer.evaluate(data => {
      window.dispatchEvent(new CustomEvent('replay-listing', { detail: data }))
    }, JSON.stringify(snapshot))
    await replay(originalState)
    await expect(save).toBeDisabled()
    const recheck = customer.waitForResponse(origin + '/api/v2/products/' + first + '/availability')
    await replay({ ...originalState, availabilityRevision: originalState.availabilityRevision + 1 })
    expect((await (await recheck).json()).data.listed).toBe(false)
    await expect(save).toBeDisabled()
    await change('双面原款', '重新上架')
    await expect(save).toBeEnabled()
    await customer.setViewportSize({ width: 1440, height: 900 })
    await add.click()
    await save.click()
    await expect(customer.getByTestId('save-message')).toHaveText('已保存')
    await add.click()
    await expect(customer.getByTestId('layer-count')).toHaveText('2 / 20')
    await customer.context().setOffline(true)
    await expect(state).toContainText('商品状态待核实')
    await expect(save).toBeDisabled()
    await change('双面原款', '下架')
    await customer.context().setOffline(false)
    await expect(state).toContainText('已下架 · 有未保存更改')
    await customer.keyboard.press('Control+z')
    await download.click()
    await customer.getByRole('button', { name: '下载效果图', exact: true }).click()
    const prompt = customer.getByRole('alertdialog')
    await expect(prompt).toContainText('仅下载已保存的第 1 版')
    await prompt.getByRole('button', { name: '取消' }).click()
    await change('双面原款', '重新上架')
    await expect(customer.getByTestId('layer-count')).toHaveText('2 / 20')
    const choose = async (name: string) => {
      await customer.getByRole('button', { name: '换款', exact: true }).click()
      await customer.getByRole('button', { name, exact: true }).click()
      await customer.getByLabel('选择规格').selectOption({ label: '加大' })
    }
    const picker = customer.getByRole('dialog', { name: '确认换款' })
    const cancel = picker.getByRole('button', { name: '取消' })
    const abandon = picker.getByRole('button', { name: '放弃修改并换款' })
    const saveAndChange = picker.getByRole('button', { name: '保存后换款' })
    await choose('双面新款')
    await cancel.click()
    await expect(customer.getByTestId('layer-count')).toHaveText('2 / 20')
    await choose('双面新款')
    await change('双面新款', '下架')
    await abandon.click()
    await expect(picker.getByRole('alert')).toContainText('已下架')
    await cancel.click()
    await expect(customer.getByTestId('layer-count')).toHaveText('2 / 20')
    await change('双面新款', '重新上架')
    await choose('双面新款')
    await customer.route('**/api/v2/designs/*', route => route.fulfill({ status: 400, json: {
      ok: false, error: { code: 'invalid_request', message: '保存失败' },
    } }), { times: 1 })
    await saveAndChange.click()
    await expect(picker.getByRole('alert')).toContainText('保存失败')
    let bindings = 0
    customer.on('request', request => {
      if (request.url().endsWith('/api/v2/editing-contexts')) bindings++
    })
    await customer.route('**/api/v1/editor-font', route => route.abort(), { times: 1 })
    await saveAndChange.click()
    await expect(picker.getByRole('alert')).toContainText('原设计已保存')
    expect(bindings).toBe(0)
    await cancel.click()
    await expect(customer.getByTestId('layer-count')).toHaveText('2 / 20')
    await add.click()
    await choose('双面新款')
    await saveAndChange.click()
    await expect(picker).toBeHidden()
    await expect(state).toContainText('加大')
    await expect(customer.getByTestId('layer-count')).toHaveText('0 / 20')
    await expect(customer).toHaveURL(new RegExp('/editor/' + second + '[?]variant=2$'))
    await add.click()
    await customer.setViewportSize({ width: 390, height: 844 })
    await choose('双面原款')
    expect(await customer.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await abandon.click()
    await expect(customer).toHaveURL(new RegExp('/editor/' + first + '[?]variant=2$'))
    await expect(state).toContainText('尚未保存')
    const designs = await customer.request.get(origin + '/api/v2/designs', { headers: { ...headers, 'X-Expected-Account': customerId } })
    const items = (await designs.json()).data.items
    expect(items).toHaveLength(1)
    expect(items[0].revision).toBe(3)
  } finally { await customer.close() }
})
