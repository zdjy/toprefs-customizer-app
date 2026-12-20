import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { emptyEditorDocument, parseEditingContext, objectValue } from '@toprefs-customizer/design-core'
import { practiceInput } from '../../apps/api/src/local-mall/practice-input'
import sharp from 'sharp'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { unzipSync } from 'fflate'

async function login(page: Page, id: string) {
  const origin = new URL(page.url()).origin
  const headers = { origin, 'X-Mall-Action': 'same-origin', 'X-Expected-Account': id }
  const fixtures = JSON.parse(await readFile('fixtures/mock/mall/accounts.json', 'utf8')) as { id: string; login: string }[]
  const response = await page.request.post('/api/v1/session', { headers, data: practiceInput(fixtures.find(item => item.id === id)!.login) })
  expect(response.status()).toBe(200)
  return headers
}
async function save(page: Page, id: string, designName: string) {
  const headers = await login(page, id)
  const opened = await page.request.post('/api/v2/editing-contexts', { headers, data: { productId: '1', variantId: '1' } })
  const data = objectValue((await opened.json()).data)
  const document = emptyEditorDocument(parseEditingContext(data.context))
  const assetId = randomUUID()
  const png = await sharp({ create: { width: 120, height: 300, channels: 3, background: 'green' } }).png().toBuffer()
  const upload = await page.request.post('/api/v1/design-assets/' + assetId, {
    headers: { ...headers, 'Content-Type': 'application/octet-stream' }, data: png,
  })
  expect(upload.ok()).toBeTruthy()
  document.regions[0].layers.push({ kind: 'image', id: 'logo-120', assetId, xMm: 10, yMm: 10,
    widthMm: 25.4, heightMm: 25.4, rotationDeg: 90, flipX: true, flipY: false, opacity: 1 })
  const result = await page.request.post('/api/v2/designs', { headers, data: {
    contextId: data.contextId, document, operationId: randomUUID(), expectedRevision: 0, designName,
  } })
  expect(result.status()).toBe(200)
  const { designId } = (await result.json()).data
  return async () => {
    const update = await page.request.put('/api/v2/designs/' + designId, { headers: await login(page, id), data: {
      contextId: data.contextId, document, operationId: randomUUID(), expectedRevision: 1, designName: designName + '新版',
    } })
    expect(update.status()).toBe(200)
  }
}

test('负责人授权、窄屏查阅与低清重新确认、撤权和本人隔离', async ({ page, browser, baseURL }) => {
  test.setTimeout(160000)
  const other = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, colorScheme: 'dark' })
  const admin = await other.newPage()
  const customer = await browser.newPage({ baseURL })
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))
  admin.on('pageerror', error => pageErrors.push(error.message))
  try {
    await page.goto('/products')
    await admin.goto('/products')
    await customer.goto('/products')
    const update = await save(customer, 's', '青色练习哨')
    await login(page, 'a')
    await save(admin, 'b', '管理员本人作品')
    await page.reload()
    await page.getByRole('button', { name: '练习客户 A' }).click()
    await expect(page.getByRole('menuitem', { name: '后台', exact: true })).toBeVisible()
    await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '后台', exact: true })).toHaveCount(0)
    await page.getByRole('menuitem', { name: '后台', exact: true }).click()
    await expect(page).toHaveURL(/\/admin\/designs$/)
    await admin.goto('/admin/designs')
    await expect(admin.getByText(/请使用已获授权/)).toBeVisible()
    await page.goto('/admin/administrators')
    await page.getByRole('button', { name: '授予权限' }).first().click()
    await page.getByRole('alertdialog').getByRole('button', { name: '确认授予' }).click()
    await expect(page.getByText('权限已更新。')).toBeVisible()
    await admin.reload()
    await expect(admin.getByRole('link', { name: '管理员', exact: true })).toHaveCount(0)
    await admin.getByRole('button', { name: /青色练习哨/ }).click()
    await expect(admin.getByText('练习账号 103 · 只读')).toBeVisible()
    await expect(admin.getByTestId('design-thumbnail')).toBeVisible({ timeout: 30000 })
    expect(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await admin.getByRole('button', { name: '下载效果图' }).click()
    const image = admin.waitForEvent('download', { timeout: 45000 })
    await admin.getByRole('dialog').getByRole('button', { name: /^下载/ }).first().click({ timeout: 45000 })
    expect((await readFile(await (await image).path())).readUInt32BE()).toBe(0x89504e47)
    await admin.getByRole('button', { name: '返回列表' }).click()
    await admin.getByRole('button', { name: '下载制版资料' }).click()
    const job = admin.waitForResponse(response => response.url().endsWith('/admin/exports') && response.request().method() === 'POST')
    await admin.getByRole('button', { name: '确认风险并继续' }).click()
    const zip = admin.getByRole('button', { name: '下载制版 ZIP' })
    await expect(zip).toBeVisible({ timeout: 45000 })
    const { jobId } = (await (await job).json()).data
    await update()
    await writeFile(path.join(process.env.PRODUCT_STORAGE_DIR!, 'effects', jobId, 'production.zip'), 'corrupt', { flag: 'r+' })
    await zip.click()
    await admin.getByRole('button', { name: '重试', exact: true }).click()
    await admin.getByRole('button', { name: '确认风险并继续' }).click()
    await expect(zip).toBeVisible({ timeout: 45000 })
    const file = admin.waitForEvent('download')
    await zip.click()
    const archive = await file
    expect(archive.suggestedFilename()).toContain('v1.zip')
    expect(Object.keys(unzipSync(await readFile(await archive.path()))).length).toBeGreaterThan(2)
    await admin.getByRole('button', { name: '重新检查' }).click()
    await expect(admin.getByRole('button', { name: '确认风险并继续' })).toBeVisible()
    await admin.getByRole('button', { name: '返回列表' }).click()
    await admin.getByRole('link', { name: '保存份数' }).click()
    await admin.getByLabel('全站默认').fill('2')
    await admin.getByRole('button', { name: '保存', exact: true }).first().click()
    await expect(admin.getByText('保存份数已更新。')).toBeVisible()
    await admin.getByRole('link', { name: '操作记录' }).click()
    await expect(admin.getByText('下载文件 · 成功')).toHaveCount(2)
    await page.getByRole('button', { name: '撤销权限' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '确认撤销' }).click()
    await expect(page.getByText('权限已更新。')).toBeVisible()
    await expect(page.getByRole('button', { name: '撤销权限' })).toHaveCount(0)
    await admin.getByRole('button', { name: '刷新' }).click()
    await expect(admin.getByText(/请使用已获授权/)).toBeVisible()
    await admin.goto('/my-designs')
    await expect(admin.getByTestId('design-usage')).toContainText('1 / 2')
    await expect(admin.getByText('管理员本人作品', { exact: true }).first()).toBeVisible()
    await expect(admin.getByText('青色练习哨')).toHaveCount(0)
    await admin.getByRole('link', { name: /继续编辑.*管理员本人作品/ }).click()
    await expect(admin).toHaveURL(/my-designs[/][a-f0-9-]+/)
    await expect(admin.getByTestId('save-state')).toContainText('已保存')
    expect(pageErrors).toEqual([])
  } finally {
    await customer.close()
    await other.close()
  }
})
