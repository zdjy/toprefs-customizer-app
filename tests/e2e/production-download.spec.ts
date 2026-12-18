import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'

for (const mobile of [false, true]) {
  test.describe(mobile ? '窄屏' : '桌面', () => {
    test.use({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, colorScheme: mobile ? 'dark' : 'light' })
    test('登录后检查制版，返回调整保留当前设计，重下复用原包', async ({ page }) => {
      test.setTimeout(60000)
      const writes: string[] = []
      const jobs: string[] = []
      page.on('request', request => {
        if (request.method() === 'POST' && request.url().endsWith('/v1/exports')) jobs.push(request.url())
        if (request.method() !== 'GET' && request.url().includes('/v2/designs')) writes.push(request.method())
      })
      const open = async () => {
        await page.getByRole('button', { name: '下载', exact: true }).click()
        await page.getByRole('button', { name: '下载制版资料', exact: true }).click()
      }
      await page.goto('/editor/1?variant=1')
      await page.getByTestId('add-text').click()
      if (mobile) {
        const buffer = await sharp({ create: { width: 12, height: 12, channels: 3, background: 'green' } }).png().toBuffer()
        await page.getByTestId('image-file').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer })
        await expect(page.getByTestId('layer-count')).toHaveText('2 / 20')
      }
      await open()
      const form = page.getByRole('dialog', { name: '登录后继续' })
      const account = mobile ? 'demo-b' : 'demo-a'
      await form.getByLabel('RefOne 账号', { exact: true }).fill(account)
      await form.getByLabel('密码', { exact: true }).fill(account + '-test')
      await form.getByRole('button', { name: '登录', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: /制版资料 ZIP/ })
      const confirm = dialog.getByRole('button', { name: '确认风险并继续' })
      if (mobile) {
        await expect(dialog).toContainText('严重不足')
        await dialog.getByText('返回编辑').click()
        expect(jobs).toHaveLength(0)
        await open()
        await expect(confirm).toBeVisible()
      } else await expect(dialog).toContainText('制版检查通过')
      await expect(dialog).toContainText('练习，禁止投产')
      expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
      if (mobile) await confirm.click()
      else await dialog.getByRole('button', { name: '生成制版 ZIP' }).click()
      const download = dialog.getByRole('button', { name: '下载制版 ZIP' })
      await expect(download).toBeVisible({ timeout: 35000 })
      const received = page.waitForEvent('download')
      await download.click()
      const archive = await received
      expect(archive.suggestedFilename()).toBe('练习，禁止投产-v1.zip')
      expect(await archive.failure()).toBeNull()
      if (mobile) {
        await dialog.getByRole('button', { name: '重新检查' }).click()
        await page.route('**/api/v1/exports/*/download', route => route.abort(), { times: 1 })
        await confirm.click()
        await expect(dialog.getByRole('alert')).toContainText('下载中断')
        const other = await page.context().newPage()
        await other.goto('/editor/1?variant=1')
        await other.getByRole('button', { name: '我的设计' }).click()
        await other.getByRole('button', { name: '打开', exact: true }).first().click()
        await expect(other.getByTestId('layer-count')).toHaveText('2 / 20')
        await other.getByTestId('add-text').click()
        const update = other.waitForResponse(response => response.request().method() === 'PUT' && response.url().includes('/v2/designs/'))
        await other.getByRole('button', { name: '保存设计' }).click()
        expect((await update).status()).toBe(200)
        await other.close()
        await dialog.getByRole('button', { name: '重试' }).click()
        await expect(confirm).toBeVisible()
        await expect(dialog).toContainText('下载目标：已保存的第 1 版')
      }
      await page.emulateMedia({ colorScheme: mobile ? 'light' : 'dark' })
      if (!mobile) await dialog.getByRole('button', { name: '重新检查' }).click()
      if (mobile) await expect(dialog).toContainText('严重不足')
      const second = page.waitForEvent('download')
      if (mobile) await confirm.click()
      else await download.click()
      const again = await second
      expect((await readFile(await again.path())).equals(await readFile(await archive.path()))).toBe(true)
      expect(jobs).toHaveLength(1)
      await dialog.getByText('返回编辑').click()
      await expect(page.getByTestId('layer-count')).toHaveText(mobile ? '2 / 20' : '1 / 20')
      expect(writes).toEqual(['POST'])
    })
  })
}

for (const failure of ['保存冲突', '模板尺寸缺失']) {
  test(failure + '时保留图层并停止制版', async ({ page }) => {
    const creations: string[] = []
    page.on('request', request => {
      if (request.url().endsWith('/v1/exports') && request.method() === 'POST') creations.push(request.url())
    })
    await page.goto('/editor/1?variant=1')
    await page.getByTestId('add-text').click()
    const conflict = failure === '保存冲突'
    const routePattern = conflict ? '**/api/v2/designs' : '**/api/v1/designs/*/export-checks'
    await page.route(routePattern, route => route.fulfill({ status: conflict ? 409 : 400, json: { ok: false, error: { code: conflict ? 'CONFLICT' : 'BAD_REQUEST' } } }))
    await page.getByRole('button', { name: '下载', exact: true }).click()
    await page.getByRole('button', { name: '下载制版资料', exact: true }).click()
    const form = page.getByRole('dialog', { name: '登录后继续' })
    const account = conflict ? 'demo-a' : 'demo-b'
    await form.getByLabel('RefOne 账号', { exact: true }).fill(account)
    await form.getByLabel('密码', { exact: true }).fill(account + '-test')
    await form.getByRole('button', { name: '登录', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: /制版资料 ZIP/ })
    if (conflict) {
      await expect(page.getByTestId('save-message')).toContainText('保存冲突')
    } else {
      await expect(dialog.getByRole('alert')).toContainText('请补齐模板尺寸和区域坐标')
      await dialog.getByText('返回编辑').click()
    }
    await expect(dialog).toBeHidden()
    await expect(page.getByTestId('layer-count')).toHaveText('1 / 20')
    expect(creations).toHaveLength(0)
  })
}
