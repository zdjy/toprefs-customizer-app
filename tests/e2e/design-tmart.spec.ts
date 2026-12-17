import { test, expect } from '@playwright/test'

for (const width of [390, 1280]) {
  test(`分类与商品级入口 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 860 })
    await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' })
    await page.goto('/products')
    await expect(page.locator('article')).toHaveCount(16)
    await page.getByLabel('商品分类').selectOption({ label: 'FOX40 International' })
    await expect(page.locator('article').first()).toContainText('FOX40 International')
    expect(await page.locator('article').count()).toBeLessThan(16)
    await page.goto('/products?id=9')
    await expect(page.getByText(/暂无公开规格/)).toBeVisible()
    await page.goto('/products?id=6')
    await page.getByRole('button', { name: '进入设计' }).click()
    await expect(page.locator('canvas').first()).toBeVisible()
  })
}

test('无规格设计保存、重开及退出清除会籍', async ({ page }) => {
  await page.goto('/editor/6')
  await page.getByTestId('add-text').click()
  await page.getByRole('button', { name: '保存设计' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('RefOne 账号', { exact: true }).fill('demo-a')
  await form.getByLabel('密码', { exact: true }).fill('demo-a-test')
  await form.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByTestId('save-message')).toHaveText('已保存')
  const savedTree = await page.locator('body').ariaSnapshot()
  await page.goto('/editor/1?variant=1')
  await page.getByRole('button', { name: '我的设计' }).click()
  await form.getByRole('button', { name: '打开', exact: true }).first().click()
  await expect(page.getByTestId('save-message')).toHaveText('已打开保存的设计')
  await expect(page.getByRole('heading', { level: 1, name: /3-Pack/ })).toBeVisible()
  await expect(page.getByTestId('save-state')).toContainText('已保存')
  await expect(page.getByTestId('layer-count')).toHaveText('1 / 20')
  const reopenedTree = await page.locator('body').ariaSnapshot()
  for (const tree of [savedTree, reopenedTree]) {
    expect(tree).not.toContain('保存和下载需要商城登录，目前尚未开放')
    expect(tree).toContain('使用模拟账号可保存设计并下载效果图。制版资料暂未开放。')
    expect(tree).not.toContain('下载暂未开放')
  }
  await page.goto('/products')
  await expect(page.getByTestId('membership')).toContainText('练习会员')
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page.getByRole('button', { name: '模拟登录' })).toBeVisible()
  await expect(page.getByTestId('membership')).toHaveCount(0)
})
