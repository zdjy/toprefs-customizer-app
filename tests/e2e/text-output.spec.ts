import { expect, test } from '@playwright/test'

const webPort = process.env.WEB_PORT ?? '5183'

test('新增文字路由不影响原运行状态页和404，正常页面不加载字体引擎', async ({ page }) => {
  const loaded: string[] = []
  page.on('request', request => loaded.push(request.url()))
  const port = process.env.WEB_DEGRADED_PORT ?? '5184'
  await page.goto(`http://127.0.0.1:${port}/`)
  await expect(page.getByTestId('overall-status')).toHaveText('降级运行')
  expect(loaded.some(url => /text-output|TextOutputView|fontkit/.test(url))).toBe(false)
  expect(loaded.filter(url => new URL(url).hostname !== '127.0.0.1')).toEqual([])
  await page.goto(`http://127.0.0.1:${port}/design/not-ready`)
  await expect(page.getByTestId('not-found')).toBeVisible()
})
test('字体传输失败统一显示安全错误，不回显浏览器底层异常', async ({ page }) => {
  await page.route('**/api/technical/text-output/font', route => route.abort('failed'))
  await page.goto(`http://127.0.0.1:${webPort}/technical/text-output`)
  await expect(page.getByRole('alert')).toHaveText('无法连接运行服务，请确认服务已启动')
})

test('未启用技术检查时展示运行说明而非下载入口', async ({ page }) => {
  const port = process.env.WEB_DEGRADED_PORT ?? '5184'
  await page.goto(`http://127.0.0.1:${port}/technical/text-output`)
  await expect(page.getByRole('alert')).toHaveText('技术检查未启用，请按运行说明启动隔离检查实例')
})

test('字体摘要不符时拒绝排版，网关原文不进入页面', async ({ page }) => {
  await page.route('**/api/technical/text-output/font', route => route.fulfill({ contentType: 'font/ttf', body: 'synthetic-corrupt-font' }))
  await page.goto(`http://127.0.0.1:${webPort}/technical/text-output`)
  await expect(page.getByRole('alert')).toHaveText('字体校验失败，请重新加载技术检查页')
  await page.unroute('**/api/technical/text-output/font')
  await page.route('**/api/technical/text-output/font', route => route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>synthetic-private-gateway</h1>' }))
  await page.reload()
  await expect(page.getByRole('alert')).toHaveText('无法连接运行服务，请确认服务已启动')
  await expect(page.locator('body')).not.toContainText('synthetic-private-gateway')
})

test('生成回执结构异常时拒绝使用，保留输入和原画布', async ({ page }) => {
  await page.goto(`http://127.0.0.1:${webPort}/technical/text-output`)
  await expect(page.getByTestId('text-output-status')).toContainText('PNG 945 × 591 px', { timeout: 30_000 })
  const originalCanvas = await page.locator('canvas').evaluate((element: HTMLCanvasElement) => element.toDataURL())
  await page.route('**/api/technical/text-output', route => route.fulfill({
    json: { ok: true, data: { layout: null }, meta: { requestId: 'synthetic-response' } },
  }))
  await page.getByRole('button', { name: '核对 PNG 与 PDF' }).click()
  await expect(page.getByRole('alert')).toHaveText('文字检查回执格式不合法，请手动重试')
  await expect(page.getByLabel('样例文字')).toHaveValue('鼎裁 Ab12\n号码 08')
  expect(await page.locator('canvas').evaluate((element: HTMLCanvasElement) => element.toDataURL())).toBe(originalCanvas)
})

test('浏览器实际字体排版与 worker 生成文件轮廓一致，窄屏不横溢', async ({ page }) => {
  await page.goto(`http://127.0.0.1:${webPort}/technical/text-output`)
  await expect(page.getByTestId('text-output-status')).toContainText('PNG 945 × 591 px', { timeout: 30_000 })
  await page.screenshot({ path: '.local-preview/t02/desktop.png', fullPage: true })
  const colored = await page.locator('canvas').evaluate((element: HTMLCanvasElement) => {
    const pixels = element.getContext('2d')!.getImageData(0, 0, 800, 500).data
    return pixels.some((value, index) => index % 4 === 3 && value > 0)
  })
  expect(colored).toBe(true)
  await page.getByLabel('旋转角度').fill('30')
  await page.getByLabel('水平翻转').check()
  await page.getByLabel('透明度').fill('0.4')
  await page.getByRole('button', { name: '核对 PNG 与 PDF' }).click()
  await expect(page.getByTestId('text-output-status')).toContainText('前后端轮廓一致', { timeout: 30_000 })
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(page.getByRole('button', { name: '核对 PNG 与 PDF' })).toBeVisible()
  await page.screenshot({ path: '.local-preview/t02/mobile-390.png', fullPage: true })
  await page.getByRole('button', { name: '更新画布' }).focus()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: '核对 PNG 与 PDF' })).toBeFocused()
  await page.getByLabel('样例文字').fill('😀')
  await page.getByRole('button', { name: '核对 PNG 与 PDF' }).click()
  await expect(page.getByRole('alert')).toContainText('不支持')
  await expect(page.getByRole('link', { name: /下载/ })).toHaveCount(0)
})
