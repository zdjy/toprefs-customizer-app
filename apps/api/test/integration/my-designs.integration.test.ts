import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { emptyEditorDocument, objectValue, parseEditingContext } from '@toprefs-customizer/design-core'
import { reserveFreePort, startApi } from './support/api-process'

test('列表只含本人保存摘要，匿名、换号及预期账号不匹配均不能读取原作品', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  async function call(path: string, headers: Record<string, string>, body?: object, status = 200) {
    const response = await fetch(api.baseUrl + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    })
    expect(response.status).toBe(status)
    expect(response.headers.get('cache-control')).toContain('no-store')
    const envelope = objectValue(await response.json())
    expect(envelope.ok).toBe(status === 200)
    return { envelope, response }
  }
  async function login(identifier: string) {
    const { response, envelope } = await call('v1/session', {}, { identifier, password: identifier + '-test' })
    const cookie = response.headers.get('set-cookie')?.split(';')[0]
    const { id } = objectValue(envelope.data)
    if (!cookie || typeof id !== 'string') throw Error('模拟登录失败')
    return { cookie, 'X-Expected-Account': id }
  }
  try {
    const owner = await login('demo-a')
    const usage = 'v2/design-usage'
    expect((await call(usage, owner)).envelope.data).toEqual({ used: 0, limit: 100 })
    const choice = { productId: '1', variantId: '2' }
    const opened = objectValue((await call('v2/editing-contexts', {}, choice)).envelope.data)
    const designName = '仅本人可见的红色款'
    const operationId = randomUUID()
    const saved = objectValue((await call('v2/designs', owner, {
      contextId: opened.contextId, expectedRevision: 0, operationId, designName,
      document: emptyEditorDocument(parseEditingContext(opened.context)),
    })).envelope.data)
    const list = (await call('v2/designs', owner)).envelope
    const summary = {
      designId: saved.designId, designName, revision: 1, listed: true,
      product: opened.product, variantId: choice.variantId, updated: expect.any(String),
    }
    expect(list.data).toEqual({ items: [summary] })
    const other = await login('demo-b')
    expect((await call(usage, owner)).envelope.data).toEqual({ used: 1, limit: 100 })
    expect((await call(usage, other)).envelope.data).toEqual({ used: 0, limit: 100 })
    await call(usage, {}, undefined, 401)
    await call(usage, { ...owner, cookie: other.cookie }, undefined, 403)
    const detail = 'v2/designs/' + saved.designId
    const restored = (await call(detail, owner)).envelope
    expect(restored.data).toEqual({
      ...summary,
      contextId: opened.contextId, context: opened.context,
      document: emptyEditorDocument(parseEditingContext(opened.context)),
    })
    const foreign = (await call(detail, other, undefined, 404)).envelope
    const expired = (await call(detail, {}, undefined, 401)).envelope
    const switched = (await call(detail, { ...owner, cookie: other.cookie }, undefined, 403)).envelope
    const empty = (await call('v2/designs', other)).envelope
    expect(empty.data).toEqual({ items: [] })
    const guest = (await call('v2/designs', {}, undefined, 401)).envelope
    const mismatch = (await call('v2/designs', { ...owner, cookie: other.cookie }, undefined, 403)).envelope
    for (const envelope of [guest, mismatch, empty, foreign, expired, switched]) {
      const payload = JSON.stringify(envelope)
      expect(payload).not.toContain(designName)
      expect(payload).not.toContain(String(saved.designId))
      expect(payload).not.toContain(operationId)
    }
    for (const envelope of [list, guest, mismatch, empty, foreign, expired, switched]) {
      expect(JSON.stringify(envelope)).not.toMatch(/"(?:document|contextId|owner|password|token|email|mobile|cookie)"/i)
    }
  } finally {
    await api.stop()
  }
}, 30000)
