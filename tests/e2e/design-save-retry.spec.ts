import { expect, test } from '@playwright/test'

test('请求未送达时允许手动重试原操作，不误标后续修改', async ({ page }) => {
  const operations: string[] = []
  await page.route('**/api/v2/designs', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    operations.push(route.request().postDataJSON().operationId)
    if (operations.length === 1) return route.abort('failed')
    return route.continue()
  })
  await page.goto('/editor/1?variant=1')
  const add = page.getByTestId('add-text')
  const save = page.getByRole('button', { name: '保存设计' })
  const message = page.getByTestId('save-message')
  await add.click()
  await save.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('RefOne 账号', { exact: true }).fill('demo-a')
  await dialog.getByLabel('密码', { exact: true }).fill('demo-a-test')
  await dialog.getByRole('button', { name: '登录', exact: true }).click()
  await expect(message).toContainText('手动重试')
  expect(operations).toHaveLength(1)
  await add.click()
  await save.click()
  await expect(message).toContainText('已保存此前内容')
  expect(operations).toEqual([operations[0], operations[0]])
  await expect(page.getByTestId('save-state')).toContainText('未保存更改')
})
