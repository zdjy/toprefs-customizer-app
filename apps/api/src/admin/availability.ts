import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common'
import type { IncomingHttpHeaders } from 'node:http'
import { parseEditingContext } from '@toprefs-customizer/design-core'
import type { AvailabilityReceipt, PublishedProduct } from '@toprefs-customizer/contracts'
import { and, eq } from 'drizzle-orm'
import { ListingEvents } from '../catalog/listing'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { PRACTICE_SOURCE } from '../catalog/adapter'
import { products, published, variants, versions } from '../catalog/tables'
import { identifier } from '../designs/identifier'
import { verifyPhotos } from '../catalog/verify-photos'
import { fields } from './draft-input'
import { DraftService, type Tx } from './drafts'
import { auditReference } from './publication'
import { availabilityChanges, checks } from './publication-tables'

function live(tx: Tx) {
  return tx.select({ id: products.id, productId: products.external, version: published.version,
    availabilityRevision: products.availabilityRevision, listed: products.listed, item: versions.item })
    .from(products).innerJoin(published, eq(products.id, published.product))
    .innerJoin(versions, and(eq(versions.product, products.id), eq(versions.id, published.version)))
}

function summary({ item, ...row }: Awaited<ReturnType<typeof live>>[number]): PublishedProduct {
  return { ...row, name: item.name }
}

const practice = eq(products.source, PRACTICE_SOURCE)

@Injectable()
export class AvailabilityService {
  constructor(private readonly drafts: DraftService, private readonly listing: ListingEvents, @Inject(API_SETTINGS) private readonly settings: ApiSettings) {}

  list(headers: IncomingHttpHeaders) {
    return this.drafts.transact(headers, null, async tx => {
      const rows = await live(tx).where(practice).orderBy(products.external)
      return { items: rows.map(summary) }
    })
  }

  detail(headers: IncomingHttpHeaders, id: string) {
    return this.drafts.transact(headers, null, async tx => {
      const [row] = await live(tx).where(and(practice, eq(products.id, identifier(id))))
      if (!row) throw new NotFoundException()
      return summary(row)
    })
  }

  private async verify(tx: Tx, id: string, version: string) {
    const [current] = await tx.select().from(versions).where(and(eq(versions.product, id), eq(versions.id, version)))
    if (!current || !current.item.faceImages?.length || !current.item.variants.length) throw new ConflictException()
    const [snapshot] = await tx.select({ photos: checks.photos, result: checks.result }).from(checks)
      .where(and(eq(checks.product, id), eq(checks.id, version)))
    if (!snapshot || snapshot.result.status !== 'ready' || current.item.image !== snapshot.photos[0] ||
      snapshot.photos.length !== current.item.faceImages.length || snapshot.photos.some((name, i) => name !== current.item.faceImages?.[i]) ||
      snapshot.result.variants.length !== current.item.variants.length) throw new ConflictException()
    const choices = await tx.select({ id: variants.external }).from(variants).where(eq(variants.product, id))
    for (const choice of current.item.variants) {
      if (!choices.some(v => v.id === choice.id) || !snapshot.result.variants.some(v => v.id === choice.id && v.label === choice.label)) {
        throw new ConflictException()
      }
      try {
        const { product } = parseEditingContext(current.templates[choice.id])
        if (product.id !== version || product.productId !== current.item.id || product.faces.length !== snapshot.photos.length) {
          throw new ConflictException()
        }
      } catch { throw new ConflictException() }
    }
    await verifyPhotos(current, this.settings.catalogDir!)
  }

  async change(headers: IncomingHttpHeaders, id: string, body: unknown) {
    const receipt = await this.drafts.transact<AvailabilityReceipt>(headers, 'availability', async (tx, actor, audit) => {
      const input = fields(body, ['operationId', 'confirmed', 'expectedVersion', 'listed', 'expectedAvailabilityRevision'])
      const operationId = identifier(input.operationId)
      const version = identifier(input.expectedVersion)
      const { listed, expectedAvailabilityRevision: expected } = input
      if (input.confirmed !== true || typeof listed !== 'boolean' || typeof expected !== 'number' ||
        !Number.isSafeInteger(expected) || expected < 0) throw new BadRequestException()
      audit.target = identifier(id)
      audit.operation = operationId
      const [prior] = await tx.select().from(availabilityChanges).where(eq(availabilityChanges.operation, operationId))
      const revision = expected + 1
      if (prior) {
        if (prior.actor !== actor || prior.product !== id || prior.version !== version ||
          prior.revision !== revision || prior.listed !== listed) throw new ConflictException()
        audit.replay = true
      } else {
        const [row] = await live(tx).where(and(practice, eq(products.id, id))).for('update', { of: products })
        if (!row) throw new NotFoundException()
        if (row.listed === listed || row.version !== version || row.availabilityRevision !== expected) throw new ConflictException()
        if (listed) await this.verify(tx, id, version)
        await tx.update(products).set({ listed, availabilityRevision: revision }).where(eq(products.id, id))
        await tx.insert(availabilityChanges).values({ operation: operationId, product: id, actor, version, listed, revision })
      }
      return { operationId, status: 'succeeded', listed, version, availabilityRevision: revision }
    }, auditReference(id, body))
    this.listing.notify(id)
    return receipt
  }
}
