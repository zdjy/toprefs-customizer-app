import { expect, test, type Page } from '@playwright/test'
import { Pool } from 'pg'
import { readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { loadApiSettings } from '../../apps/api/src/config/env'

function isolatedCatalog() {
  const { database, catalogDir } = loadApiSettings()
  if (process.env.NODE_ENV !== 'test' || database.name !== 'customizer_test' || database.host !== '127.0.0.1' ||
      database.port !== Number(process.env.TEST_DB_PORT) || !catalogDir || path.dirname(catalogDir) !== path.resolve(tmpdir()) ||
      !/^catalog-test-[a-zA-Z0-9]+$/.test(path.basename(catalogDir))) throw Error('需要场景运行器的隔离库和临时目录')
  return { pool: new Pool({ ...database, database: database.name }), catalogDir }
}

async function signInAndSave(page: Page) {
  await page.getByRole('button', { name: '保存设计' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('RefOne 账号', { exact: true }).fill('demo-a')
  await dialog.getByLabel('密码', { exact: true }).fill('demo-a-test')
  await dialog.getByRole('button', { name: '登录', exact: true }).click()
}

for (const mode of ['重新上传', '删除图层', '暂存过期'] as const) {
  test('首次保存失败后，按当前画布恢复：' + mode, async ({ page }) => {
    const { pool, catalogDir } = isolatedCatalog()
    try {
      const operations: string[] = []
      const statuses: number[] = []
      let uploads = 0
      let assetFile = ''
      page.on('response', response => {
        if (response.request().method() === 'POST' && response.url().includes('/design-assets/')) uploads++
      })
      await page.route('**/api/v2/designs', async route => {
        const body = route.request().postDataJSON()
        operations.push(body.operationId)
        if (operations.length === 1) {
          const local = body.document.regions[0].layers[0].assetId
          const sql = mode === '暂存过期' ? "update design_assets set created=now()-interval '25 hours' where local=$1 returning id" :
            'delete from design_assets where local=$1 returning id'
          const result = await pool.query(sql, [local])
          assetFile = path.join(catalogDir, 'private', result.rows[0].id)
          await rm(assetFile)
          if (mode === '暂存过期') return route.fulfill({ status: 409 })
        }
        const response = await route.fetch()
        statuses.push(response.status())
        await route.fulfill({ response })
      })
      await page.goto('/editor/1?variant=1')
      const png = await page.evaluate(() => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 32
        canvas.getContext('2d')!.fillRect(0, 0, 16, 16)
        return canvas.toDataURL().split(',')[1]
      })
      const bytes = Buffer.from(png, 'base64')
      await page.getByTestId('image-file').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: bytes })
      await expect(page.getByTestId('layer-count')).toHaveText('1 / 20')
      await signInAndSave(page)
      const message = page.getByTestId('save-message')
      await expect(message).toContainText(/未保存|未覆盖|手动重试/)
      if (mode === '删除图层') await page.getByRole('button', { name: '删除图层' }).click()
      await page.getByRole('button', { name: '保存设计' }).click()
      await expect(message).toHaveText('已保存')
      expect(operations).toHaveLength(2)
      expect(operations[1]).not.toBe(operations[0])
      expect(statuses).toEqual(mode === '暂存过期' ? [200] : [404, 200])
      expect(uploads).toBe(mode === '删除图层' ? 1 : 2)
      const saved = await pool.query('select document from design_revisions where operation=$1', [operations[1]])
      expect(saved.rows[0].document.regions[0].layers).toHaveLength(mode === '删除图层' ? 0 : 1)
      if (mode === '暂存过期') expect(await readFile(assetFile)).toEqual(bytes)
    } finally { await pool.end() }
  })
}

test('下架阻塞首次保存，重新上架后原画布可编辑并提交原上下文', async ({ page }) => {
  const { pool } = isolatedCatalog()
  const lock = await pool.connect()
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/editor/1?variant=2')
    await page.getByTestId('add-text').click()
    await lock.query('begin')
    await lock.query("update products set listed=false where external='1'")
    const pid = (await lock.query('select pg_backend_pid() as pid')).rows[0].pid
    const pending = page.waitForResponse(r => r.url().endsWith('/designs') && r.request().method() === 'POST')
    await signInAndSave(page)
    await expect.poll(async () => (await pool.query('select 1 from pg_stat_activity where $1::integer = any(pg_blocking_pids(pid))', [pid])).rowCount).toBe(1)
    await lock.query('commit')
    const refused = await pending
    expect(refused.status()).toBe(410)
    const context = refused.request().postDataJSON().contextId
    expect((await pool.query('select id from designs where context=$1', [context])).rowCount).toBe(0)
    const save = page.getByRole('button', { name: '保存设计' })
    await expect(save).toBeDisabled()
    const refresh = page.getByRole('button', { name: '检查上架状态' })
    await refresh.click()
    await expect(page.getByTestId('save-message')).toContainText('仍未上架')
    await expect(save).toBeDisabled()
    await lock.query("update products set listed=true where external='1'")
    await refresh.press('Enter')
    await expect(page.getByTestId('layer-count')).toHaveText('1 / 20')
    await page.getByTestId('add-text').click()
    await save.click()
    await expect(page.getByTestId('save-message')).toHaveText('已保存')
    const saved = await pool.query('select document from design_revisions r join designs d on d.id=r.design where d.context=$1', [context])
    expect(saved.rows[0].document.regions[0].layers).toHaveLength(2)
  } finally {
    await lock.query('rollback')
    await lock.query("update products set listed=true where external='1'")
    lock.release()
    await pool.end()
  }
})
