import { expect, test } from '@playwright/test'
test('选择规格进入画布，无规格仅展示', async ({ page }) => {
  await page.goto('/products?id=6')
  await expect(page.getByText(/暂无公开规格/)).toBeVisible()
  await page.goto('/products?id=1')
  const main = await page.locator('article img').getAttribute('src')
  await page.getByRole('radio').first().check()
  await expect(page.locator('article img')).not.toHaveAttribute('src', main!)
  await page.getByRole('button', { name: '进入设计' }).click()
  await expect(page.locator('canvas').first()).toBeVisible()
  await expect(page.getByTestId('save-state')).toContainText('黑色')
})
