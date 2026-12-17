import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { emptyEditorDocument, objectValue, parseEditingContext } from '@toprefs-customizer/design-core'
import { reserveFreePort, startApi } from './support/api-process'

async function data(response: Response) {
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toContain('no-store')
  return objectValue(objectValue(await response.json()).data)
}

test('重启后按原规格重开，其他客户的列表、详情和回执均不包含该设计', async () => {
  const launch = async () => startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  let api = await launch()
  function call(route: string, customer: Record<string, string>, body?: object) {
    return fetch(`${api.baseUrl}/api/v1/${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin', ...customer },
      body: body ? JSON.stringify(body) : undefined,
    })
  }
  async function login(name: string) {
    const response = await call('session', {}, { identifier: name, password: `${name}-test` })
    const { id } = await data(response)
    const cookie = response.headers.get('set-cookie')?.split(';')[0]
    if (!cookie || typeof id !== 'string') throw new Error('模拟登录未成功')
    return { cookie, 'X-Expected-Account': id }
  }
  try {
    const owner = await login('demo-a')
    const choice = { productId: '1', variantId: '2' }
    const opened = await data(await call('editing-contexts', {}, choice))
    const document = emptyEditorDocument(parseEditingContext(opened.context))
    const operationId = randomUUID()
    const receipt = await data(await call('designs', owner, {
      contextId: opened.contextId, expectedRevision: 0, operationId, document,
    }))
    const detail = `designs/${receipt.designId}`
    const lookup = `design-operations/${operationId}`
    await api.stop()
    api = await launch()
    const same = await login('demo-a')
    expect(await data(await call(detail, same))).toMatchObject({ document, variantId: choice.variantId, revision: 1 })
    expect(await data(await call(lookup, same))).toEqual(receipt)
    const other = await login('demo-b')
    expect(await data(await call('designs', other))).toEqual({ items: [] })
    for (const path of [detail, lookup]) {
      const response = await call(path, other)
      expect(response.status).toBe(404)
      const error = await response.text()
      expect(error).not.toContain(String(receipt.designId))
      expect(error).not.toContain(operationId)
    }
  } finally { await api.stop() }
}, 30000)
