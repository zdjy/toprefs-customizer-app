import type { ProductAvailability } from '@toprefs-customizer/contracts'
import { objectValue, onlyFields } from '@toprefs-customizer/design-core'
import { request } from '../client'
import { uuid } from '../designs'

function parse(input: unknown, id: string): ProductAvailability {
  const row = objectValue(input)
  onlyFields(row, ['productId', 'version', 'listed', 'availabilityRevision'])
  const { listed, availabilityRevision } = row
  if (row.productId !== id || typeof listed !== 'boolean' || typeof availabilityRevision !== 'number' ||
    !Number.isSafeInteger(availabilityRevision) || availabilityRevision < 0) throw Error('商品状态待核实')
  return { productId: id, listed, version: uuid(row.version), availabilityRevision }
}
function path(id: string) {
  if (!/^[1-9][0-9]{0,15}$/.test(id)) throw Error('商品编号无效')
  return '/v2/products/' + id + '/availability'
}
export async function availability(id: string) {
  return parse(await request(path(id)), id)
}
export function subscribe(id: string, update: (row: ProductAvailability) => void, disconnected: () => void) {
  const source = new EventSource('/api' + path(id) + '/events')
  source.onmessage = event => {
    try { update(parse(JSON.parse(event.data), id)) }
    catch { disconnected() }
  }
  source.onerror = disconnected
  return () => source.close()
}
