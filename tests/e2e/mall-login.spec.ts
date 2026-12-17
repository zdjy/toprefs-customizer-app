import { expect, test, type Page } from '@playwright/test'
import sharp from 'sharp'

const base = `http://127.0.0.1:${process.env.WEB_DEGRADED_PORT ?? '5184'}`
async function openEditor(page: Page): Promise<void> {
  await page.goto(`${base}/editor/synthetic-plane`)
  await expect(page.getByTestId('layer-count')).toHaveText('0 / 20', { timeout: 30_000 })
  await page.getByTestId('add-text').click()
}

test.describe('delayed session check', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

  test('cancel, reopen and timeout preserve the design and ignore stale results', async ({ page }) => {
    await openEditor(page)
    const checks: import('@playwright/test').Route[] = []
    await page.route('**/api/v1/session', route => { checks.push(route) })
    const save = page.getByRole('button', { name: '保存设计', exact: true })
    const downloadMenu = page.getByRole('button', { name: '下载', exact: true })
    const download = page.getByRole('button', { name: '下载效果图', exact: true })
    const dialog = page.getByRole('dialog')
    const back = dialog.getByRole('button', { name: '返回编辑' })
    await save.tap()
    await expect(dialog).toContainText('正在检查')
    await save.dispatchEvent('click')
    await expect.poll(() => checks.length).toBe(1)
    await back.tap()
    await expect(save).toBeFocused()
    await downloadMenu.tap()
    await download.tap()
    await expect.poll(() => checks.length).toBe(2)
    await checks[0]!.fulfill({ json: { ok: true, data: { status: 'unavailable' } } })
    await expect(dialog).toContainText('下载效果图')
    await expect(dialog).toContainText('检查登录状态超时', { timeout: 20_000 })
    await back.tap()
    await checks[1]!.fulfill({ json: { ok: true, data: { status: 'unavailable' } } })
    await expect(dialog).toHaveCount(0)
    await expect(downloadMenu).toBeFocused()
    await expect(page.getByTestId('layer-count')).toHaveText('1 / 20')
    await page.getByTestId('undo').tap()
    await expect(page.getByTestId('layer-count')).toHaveText('0 / 20')
    expect(checks).toHaveLength(2)
  })
})

for (const width of [1280, 390]) {
  test(`unavailable login keeps artwork and history at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await openEditor(page)
    if (width === 390) await page.getByRole('button', { name: '图层', exact: true }).click()
    await page.getByRole('radio', { name: '底板配色3' }).check()
    const image = await sharp({ create: { width: 120, height: 60, channels: 4, background: 'blue' } }).png().toBuffer()
    await page.getByTestId('image-file').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: image })
    const count = page.getByTestId('layer-count')
    await expect(count).toHaveText('2 / 20')
    // Compare pixels at the same canvas size, regardless of the selected layer after redo.
    if (width === 390) {
      await expect(page.getByLabel('宽度（mm）')).toBeVisible()
      await page.getByRole('button', { name: '收起面板' }).click()
      await expect.poll(() => page.getByTestId('editor-canvas').evaluate(el => {
        const canvas = el.querySelector('canvas')
        return canvas && canvas.clientHeight === el.clientHeight
      })).toBe(true)
    }
    const pixels = () => page.getByTestId('editor-canvas').locator('canvas').first().evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
    const before = await pixels()
    const requests: string[] = []
    page.on('request', req => requests.push(`${req.method()} ${req.url()}`))
    for (const name of ['保存设计', '下载效果图', '下载制版资料']) {
      // 下载项收在「下载」菜单里，关闭对话框后焦点回到菜单按钮。
      const trigger = page.getByRole('button', { name: name === '保存设计' ? name : '下载', exact: true })
      await expect(trigger).toBeEnabled()
      if (name !== '保存设计') {
        await trigger.click()
        await page.getByRole('button', { name, exact: true }).click()
      } else {
        await trigger.click()
      }
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('商城登录暂不可用')
      await expect(dialog).toContainText(name)
      await expect(dialog.locator('input')).toHaveCount(0)
      await page.keyboard.press('Delete')
      await page.keyboard.press('Control+z')
      await dialog.getByRole('button', { name: '返回编辑' }).click()
      await expect(trigger).toBeFocused()
      await expect(count).toHaveText('2 / 20')
      expect(await pixels()).toEqual(before)
    }
    expect(requests).toEqual(Array(3).fill(`GET ${base}/api/v1/session`))
    await page.getByTestId('undo').click()
    await expect(count).toHaveText('1 / 20')
    await page.getByTestId('redo').click()
    await expect(count).toHaveText('2 / 20')
    await expect.poll(pixels).toEqual(before)
  })
}
