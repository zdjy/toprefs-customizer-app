import { test, expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import { Pool } from 'pg'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { loadApiSettings } from '../../apps/api/src/config/env'

function testDatabase() {
  const { database, catalogDir } = loadApiSettings()
  if (process.env.NODE_ENV !== 'test' || database.name !== 'customizer_test' || database.host !== '127.0.0.1' ||
      database.port !== Number(process.env.TEST_DB_PORT) || !catalogDir || path.dirname(catalogDir) !== path.resolve(tmpdir()) ||
      !/^catalog-test-[a-zA-Z0-9]+$/.test(path.basename(catalogDir))) throw Error('仅在场景运行器的隔离库验证下架')
  return new Pool({ ...database, database: database.name })
}

async function effect(page: Page) {
  const trigger = page.getByRole('button', { name: '下载', exact: true })
  await trigger.click()
  await page.getByRole('button', { name: '下载效果图', exact: true }).click()
}

async function login(page: Page, name: string) {
  const form = page.getByRole('dialog', { name: '登录后继续' })
  await form.getByLabel('RefOne 账号', { exact: true }).fill(name)
  await form.getByLabel('密码', { exact: true }).fill(name + '-test')
  await form.getByRole('button', { name: '登录', exact: true }).click()
}

for (const mobile of [false, true]) {
  test.describe(mobile ? '窄屏' : '桌面', () => {
    test.use({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, hasTouch: mobile, colorScheme: mobile ? 'dark' : 'light' })
    test('取消登录不保存，登录后一次保存，下载完整 PNG，重试不重复保存', async ({ page }) => {
      test.setTimeout(60000)
      const writes: string[] = []
      const jobs: string[] = []
      page.on('request', req => {
        if (req.method() === 'GET') return
        if (/\/v2\/designs(\/|$)/.test(req.url())) writes.push(req.method())
        if (req.url().endsWith('/v1/exports')) jobs.push(req.postDataJSON().operationId)
      })
      await page.goto('/editor/1?variant=1')
      await page.getByTestId('add-text').click()
      await effect(page)
      await page.getByRole('dialog', { name: '登录后继续' }).getByText('返回编辑').click()
      expect(writes).toEqual([])
      expect(jobs).toHaveLength(0)
      await effect(page)
      await login(page, mobile ? 'demo-b' : 'demo-a')
      const dialog = page.getByRole('dialog', { name: '下载效果图' })
      await expect(dialog).toContainText('已生成第 1 版', { timeout: 25000 })
      expect(writes).toEqual(['POST'])
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      for (const name of ['正面','背面','多面总览']) {
        const button = dialog.getByRole('button', { name: '下载' + name })
        const received = page.waitForEvent('download')
        if (mobile) await button.tap()
        else await button.press('Enter')
        const file = await received
        const image = sharp(await file.path())
        const info = await image.metadata()
        expect(info.format).toBe('png')
        expect(Math.max(info.width, info.height)).toBe(name === '多面总览' ? 4096 : 2048)
        await image.resize(32).raw().toBuffer()
      }
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      const reads: import('@playwright/test').Route[] = []
      await page.route('**/api/v1/exports/*', route => { reads.push(route) })
      await effect(page)
      await expect.poll(() => reads.length).toBe(1)
      await expect.soft(dialog.getByRole('button', { name: '下载正面' })).toHaveCount(0)
      const first = reads[0]!
      const jobUrl = first.request().url()
      const jobId = jobUrl.split('/').at(-1)
      expect(first.request().method()).toBe('GET')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await page.clock.install()
      const late = page.waitForResponse(jobUrl)
      await first.fulfill({ json: { ok: true, data: { jobId, revision: 1, files: [], status: 'running' } } })
      await (await late).finished()
      await page.clock.runFor(1500)
      await expect(dialog).toBeHidden()
      await expect(page.getByText('正在生成各面和总览…')).toHaveCount(0)
      expect(reads).toHaveLength(1)
      await effect(page)
      await expect.poll(() => reads.length).toBe(2)
      expect(reads[1]!.request().url()).toBe(jobUrl)
      expect(reads[1]!.request().method()).toBe('GET')
      await reads[1]!.continue()
      await page.unroute('**/api/v1/exports/*')
      await expect(dialog).toContainText('已生成第 1 版')
      expect(writes).toEqual(['POST'])
      expect(jobs).toHaveLength(1)
      await dialog.getByText('返回编辑').click()
      await page.getByTestId('add-text').click()
      await page.route('**/api/v2/designs/*', route => route.fulfill({ status: 409, json: { ok: false, error: { code: 'conflict', message: 'conflict' } } }), { times: 1 })
      await effect(page)
      await expect(page.getByTestId('save-message')).toContainText('保存冲突')
      await expect(dialog).not.toBeVisible()
      expect(jobs).toHaveLength(1)
      await effect(page)
      await expect(dialog).toContainText('已生成第 2 版', { timeout: 25000 })
      expect(jobs).toHaveLength(2)
      expect(new Set(jobs).size).toBe(2)
    })

    test('状态查询失联只核对原任务，下架首导与复用均确认，取消保留修改', async ({ page }) => {
      test.setTimeout(60000)
      const pool = testDatabase()
      const listed = (value: boolean) => pool.query(
        "update products set listed=$1, availability_revision=availability_revision+1 where external='1' and source='tmart-local' and listed<>$1", [value])
      const dialog = page.getByRole('dialog', { name: '下载效果图' })
      const posts: string[] = []
      const writes: string[] = []
      await page.goto('/editor/1?variant=1')
      const transitions = await page.evaluateHandle(() => {
        const changes: string[] = []
        new MutationObserver(records => {
          for (const record of records) {
            if (record.target instanceof HTMLDialogElement && record.target.matches('[role=alertdialog]')) {
              changes.push(record.oldValue === null ? 'open' : 'close')
            }
          }
        }).observe(document, { subtree: true, attributes: true, attributeFilter: ['open'], attributeOldValue: true })
        return changes
      })
      let accept = false
      async function answerPrompt() {
        const prompt = page.getByRole('alertdialog')
        await expect(prompt).toHaveAccessibleName('商品已下架')
        await expect(prompt).toHaveAccessibleDescription(/第 1 版/)
        await expect(prompt.getByRole('button', { name: '取消' })).toBeFocused()
        await prompt.getByRole('button', { name: accept ? '下载已保存版本' : '取消' }).click()
        await expect(prompt).toHaveCount(0)
      }
      page.on('request', request => {
        if (request.method() === 'GET') return
        if (request.url().endsWith('/v1/exports')) posts.push(request.postDataJSON().operationId)
        if (/\/v2\/designs(\/|$)/.test(request.url())) writes.push(request.method())
      })
      const save = page.getByRole('button', { name: '保存设计' })
      const checkListing = page.getByRole('button', { name: '检查上架状态' })
      const state = page.getByTestId('save-state')
      const add = page.getByTestId('add-text')
      async function expectReadOnly() {
        await expect(state).toContainText('已下架')
        await expect(save).toBeDisabled()
        await expect(add).not.toBeVisible()
        await expect(checkListing).toBeVisible()
      }
      async function relist(layers: number) {
        await listed(true)
        await checkListing.click()
        await expect(save).toBeEnabled()
        await expect(page.getByTestId('layer-count')).toHaveText(`${layers} / 20`)
      }
      try {
        await add.click()
        await page.getByRole('button', { name: '保存设计' }).click()
        await login(page, mobile ? 'demo-b' : 'demo-a')
        await expect(page.getByTestId('save-message')).toHaveText('已保存')
        await expect(page.locator('#unavailable-help')).toContainText('保存设计、下载效果图和检查制版资料')
        expect((await listed(false)).rowCount).toBe(1)
        await effect(page)
        await answerPrompt()
        await expect(dialog).not.toBeVisible()
        expect(await transitions.jsonValue()).toEqual(['open', 'close'])
        expect(posts).toHaveLength(0)
        await expectReadOnly()
        await relist(1)
        await page.route('**/api/v1/exports/*', route => route.abort(), { times: 1 })
        await effect(page)
        await expect(dialog.getByRole('alert')).toBeVisible()
        expect(posts).toHaveLength(1)
        const status = async () => (await pool.query('select status from effect_jobs where operation=$1', [posts[0]])).rows[0]?.status
        await expect.poll(status, { timeout: 25000 }).toBe('succeeded')
        await dialog.getByRole('button', { name: '重试' }).click()
        await expect(dialog).toContainText('已生成第 1 版')
        expect(posts).toHaveLength(1)
        await page.keyboard.press('Escape')
        await listed(false)
        accept = true
        await effect(page)
        await answerPrompt()
        await expect(dialog).toContainText('已生成第 1 版')
        expect(await transitions.jsonValue()).toEqual(['open', 'close', 'open', 'close'])
        await page.keyboard.press('Escape')
        await expectReadOnly()
        expect(posts).toHaveLength(1)
        await relist(1)

        accept = false
        await add.click()
        await expect(state).toContainText('未保存')
        await listed(false)
        const recheck = page.waitForResponse(response => response.url().endsWith('/v2/products/1/availability'))
        await effect(page)
        expect((await (await recheck).json()).data.listed).toBe(false)
        await expect(page.getByTestId('save-message')).toContainText('下架')
        await expect(page.getByTestId('save-state')).toContainText(/下架.*未保存/)
        await effect(page)
        await answerPrompt()
        expect(await transitions.jsonValue()).toEqual(['open', 'close', 'open', 'close', 'open', 'close'])
        await expect(dialog).not.toBeVisible()
        expect(posts).toHaveLength(1)
        accept = true
        await effect(page)
        await answerPrompt()
        await expect(dialog).toContainText('已生成第 1 版')
        expect(await transitions.jsonValue()).toEqual(['open', 'close', 'open', 'close', 'open', 'close', 'open', 'close'])
        expect(posts).toHaveLength(1)
        expect(new Set(posts).size).toBe(1)
        expect(writes).toEqual(['POST'])
        await page.keyboard.press('Escape')
        await expectReadOnly()
        await relist(2)
        await expect(state).toContainText('未保存')
      } finally {
        await listed(true)
        await pool.end()
      }
    })
  })
}
