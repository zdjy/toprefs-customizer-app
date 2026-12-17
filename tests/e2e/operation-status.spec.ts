import { expect, test } from '@playwright/test'
import { rename } from 'node:fs/promises'

test('存储断开后只查询，恢复后按原号核实', async ({ page }) => {
  const dir = process.env.CONTROL_CHECK_DIR
  if (!dir) throw new Error('请通过 operation-status 场景运行')
  const writes: string[] = []
  const queries: string[] = []
  page.on('request', request => {
    if (request.method() === 'POST') writes.push(request.url())
    if (request.method() === 'GET' && request.url().includes('/technical/control-records/')) {
      queries.push(new URL(request.url()).pathname)
    }
  })
  await page.goto(`http://127.0.0.1:${process.env.WEB_PORT ?? '5183'}/technical/operation-status`)
  await page.getByRole('button', { name: '模拟授权' }).click()
  await expect(page.getByText(/操作成功/)).toBeVisible()
  const id = await page.getByLabel('操作号').inputValue()
  await page.setViewportSize({ width: 390, height: 844 })
  await rename(dir, dir + '-offline')
  try {
    await page.getByText('查询结果').click()
    await expect(page.getByText(/结果未知/)).toBeVisible()
    await expect(page.getByLabel('操作号')).toHaveValue(id)
    const notice = page.locator('[data-slot="notice"]')
    await notice.getByRole('button', { name: '立即核实' }).press('Enter')
    await expect.poll(() => queries.length).toBe(2)
    await expect(page.getByText(/结果未知/)).toBeVisible()
    await notice.getByRole('button', { name: '关闭提示' }).click()
    await expect(notice).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  } finally {
    await rename(dir + '-offline', dir)
  }
  await page.getByText('查询结果').click()
  await expect(page.getByText(/操作成功/)).toBeVisible()
  expect(writes).toHaveLength(1)
  expect(queries).toEqual(Array(3).fill('/api/v1/technical/control-records/' + id))
})
