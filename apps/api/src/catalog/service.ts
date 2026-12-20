import { ConflictException, BadRequestException, GoneException, Inject, Injectable, NotFoundException, StreamableFile } from '@nestjs/common'
import { and, eq, sql } from 'drizzle-orm'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { MallContext, MallItem } from '@toprefs-customizer/contracts'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { DatabaseService } from '../database/database.service'
import { contexts, products, published, variants, versions } from './tables'

import { catalogSource, project } from './adapter'
import { checks, releases } from '../admin/publication-tables'
import { currentPolicy } from './policy'
import { IdentityService } from '../session/identity'
import type { IncomingHttpHeaders } from 'node:http'

@Injectable()
export class CatalogService {
  constructor(private readonly database: DatabaseService, @Inject(API_SETTINGS) readonly settings: ApiSettings,
    private readonly identity: IdentityService) {}

  private current() {
    if (!this.settings.catalogDir) throw new NotFoundException()
    return this.database.db.select({ item: versions.item, templates: versions.templates, listed: products.listed })
      .from(products).innerJoin(published, eq(products.id, published.product))
      .innerJoin(versions, and(eq(versions.id, published.version), eq(versions.product, products.id)))
  }

  async list(query: unknown, offset: unknown, v2 = false, category?: string): Promise<{ items: MallItem[] }> {
    if (typeof query !== 'string' || query.length > 60 || typeof offset !== 'string' || !/^\d{1,6}$/.test(offset)) throw new BadRequestException()
    const q = query.trim()
    const match = /^\d+$/.test(q) ? eq(products.external, q) : sql`strpos(lower(${versions.item}->>'name'), lower(${q})) > 0`
    // Existing product-list contract allows 20 items per page.
    if (category !== undefined && (typeof category !== 'string' || category.length > 100)) throw new BadRequestException()
    const filter = category ? sql`${versions.item}->>'category' = ${category}` : undefined
    const rows = await this.current().where(and(catalogSource(this.settings.practiceAdmin && v2), eq(products.listed, true), match, filter)).orderBy(products.id).limit(20).offset(Number(offset))
    return { items: rows.map(row => project(row, v2)) }
  }

  async detail(id: string, v2 = false) {
    const [row] = await this.current().where(and(catalogSource(this.settings.practiceAdmin && v2), eq(products.external, id))).limit(1)
    if (!row) throw new NotFoundException()
    if (!row.listed) throw new GoneException()
    return project(row, v2)
  }

  async open(input: unknown, v2 = false, headers: IncomingHttpHeaders = {}): Promise<MallContext> {
    if (!this.settings.catalogDir) throw new NotFoundException()
    if (!input || typeof input !== 'object' || Object.keys(input).length !== 2 || !('productId' in input) || !('variantId' in input)) throw new BadRequestException()
    const { productId, variantId } = input
    const session = this.settings.practiceAdmin ? await this.identity.read(headers) : undefined
    const owner = session?.status === 'authenticated' ? 'mock:' + session.id : undefined
    if (typeof productId !== 'string' || !(v2 && variantId === null) && (typeof variantId !== 'string' || !/^[1-9]\d{0,15}$/.test(variantId))) throw new BadRequestException()
    return this.database.db.transaction(async tx => {
      const [row] = await tx.select({ version: versions, listed: products.listed })
        .from(products).innerJoin(published, eq(products.id, published.product))
        .innerJoin(versions, and(eq(versions.id, published.version), eq(versions.product, products.id)))
        .where(and(catalogSource(this.settings.practiceAdmin && v2), eq(products.external, productId))).for('share')
      if (!row) throw new BadRequestException()
      const options = row.version.item.variants
      let variant: string | null = null
      if (variantId === null) {
        if (options.length) throw new BadRequestException()
      } else {
        if (!options.some(option => option.id === variantId)) throw new BadRequestException()
        const [found] = await tx.select({ id: variants.id }).from(variants)
          .where(and(eq(variants.product, row.version.product), eq(variants.external, variantId))).for('share')
        if (!found) throw new BadRequestException()
        variant = found.id
      }
      if (!row.listed) throw new GoneException()
      const context = row.version.templates[variantId ?? 'product']
      if (!context) throw new ConflictException()
      const product = project(row.version, v2)
      if (this.settings.practiceAdmin) context.policy = await currentPolicy(tx, owner, context.policy)
      const [binding] = await tx.insert(contexts).values({ version: row.version.id, variant, openedFromCatalog: true,
        ...(this.settings.practiceAdmin ? { policy: context.policy, copyOwner: owner } : {}) }).returning()
      context.product = { ...context.product, id: row.version.id, productId, name: row.version.item.name }
      return { product, variantId, context, contextId: binding.id }
    })
  }

  async photo(name: string) {
    if (!this.settings.catalogDir || !/^[a-f0-9]{64}\.(png|webp)$/.test(name)) throw new NotFoundException()
    const file = path.join(this.settings.catalogDir, 'products', name)
    const bytes = await readFile(file).catch(async () => {
      if (!this.settings.practiceAdmin) throw new NotFoundException()
      const rows = await this.database.db.select({ version: releases.version }).from(releases)
        .innerJoin(checks, eq(checks.id, releases.checkId))
        .where(sql`${checks.photos} @> jsonb_build_array(${name}::text)`)
      for (const row of rows) {
        const source = path.join(this.settings.catalogDir!, 'publication-checks', row.version, name)
        const image = await readFile(source).catch(() => null)
        if (image && createHash('sha256').update(image).digest('hex') === name.split('.')[0]) return image
      }
      throw new NotFoundException()
    })
    if (createHash('sha256').update(bytes).digest('hex') !== name.split('.')[0]) throw new NotFoundException()
    return new StreamableFile(bytes, { type: name.endsWith('.png') ? 'image/png' : 'image/webp' })
  }
}
