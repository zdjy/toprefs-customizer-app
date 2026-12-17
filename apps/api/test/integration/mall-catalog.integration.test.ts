import { test, expect } from 'vitest'
import { reserveFreePort, startApi } from './support/api-process'
import type { MallItem } from '@toprefs-customizer/contracts'

test('mall-catalog: offline snapshot and design eligibility', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  const base = api.baseUrl + '/api/v1/mall/'
  async function open(productId: string, variantId: string) {
    return fetch(base + 'editing-contexts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId, variantId }),
    })
  }
  try {
    const response = await fetch(base + 'products')
    const list = await response.json() as { data: { items: MallItem[] } }
    const items = list.data.items
    expect(items.map(item => item.id).sort()).toEqual(['1','4','5','6','7','8','9','10','11','12','13','14','15','16','17','18'].sort())
    const variants = items.flatMap(item => item.variants)
    expect(variants).toHaveLength(127)
    expect(variants.filter(option => option.soldOut)).toHaveLength(44)
    expect(variants.filter(option => option.image)).toHaveLength(82)
    expect(items.filter(item => !item.variants.length).map(item => item.id).sort()).toEqual(['6','9','10','11','13'].sort())
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(['id','name','price','image','summary','variants'].sort())
      expect(await (await fetch(base + 'products/' + item.id)).json()).toMatchObject({ ok: true, data: item })
      if (!item.variants.length) expect((await open(item.id, '1')).status).toBe(400)
      expect(new Set(item.variants.map(option => option.label)).size).toBe(item.variants.length)
      for (const option of item.variants) {
        const result = await open(item.id, option.id)
        expect(await result.json()).toMatchObject({ ok: true, data: {
          product: { id: item.id }, variantId: option.id, context: { product: { id: 'synthetic-plane-v1' } },
        } })
      }
    }
    for (const q of ['bks267', '18']) {
      const hit = await (await fetch(base + 'products?q=' + q)).json()
      expect(hit).toMatchObject({ ok: true, data: { items: [items.find(item => item.id === '18')] } })
    }
    expect((await open('18', '1')).status).toBe(400)
    expect((await fetch(base + 'images/unknown.png')).status).toBe(404)
    const images = new Set([...items.map(item => item.image), ...variants.flatMap(v => v.image ? [v.image] : [])])
    expect(images.size).toBe(98)
    for (const name of images) {
      const file = await fetch(base + 'images/' + name)
      expect(file.status).toBe(200)
      expect(file.headers.get('content-type')).toContain('image/')
      expect((await file.arrayBuffer()).byteLength).toBeGreaterThan(0)
    }
  } finally {
    await api.stop()
  }
}, 45000)
