import { expect, test } from 'vitest'
import { reserveFreePort, startApi } from './support/api-process'
test('商品上下文绑定具体规格，拒绝跨款规格', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()) })
  try {
    const open = (variantId: string) => fetch(api.baseUrl + '/api/v1/editing-contexts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: '1', variantId }) })
    expect((await open('6')).status).toBe(400)
    expect(await (await open('1')).json()).toMatchObject({ data: { variantId: '1', contextId: expect.any(String), context: { product: { productId: '1' } } } })
  } finally { await api.stop() }
})
