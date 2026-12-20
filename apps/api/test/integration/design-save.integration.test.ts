import { parseEditingContext } from '@toprefs-customizer/design-core'
import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { emptyEditorDocument, newTextLayer, objectValue } from '@toprefs-customizer/design-core'

async function responseData(response: Response) {
  expect(response.status).toBe(200)
  const envelope = objectValue(await response.json())
  expect(envelope.ok).toBe(true)
  return objectValue(envelope.data)
}
import { reserveFreePort, startApi } from './support/api-process'

test('首次保存重试返回同一回执，覆盖校验预期修订', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  try {
    const base = api.baseUrl + '/api/v1/'
    const headers = { 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin', Origin: api.baseUrl }
    const login = await fetch(base + 'session', { method: 'POST', headers, body: JSON.stringify({ identifier: 'demo-a', password: 'demo-a-test' }) })
    expect(login.status).toBe(200)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    const account = (await responseData(login)).id
    if (typeof account !== 'string') throw new Error('未返回账号编号')
    const opened = await fetch(base + 'editing-contexts', { method: 'POST', headers, body: JSON.stringify({ productId: '1', variantId: '2' }) })
    expect(opened.status).toBe(200)
    const { contextId, context } = await responseData(opened)
    const first = { operationId: randomUUID(), contextId, expectedRevision: 0, document: emptyEditorDocument(parseEditingContext(context)) }
    const save = (body: typeof first, id = '') => fetch(base + 'designs' + (id ? '/' + id : ''), {
      method: id ? 'PUT' : 'POST', headers: { ...headers, cookie, 'X-Expected-Account': account }, body: JSON.stringify(body),
    })
    const invalid = structuredClone(first.document)
    const text = newTextLayer('invalid-curve')
    if (text.kind !== 'text') throw Error('缺少文字')
    for (const adjustment of [{ curveDeg: 181 }, { slantDeg: -31 }, { letterSpacingPct: 10.5 }, { paragraphSpacingPct: 201 }]) {
      invalid.regions[0].layers = [{ ...text, ...adjustment }]
      expect((await save({ ...first, operationId: randomUUID(), document: invalid })).status).toBe(400)
    }
    const created = await save(first)
    expect(created.status).toBe(200)
    const receipt = await responseData(created)
    if (typeof receipt.designId !== 'string') throw new Error('未返回设计编号')
    expect(receipt).toEqual({ designId: expect.any(String), revision: 1, operationId: first.operationId })
    expect(await responseData(await save(first))).toEqual(receipt)
    const update = { ...first, expectedRevision: 1, operationId: randomUUID() }
    expect((await responseData(await save(update, receipt.designId))).revision).toBe(2)
    const conflict = await save({ ...update, operationId: randomUUID() }, receipt.designId)
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toMatchObject({ error: { details: { reason: 'revision_conflict' } } })
    const detail = await fetch(base + 'designs/' + receipt.designId, { headers: { cookie, 'X-Expected-Account': account } })
    expect(await responseData(detail)).toMatchObject({ revision: 2, document: update.document })
  } finally { await api.stop() }
}, 20000)
