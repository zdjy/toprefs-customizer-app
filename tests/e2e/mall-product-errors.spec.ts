import { test, expect } from '@playwright/test'

test('mall-product-errors', async ({ page }) => {
  const base = 'http://127.0.0.1:' + (process.env.WEB_PORT ?? '5183')
  for (const [id,reason] of Object.entries({'1003':'下架','1004':'未配置','1005':'超时','9999':'未找到'})) {
    await page.goto(base+'/products?id='+id)
    await expect(page.getByRole('alert')).toContainText(reason)
    await expect(page.getByText('进入设计')).toHaveCount(0)
    const retry = page.waitForResponse(res => res.url().endsWith('/mall/products/'+id))
    await page.getByText('重试',{exact:true}).last().click()
    expect((await retry).ok()).toBe(false)
  }
})
