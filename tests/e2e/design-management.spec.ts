import { expect, test, type Page } from '@playwright/test'
import { Pool } from 'pg'
import { loadApiSettings } from '../../apps/api/src/config/env'
import { tmpdir } from 'node:os'
import path from 'node:path'

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
const add = (page: Page) => page.getByTestId('add-text').click()
async function save(page: Page) {
  const response = page.waitForResponse(r => {
    const path = new URL(r.url()).pathname
    return (r.request().method() === 'POST' && path === '/api/v2/designs') ||
      (r.request().method() === 'PUT' && path.startsWith('/api/v2/designs/'))
  })
  await click(page, '保存设计')
  return response
}

async function list(page: Page) {
  await click(page, '我的设计')
  await expect(page.getByRole('dialog').getByText('原始设计', { exact: true })).toBeVisible()
}

test('旧修订可放弃或另存，复制不自动保存，竞争最后一个名额', async ({ page, context }) => {
  test.setTimeout(50000)
  const second = await context.newPage()
  await second.setViewportSize({ width: 390, height: 844 })
  await page.goto('/login')
  const account = 'demo-a'
  await page.locator('#mall-login').fill(account)
  await page.locator('#mall-password').fill(account + '-test')
  await click(page, '登录')
  await page.locator('header [aria-haspopup="menu"]').click()
  await expect(page.getByTestId('membership')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.goto('/editor/1?variant=2')
  await add(page)
  await click(page, '改名')
  await page.locator('#design-name').fill('原始设计')
  await click(page, '确定')
  const first = await save(page)
  expect(first.status()).toBe(200)
  const id = (await first.json()).data.designId
  await second.goto('/editor/1?variant=2')
  await list(second)
  await click(second, '打开')
  await expect(second.getByTestId('save-message')).toHaveText('已打开保存的设计')
  await add(page)
  expect((await save(page)).status()).toBe(200)
  await add(second)
  await add(second)
  expect((await save(second)).status()).toBe(409)
  await expect(second.getByRole('dialog', { name: '保存冲突' })).toBeVisible()
  await expect(second.getByTestId('layer-count')).toHaveText('3 / 20')
  await click(second, '放弃修改并加载最新版')
  await second.getByRole('alertdialog').getByRole('button', { name: '放弃并加载' }).click()
  await expect(second.getByTestId('save-message')).toHaveText('已打开保存的设计')
  await expect(second.getByTestId('layer-count')).toHaveText('2 / 20')
  await add(page)
  expect((await save(page)).status()).toBe(200)
  await add(second)
  await add(second)
  expect((await save(second)).status()).toBe(409)
  await click(second, '另存副本')
  await expect(second.getByTestId('save-message')).toContainText('副本尚未保存')
  const { database, catalogDir } = loadApiSettings()
  if (process.env.NODE_ENV !== 'test' || database.name !== 'customizer_test' || database.host !== '127.0.0.1' ||
      database.port !== Number(process.env.TEST_DB_PORT) || !catalogDir || path.dirname(catalogDir) !== path.resolve(tmpdir()) ||
      !/^catalog-test-[a-zA-Z0-9]+$/.test(path.basename(catalogDir))) throw Error('需要独立场景库')
  const pool = new Pool({ ...database, database: database.name })
  const count = async () => Number((await pool.query('select count(*) as n from designs')).rows[0].n)
  try {
    expect(await count()).toBe(1)
    await click(second, '改名')
    await expect(second.locator('#design-name')).toHaveValue('原始设计-副本')
    await second.locator('#design-name').fill('新副本')
    await click(second, '确定')
    expect((await save(second)).status()).toBe(200)
    expect(await count()).toBe(2)
    await list(second)
    const item = second.getByRole('listitem').filter({ hasText: '新副本' })
    await item.getByRole('button', { name: '打开' }).click()
    await expect(second.getByTestId('save-message')).toHaveText('已打开保存的设计')
    await expect(second.getByTestId('layer-count')).toHaveText('4 / 20')
    await list(second)
    await second.getByRole('listitem').filter({ hasText: '原始设计' }).getByRole('button', { name: '复制', exact: true }).click()
    await expect(second.getByTestId('save-message')).toContainText('副本尚未保存')
    expect(await count()).toBe(2)
    await expect(second.getByTestId('layer-count')).toHaveText('3 / 20')
    expect(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await pool.query(`with inserted as (
      insert into editing_contexts(version,variant) select c.version,c.variant from editing_contexts c
      join designs d on d.context=c.id cross join generate_series(1,97) where d.id=$1 returning id
    ) insert into designs(owner,context,revision) select 'mock:a',id,1 from inserted`, [id])
    expect(await count()).toBe(99)
    const third = await context.newPage()
    await third.goto('/editor/1?variant=2')
    await add(third)
    const results = await Promise.all([save(third), save(second)])
    expect(results.map(r => r.status()).sort()).toEqual([200,409])
    const loser = results.findIndex(r => r.status() === 409)
    expect((await results[loser].json()).error.details.reason).toBe('design_limit')
    await expect([third,second][loser].getByTestId('save-message')).toContainText('设计份数已满')
    await expect([third,second][loser].getByTestId('layer-count')).toHaveText(loser === 0 ? '1 / 20' : '3 / 20')
    expect(await count()).toBe(100)
    await add(page)
    expect((await save(page)).status()).toBe(200)
    expect(await count()).toBe(100)
    const library = await context.newPage()
    await library.goto('/my-designs')
    await expect(library.getByTestId('design-usage')).toHaveText('已用 100 / 100 份')
    await expect(library.getByText('保存份数已达上限（100 / 100 份）', { exact: true })).toBeVisible()
    await library.getByRole('searchbox', { name: '搜索设计名称' }).fill('原始设计')
    await expect(library.getByTestId('design-usage')).toHaveText('已用 100 / 100 份')
    await expect(library.getByRole('main').getByRole('listitem').first()).toBeVisible()
  } finally { await pool.end() }
})
