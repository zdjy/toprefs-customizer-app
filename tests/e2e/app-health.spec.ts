import { expect, test } from '@playwright/test'

const apiPort = process.env.API_PORT ?? '3210'
const degradedApiPort = process.env.API_DEGRADED_PORT ?? '3211'
const webPort = process.env.WEB_PORT ?? '5183'
const degradedWebPort = process.env.WEB_DEGRADED_PORT ?? '5184'
const closedDatabasePort = process.env.CLOSED_DB_PORT ?? '55439'
const databasePassword = process.env.DB_PASSWORD ?? 'customizer_local_dev'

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
  await expect(page.getByTestId('brand')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: '运行状态' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('refresh')).toBeFocused()

  const shadow = await page.getByTestId('refresh').evaluate(el => getComputedStyle(el).boxShadow)
  expect(shadow).not.toBe('none')
})
