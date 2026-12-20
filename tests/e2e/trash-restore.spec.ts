import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { emptyEditorDocument, parseEditingContext } from '@toprefs-customizer/design-core'
import { practiceInput } from '../../apps/api/src/local-mall/practice-input'

async function login(page: Page, name: string) {
  await page.goto('/products')
  const headers = { origin: new URL(page.url()).origin, 'X-Mall-Action': 'same-origin' }
  const response = await page.request.post('/api/v1/session', { headers, data: practiceInput(name) })
  expect(response.status()).toBe(200)
  return { ...headers, 'X-Expected-Account': String((await response.json()).data.id) }
}

test('双窗口删除恢复、后台删除限制与窄屏操作', async ({ page, browser, baseURL }) => {
  test.setTimeout(120000)
  const admin = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 } })
  try {
    const headers = await login(page, 'demo-b')
    const opened = await page.request.post('/api/v2/editing-contexts', { headers, data: { productId: '1', variantId: '1' } })
    const { contextId, context } = (await opened.json()).data
    const saved = await page.request.post('/api/v2/designs', { headers, data: { contextId,
      document: emptyEditorDocument(parseEditingContext(context)), operationId: randomUUID(), expectedRevision: 0, designName: '联验稿' } })
    expect(saved.status()).toBe(200)
    await page.goto('/my-designs')
    const remove = page.getByRole('button', { name: '删除 联验稿' })
    await page.route('**/api/v2/designs/*/trash', async route => {
      const response = await route.fetch()
      expect(response.status()).toBe(200)
      await route.abort()
    }, { times: 1 })
    await remove.click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await page.getByRole('button', { name: '查询状态' }).click()
    await expect(remove).toHaveCount(0)
    await page.getByRole('button', { name: '回收站' }).click()
    await expect(page.getByText(/到期时间/)).toBeVisible()
    await page.getByRole('button', { name: '恢复', exact: true }).click()
    await expect(remove).toBeVisible()
    await login(admin, 'demo-a')
    await admin.goto('/admin/designs')
    const adminDelete = admin.getByRole('button', { name: '删除', exact: true })
    await adminDelete.click()
    await admin.getByRole('button', { name: '确认删除' }).click()
    await expect(adminDelete).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await page.getByRole('button', { name: '回收站' }).click()
    await expect(page.getByText('仅管理员可恢复')).toBeVisible()
    await expect(page.getByRole('button', { name: '恢复', exact: true })).toHaveCount(0)
    await admin.getByRole('button', { name: '回收站' }).click()
    await admin.getByRole('button', { name: '恢复', exact: true }).click()
    await expect(adminDelete).toBeVisible()
    await page.reload()
    await expect(remove).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  } finally { await admin.close() }
})
