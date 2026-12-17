import { test, expect } from '@playwright/test'

test('mall-variants', async ({ page }) => {
  const base = 'http://127.0.0.1:' + (process.env.WEB_PORT ?? '5183')
  await page.goto(base+'/products?id=1002')
  const start = page.getByText('进入设计',{exact:true})
  await expect(start).toBeDisabled()
  await expect(page.getByRole('radio',{name:'蓝色 M'})).toHaveCount(0)
  await page.getByRole('radio',{name:'蓝色 L'}).check()
  await start.click()
  await expect(page.getByRole('heading', { name: '模拟服装', level: 1 })).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('save-state')).toContainText('蓝色 L')
  const canvas = page.getByTestId('editor-canvas').locator('canvas').first()
  // An empty shirt must already show sleeves outside the print area and a transparent surround.
  const hasShirt = () => canvas.evaluate((element: HTMLCanvasElement) => {
    const ctx = element.getContext('2d')!
    const { width, height } = element
    const row = ctx.getImageData(0, Math.floor(height * 0.35), width, 1).data
    let blue = 0
    let gap = 0
    for (let i = 0; i < row.length; i += 4) {
      if (row[i + 3] === 0) gap++
      if (row[i + 3] > 200 && row[i + 2] > row[i] + 50) blue++
    }
    return gap > 0 && blue > Math.min(width, height) * 0.4
  })
  await expect.poll(hasShirt).toBe(true)
  await page.getByRole('button', { name: '平面效果', exact: true }).click()
  await expect.poll(hasShirt).toBe(true)
  await page.goto(base+'/editor/1002?variant=11')
  await expect(page.getByRole('alert')).toContainText('规格无效',{timeout:15000})
})
