import { expect, test } from '@playwright/test'
for (const width of [1440, 390]) {
  test(`product-catalog: ${width} 商品目录不依赖登录`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/products')
    await expect(page.locator('article')).toHaveCount(16)
    if (width < 1280) await page.getByRole('button', { name: '搜索', exact: true }).click()
    await page.getByLabel('商品名称或编号').fill('1')
    await page.getByLabel('商品名称或编号').press('Enter')
    await expect(page.locator('article')).toHaveCount(1)
    await expect(page.getByRole('heading', { name: /FIZIUN/ })).toBeVisible()
    await expect.poll(() => page.locator('article img').evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
  })
}
