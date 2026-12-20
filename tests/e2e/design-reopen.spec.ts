import { test, expect } from '@playwright/test'

test('图片与文字保存后刷新，重新打开原规格并恢复图层', async ({ page }) => {
  await page.goto('/editor/1?variant=2')
  await page.getByTestId('add-text').click()
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    canvas.getContext('2d')!.fillRect(0,0,16,16)
    return canvas.toDataURL().split(',')[1]
  })
  const bytes = Buffer.from(png, 'base64')
  await page.getByTestId('image-file').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: bytes })
  await expect(page.getByTestId('layer-count')).toHaveText('2 / 20')
  await page.getByRole('button', { name: '保存设计' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('RefOne 账号', { exact: true }).fill('demo-b')
  await form.getByLabel('密码', { exact: true }).fill('demo-b-test')
  await form.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByTestId('save-message')).toHaveText('已保存')
  await page.goto('/editor/1?variant=1')
  await page.getByRole('button', { name: '我的设计' }).click()
  const original = page.waitForResponse(r => r.url().includes('/design-assets/') && r.request().method() === 'GET')
  await form.getByRole('button', { name: '打开', exact: true }).first().click()
  await expect(page.getByTestId('save-message')).toHaveText('已打开保存的设计')
  await expect(page.getByTestId('save-state')).toContainText('红色')
  await expect(page.getByTestId('layer-count')).toHaveText('2 / 20')
  expect((await (await original).body()).equals(bytes)).toBe(true)
  await page.getByTestId('history-trigger').click()
  await expect(page.getByRole('dialog', { name: '操作记录' })).toContainText('暂无操作记录')
})


test('D10 双端：邮箱登录保存，手机标识登录重开，退出不影响另一端', async ({ browser, page }) => {
  const second = await browser.newContext({ viewport: { width: 390, height: 844 } })
  try {
    const mobile = await second.newPage()
    const savingResponse = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/designs'))
    let writes = 0
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/designs')) writes++
    })
    await page.goto('/editor/1?variant=2')
    await page.getByTestId('add-text').click()
    await page.getByTestId('layer-text').fill('队名\n08')
    await page.getByLabel('段落间距（%）').fill('20')
    await page.getByLabel('文字间距（%）').fill('5')
    await page.getByLabel('字体倾斜（°）').fill('-12')
    await page.getByLabel('弯曲（度）').fill('75')
    await page.getByRole('button', { name: '保存设计' }).click()
    const account = 'demo-a'
    await page.getByLabel('RefOne 账号', { exact: true }).fill(account + '@example.invalid')
    await page.getByLabel('密码', { exact: true }).fill(account + '-test')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page.getByTestId('save-message')).toHaveText('已保存')
    expect(writes).toBe(1)
    const saving = await savingResponse
    const { designId, revision } = (await saving.json()).data
    expect(revision).toBe(1)
    const originalDocument = saving.request().postDataJSON().document
    expect(originalDocument.regions[0].layers[0]).toMatchObject({
      text: '队名\n08', curveDeg: 75, paragraphSpacingPct: 20, letterSpacingPct: 5, slantDeg: -12,
    })
    await mobile.goto(new URL('/login', page.url()).href)
    await mobile.getByLabel('RefOne 账号', { exact: true }).fill('19900000' + '101')
    await mobile.getByLabel('密码', { exact: true }).fill(account + '-test')
    await mobile.getByRole('button', { name: '登录', exact: true }).click()
    await mobile.getByRole('button', { name: '打开菜单' }).click()
    await expect(mobile.getByTestId('membership')).toContainText('练习会员')
    await page.goto('/products')
    await page.locator('header [aria-haspopup="menu"]').click()
    await page.getByRole('menuitem', { name: '退出登录' }).click()
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible()
    await mobile.goto(new URL('/editor/1?variant=1', page.url()).href)
    await mobile.getByRole('button', { name: '我的设计' }).click()
    const opened = mobile.waitForResponse(r => r.request().method() === 'GET' && r.url().endsWith('/designs/' + designId))
    await mobile.getByRole('dialog').getByRole('button', { name: '打开', exact: true }).first().click()
    const detail = (await (await opened).json()).data
    expect(detail).toMatchObject({ designId, revision, document: originalDocument })
    await expect(mobile.getByTestId('save-message')).toHaveText('已打开保存的设计')
    await expect(mobile.getByTestId('layer-count')).toHaveText('1 / 20')
    expect(await mobile.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('example.invalid'))).toBe(false)
  } finally {
    await second.close()
  }
})
