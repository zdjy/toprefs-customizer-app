import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'
import { adaptSnapshot } from '../../src/catalog/adapter'
import { loadMall } from '../../src/mall/fixtures'

test('快照导入区分未知、售罄和有库存，拒绝非法数量', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tmart-stock-'))
  try {
    cpSync(resolve(__dirname, '../../../../fixtures/mock/mall'), dir, { recursive: true })
    const file = join(dir, 'tmart/catalog.json')
    const rows: { variants: { stock?: number | null }[] }[] = JSON.parse(readFileSync(file, 'utf8'))
    const product = rows[0]!
    const options = product.variants
    delete options[0]!.stock
    options[1]!.stock = null
    options[2]!.stock = 0
    options[3]!.stock = 5
    writeFileSync(file, JSON.stringify(rows))
    const item = loadMall(dir, false, true).snapshot[0]!
    const result = adaptSnapshot(item, product)
    expect(result.variants.slice(0, 4).map(v => [v.stock, v.soldOut])).toEqual([
      [null, false], [null, false], [0, true], [5, false],
    ])
    expect(() => loadMall(dir)).toThrow()
    options[0]!.stock = -1
    writeFileSync(file, JSON.stringify(rows))
    expect(() => loadMall(dir, false, true)).toThrow()
    expect(() => adaptSnapshot(item, product)).toThrow('invalid stock')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
