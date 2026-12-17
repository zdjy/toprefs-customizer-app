import { expect, test } from '@playwright/test'

const apiPort = process.env.API_PORT ?? '3210'
const degradedApiPort = process.env.API_DEGRADED_PORT ?? '3211'
const webPort = process.env.WEB_PORT ?? '5183'
const degradedWebPort = process.env.WEB_DEGRADED_PORT ?? '5184'
const closedDatabasePort = process.env.CLOSED_DB_PORT ?? '55439'
const databasePassword = process.env.DB_PASSWORD ?? 'customizer_local_dev'

test('同一页面往返后，迟到的旧失败不能覆盖新的运行报告', async ({ page }) => {
  const origin = 'http://127.0.0.1:' + webPort
  const requests: import('@playwright/test').Route[] = []
  await page.route(origin + '/api/health', route => { requests.push(route) })
  await page.goto(origin + '/')
  await expect.poll(() => requests.length).toBe(1)
  await page.getByTestId('brand').click()
  await expect(page).toHaveURL(origin + '/products')
  await page.goBack()
  await expect.poll(() => requests.length).toBe(2)
  const panel = page.getByTestId('status-panel')
  const loading = panel.getByRole('status')
  await expect(loading).toHaveCount(1)
  const region = await loading.elementHandle()
  const skeleton = panel.locator('[data-slot="loading-block"]')
  const busy = skeleton.locator('[aria-busy="true"]')
  await expect(busy).toBeVisible()
  expect(await busy.evaluate(element => element.closest('[aria-hidden="true"]') === null)).toBe(true)
  await expect(skeleton.locator('[aria-hidden="true"]')).toBeVisible()
  await expect(page.getByTestId('refresh')).toBeDisabled()
  await requests[1]!.fulfill({ json: { ok: true, data: {
    status: 'ok', checkedAt: '2026-01-01T00:00:00Z', database: { status: 'ok', version: '18', latencyMs: 7 },
  } } })
  await expect(page.getByTestId('database-latency')).toHaveText('7 ms')
  await expect(skeleton).toHaveCount(0)
  const failed = page.waitForEvent('requestfailed', request => request === requests[0]!.request())
  await requests[0]!.abort()
  await failed
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await expect(page.getByTestId('overall-status')).toHaveText('运行正常')
  await expect(page.getByTestId('database-latency')).toHaveText('7 ms')
  await expect(loading).toHaveCount(1)
  expect(await region.evaluate(element => element.isConnected && element.textContent?.includes('运行正常'))).toBe(true)
})

test('数据库可用时页面展示真实运行状态', async ({ page, request }) => {
  await page.goto(`http://127.0.0.1:${webPort}/`)

  await expect(page.getByTestId('overall-status')).toHaveText('运行正常')
  await expect(page.getByTestId('database-status')).toHaveText('可用')
  await expect(page.getByTestId('database-version')).toHaveText('PostgreSQL 18')
  await expect(page.getByTestId('database-latency')).toContainText('ms')
  await expect(page.getByTestId('database-hint')).toHaveCount(0)

  const bodyText = await page.locator('body').innerText()
  expect(bodyText).not.toContain('ECONNREFUSED')
  expect(bodyText).not.toContain(String(closedDatabasePort))

  const direct = await request.get(`http://127.0.0.1:${apiPort}/api/health`)
  const payload = await direct.text()
  expect(direct.status()).toBe(200)
  expect(payload).not.toContain(databasePassword)
  expect(payload).not.toContain('127.0.0.1')
  expect(JSON.parse(payload)).toMatchObject({
    ok: true,
    data: { status: 'ok', database: { status: 'ok', version: '18' } },
  })
})

test('数据库不可用时页面展示降级状态且不泄漏连接细节', async ({ page, request }) => {
  await page.goto(`http://127.0.0.1:${degradedWebPort}/`)

  await expect(page.getByTestId('overall-status')).toHaveText('降级运行')
  await expect(page.getByTestId('database-status')).toHaveText('不可用')
  await expect(page.getByTestId('database-version')).toHaveText('—')
  await expect(page.getByTestId('database-latency')).toHaveText('—')
  await expect(page.getByTestId('database-hint')).toBeVisible()

  const bodyText = await page.locator('body').innerText()
  expect(bodyText).not.toContain(String(closedDatabasePort))
  expect(bodyText).not.toContain('ECONNREFUSED')
  expect(bodyText).not.toContain(databasePassword)

  const direct = await request.get(`http://127.0.0.1:${degradedApiPort}/api/health`)
  const payload = await direct.text()
  expect(direct.status()).toBe(200)
  expect(payload).not.toContain(databasePassword)
  expect(JSON.parse(payload)).toMatchObject({
    ok: true,
    data: { status: 'degraded', database: { status: 'unavailable', latencyMs: null, version: null } },
  })
})

test('未知路由由前端路由接住并显示 404 页面', async ({ page }) => {
  await page.goto(`http://127.0.0.1:${webPort}/design/not-ready`)
  await expect(page.getByTestId('not-found')).toBeVisible()
  await expect(page.getByTestId('not-found').getByText('页面不存在', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: '返回运行状态' }).click()
  await expect(page.getByTestId('overall-status')).toHaveText('运行正常')
})

test('键盘可依次聚焦导航与操作按钮，并显示焦点样式', async ({ page }) => {
  await page.goto(`http://127.0.0.1:${webPort}/`)
  await expect(page.getByTestId('overall-status')).toHaveText('运行正常')

  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: '跳到主内容' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('brand')).toBeFocused()
  await page.keyboard.press('Tab')
  const products = page.getByRole('link', { name: '全部商品', exact: true })
  await expect(products).toBeFocused()
  await expect(products).toHaveAttribute('href', '/products')
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('商品名称或编号')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: '搜索商品' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('refresh')).toBeFocused()

  // 焦点样式统一由 styles.css 的 :focus-visible 描边给出，按钮不再叠一层 ring 阴影。
  const outline = await page.getByTestId('refresh').evaluate(el => getComputedStyle(el).outlineStyle)
  expect(outline).not.toBe('none')
})
