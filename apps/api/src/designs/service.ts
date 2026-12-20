import { verifyPhotos } from '../catalog/verify-photos'
import { Logger, BadRequestException, ConflictException, GoneException, Inject, Injectable, NotFoundException, ServiceUnavailableException, StreamableFile } from '@nestjs/common'
import { and, desc, eq, sql } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { inspectImageBytes, parseEditorDocument, SAMPLE_FONT, type EditingContext, type EditorDocument } from '@toprefs-customizer/design-core'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { DatabaseService } from '../database/database.service'
import { catalogSource, PRACTICE_SOURCE, project } from '../catalog/adapter'
import { contexts, products, published, variants, versions } from '../catalog/tables'
import { visibleDesign } from './visibility'
import { assets, designs, references, revisions } from './tables'
import { EffectsService } from '../effects/service'
import { identifier } from './identifier'
import { limits } from '../admin/tables'
import { currentPolicy } from '../catalog/policy'

const hash = (input: Buffer | string) => createHash('sha256').update(input).digest('hex')

function parseSave(body: unknown) {
  if (!body || typeof body !== 'object' || Object.keys(body).length !== ('designName' in body ? 5 : 4) || !('contextId' in body) ||
      !('operationId' in body) || !('document' in body) || !('expectedRevision' in body)) throw new BadRequestException()
  const expected = body.expectedRevision
  if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 0) throw new BadRequestException()
  const designName = 'designName' in body ? body.designName : undefined
  if (designName !== undefined && (typeof designName !== 'string' || !designName.trim() || designName.length > 180 || /[\x00-\x1f]/.test(designName))) throw new BadRequestException()
  return { operation: identifier(body.operationId), context: identifier(body.contextId), document: body.document, expected, designName: designName?.trim() }
}
function template(version: typeof versions.$inferSelect, variant: string | null): EditingContext {
  if (variant === null ? version.item.variants.length !== 0 : !version.item.variants.some(v => v.id === variant)) {
    throw new NotFoundException()
  }
  const context = version.templates[variant ?? 'product']
  if (!context) throw new NotFoundException()
  return { ...context, product: { ...context.product, productId: version.item.id, name: version.item.name, id: version.id } }
}
const receiptFields = { designId: revisions.design, revision: revisions.revision, operationId: revisions.operation }

@Injectable()
export class DesignsService {
  constructor(private readonly database: DatabaseService, @Inject(API_SETTINGS) private readonly settings: ApiSettings,
    private readonly effects: EffectsService) {}

  private sweepTimer?: NodeJS.Timeout
  private readonly logger = new Logger(DesignsService.name)

  async onModuleInit() {
    if (!this.settings.catalogDir) return
    // Sweep at startup and hourly, bounding normal overrun of the 24h staging window to one hour.
    const sweep = async () => {
      try {
        await this.expireStaging()
      } catch {
        this.logger.warn('暂存原件清理未完成，下轮重试')
      }
    }
    await sweep()
    this.sweepTimer = setInterval(sweep, 60 * 60 * 1000)
    this.sweepTimer.unref()
  }

  onModuleDestroy() {
    clearInterval(this.sweepTimer)
  }

  private async expireStaging() {
    const stale = and(sql`${assets.created} < now() - interval '24 hours'`,
      sql`not exists (select 1 from ${references} where ${references.asset} = ${assets.id})`)
    const owners = await this.database.db.selectDistinct({ owner: assets.owner }).from(assets).where(stale)
    for (const { owner } of owners) {
      await this.database.db.transaction(async tx => {
        // Recheck after taking the same lock as save and upload. If unlink fails, retain rows for retry.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner}))`)
        const removed = await tx.delete(assets).where(and(eq(assets.owner, owner), stale)).returning({ id: assets.id })
        for (const row of removed) await rm(this.file(row.id), { force: true })
      })
    }
  }

  private file(id: string) {
    if (!this.settings.catalogDir) throw new NotFoundException()
    return path.resolve(this.settings.catalogDir, 'private', identifier(id))
  }

  async upload(owner: string, local: string, bytes: Buffer) {
    let mime: string
    try {
      const info = inspectImageBytes(bytes)
      mime = info.mime
      const image = sharp(bytes, { failOn: 'warning', limitInputPixels: 4096 * 4096 })
      const meta = await image.metadata()
      if (meta.width !== info.width || meta.height !== info.height || (meta.pages ?? 1) !== 1) throw new Error('image')
      await image.stats()
    } catch { throw new BadRequestException() }
    const digest = hash(bytes)
    const directory = path.dirname(this.file(local))
    await mkdir(directory, { recursive: true })
    await this.database.db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner}))`)
      const [prior] = await tx.select().from(assets).where(and(eq(assets.owner, owner), eq(assets.local, local)))
      if (prior && prior.digest !== digest) throw new ConflictException()
      if (prior) {
        const target = this.file(prior.id)
        const existing = await readFile(target).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error
          return null
        })
        if (!existing || hash(existing) !== digest) {
          // Only the original digest can restore this asset. Publish complete bytes atomically.
          const temporary = target + '.repair'
          try {
            await writeFile(temporary, bytes, { mode: 0o600 })
            await rename(temporary, target)
          } finally {
            await rm(temporary, { force: true })
          }
        }
        await tx.update(assets).set({ created: sql`clock_timestamp()` }).where(eq(assets.id, prior.id))
      } else {
        const [created] = await tx.insert(assets).values({ owner, local, digest, mime }).returning()
        await writeFile(this.file(created.id), bytes, { flag: 'wx', mode: 0o600 })
      }
    })
    return { assetId: local }
  }

  async bytes(owner: string, local: string) {
    const [row] = await this.database.db.select({ asset: assets }).from(assets)
      .innerJoin(references, eq(references.asset, assets.id)).innerJoin(revisions, eq(references.revision, revisions.id))
      .innerJoin(designs, eq(revisions.design, designs.id))
      .where(and(eq(assets.owner, owner), eq(assets.local, local), await visibleDesign(this.database.db, this.settings, owner))).limit(1)
    if (!row) throw new NotFoundException()
    const data = await readFile(this.file(row.asset.id))
    if (hash(data) !== row.asset.digest) throw new ServiceUnavailableException()
    return new StreamableFile(data, { type: row.asset.mime })
  }

  async receipt(owner: string, operation: string) {
    const [row] = await this.database.db.select(receiptFields).from(revisions)
      .innerJoin(designs, and(eq(designs.id, revisions.design), await visibleDesign(this.database.db, this.settings, owner)))
      .where(and(eq(revisions.owner, owner), eq(revisions.operation, operation)))
    if (!row) throw new NotFoundException()
    return row
  }

  async copyContext(owner: string, id: string) {
    return this.database.db.transaction(async tx => {
      const [source] = await tx.select({ version: contexts.version, variant: contexts.variant,
        external: variants.external, origin: products.source, product: versions.product, listed: products.listed })
        .from(designs).innerJoin(contexts, eq(designs.context, contexts.id))
        .innerJoin(versions, eq(versions.id, contexts.version)).innerJoin(products, eq(products.id, versions.product))
        .leftJoin(variants, eq(variants.id, contexts.variant))
        .where(and(eq(designs.owner, owner), eq(designs.id, id), await visibleDesign(tx, this.settings, owner, id), catalogSource(this.settings.practiceAdmin))).for('share', { of: products })
      if (!source) throw new NotFoundException()
      if (!source.listed) throw new GoneException()
      const [current] = await tx.select({ templates: versions.templates }).from(published)
        .innerJoin(versions, eq(published.version, versions.id)).where(eq(published.product, source.product))
      const fallback = current?.templates[source.external ?? 'product']?.policy ??
        (current && source.origin === PRACTICE_SOURCE ? Object.values(current.templates)[0]?.policy : undefined)
      if (!fallback) throw new ConflictException()
      const policy = this.settings.practiceAdmin ? await currentPolicy(tx, owner, fallback) : fallback
      const [binding] = await tx.insert(contexts).values({ version: source.version, variant: source.variant,
        copyOwner: owner, copySource: id, policy }).returning({ contextId: contexts.id })
      return { contextId: binding.contextId, policy }
    })
  }

  async save(owner: string, body: unknown, id?: string, v2 = false) {
    const input = parseSave(body)
    const digest = hash(JSON.stringify({ id, input }))
    const font = await readFile('fixtures/fonts/NotoSansSC.ttf')
    if (hash(font) !== SAMPLE_FONT.sha256) throw new ServiceUnavailableException()
    const result = await this.database.db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner}))`)
      const activeDesign = await visibleDesign(tx, this.settings, owner)
      const [old] = await tx.select({ ...receiptFields, digest: revisions.digest }).from(revisions)
        .where(and(eq(revisions.owner, owner), eq(revisions.operation, input.operation)))
      if (old) {
        if (old.digest !== digest) throw new ConflictException()
        const [available] = await tx.select({ id: designs.id }).from(designs).where(and(eq(designs.id, old.designId), activeDesign))
        if (!available) throw new NotFoundException()
        return { receipt: { designId: old.designId, revision: old.revision, operationId: old.operationId } }
      }
      const [binding] = await tx.select({ version: versions, variant: variants.external, listed: products.listed, copyOwner: contexts.copyOwner, copySource: contexts.copySource, openedFromCatalog: contexts.openedFromCatalog, policy: contexts.policy }).from(contexts)
        .innerJoin(versions, eq(versions.id, contexts.version)).innerJoin(products, eq(products.id, versions.product))
        .leftJoin(variants, and(eq(variants.id, contexts.variant), eq(variants.product, products.id)))
        .where(and(eq(contexts.id, input.context), catalogSource(this.settings.practiceAdmin && v2),
          sql`(${contexts.variant} is null or ${variants.id} is not null)`)).for('share', { of: products })
      if (!binding) throw new NotFoundException()
      if (!v2) project(binding.version, false, binding.variant)
      if (!binding.listed) throw new GoneException()
      if (binding.copyOwner && binding.copyOwner !== owner) throw new NotFoundException()
      // 旧上下文共用 copyOwner。仅当同账号同版本存在受限来源时要求重新选款。
      if (!id && binding.copyOwner && !binding.openedFromCatalog && !binding.copySource) {
        const [restricted] = await tx.select({ id: designs.id }).from(designs)
          .innerJoin(contexts, eq(designs.context, contexts.id))
          .where(and(eq(designs.owner, owner), eq(contexts.version, binding.version.id), sql`not (${activeDesign})`)).limit(1)
        if (restricted) throw new ConflictException()
      }
      if (!id && binding.copySource) {
        const [source] = await tx.select({ id: designs.id }).from(designs)
          .where(and(eq(designs.id, binding.copySource), eq(designs.owner, owner), activeDesign)).for('share')
        if (!source) throw new NotFoundException()
      }
      await verifyPhotos(binding.version, this.settings.catalogDir!)
      const context = template(binding.version, binding.variant)
      if (binding.policy) context.policy = binding.policy
      let document: EditorDocument
      try { document = parseEditorDocument(input.document, context, font) } catch { throw new BadRequestException() }
      const ids = new Set(document.regions.flatMap(region => region.layers.flatMap(layer => layer.kind === 'image' ? [identifier(layer.assetId)] : [])))
      const linked: string[] = []
      for (const local of ids) {
        const [asset] = await tx.select().from(assets).where(and(eq(assets.owner, owner), eq(assets.local, local))).for('share')
        if (!asset) throw new NotFoundException()
        const bytes = await readFile(this.file(asset.id)).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') throw new NotFoundException()
          throw error
        })
        if (hash(bytes) !== asset.digest) throw new NotFoundException()
        const [linkedDesign] = await tx.select({ available: sql<boolean>`bool_or(${activeDesign})` }).from(references)
          .innerJoin(revisions, eq(references.revision, revisions.id)).innerJoin(designs, eq(revisions.design, designs.id))
          .where(eq(references.asset, asset.id))
        if (linkedDesign.available === false) throw new NotFoundException()
        linked.push(asset.id)
      }
      const revision = input.expected + 1
      let design = id
      if (design) {
        const [updated] = await tx.update(designs).set({ revision, updated: new Date(), designName: input.designName }).where(and(activeDesign, eq(designs.id, design),
          eq(designs.owner, owner), eq(designs.revision, input.expected), eq(designs.context, input.context))).returning({ id: designs.id })
        if (!updated) {
          const [mine] = await tx.select({ id: designs.id }).from(designs).where(and(activeDesign, eq(designs.id, design), eq(designs.owner, owner), eq(designs.context, input.context)))
          if (!mine) throw new NotFoundException()
          throw new ConflictException('revision_conflict')
        }
      } else {
        if (input.expected !== 0) throw new BadRequestException()
        if (this.settings.practiceAdmin) await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext('practice-limits'), 1)`)
        const { used, limit } = await this.usage(owner, tx)
        if (used >= limit) throw new ConflictException('design_limit')
        const [created] = await tx.insert(designs).values({ owner, context: input.context, revision, designName: input.designName }).onConflictDoNothing().returning()
        if (!created) throw new ConflictException()
        design = created.id
      }
      const [saved] = await tx.insert(revisions).values({ owner, design, operation: input.operation, digest, revision, document }).returning()
      if (linked.length) await tx.insert(references).values(linked.map(asset => ({ revision: saved.id, asset })))
      return { receipt: { designId: design, revision, operationId: input.operation }, revisionId: saved.id }
    })
    if (result.revisionId) {
      this.effects.queueThumbnail({ owner, designId: result.receipt.designId, revisionId: result.revisionId, revision: result.receipt.revision })
    }
    return result.receipt
  }

  private async thumbnailRevision(owner: string, id: string, revision: number) {
    const [current] = await this.database.db.select({ id: revisions.id }).from(designs)
      .innerJoin(revisions, and(eq(revisions.design, designs.id), eq(revisions.revision, designs.revision), eq(revisions.owner, owner)))
      .where(and(eq(designs.id, id), eq(designs.owner, owner), eq(designs.revision, revision), await visibleDesign(this.database.db, this.settings, owner, id)))
    if (!current) throw new NotFoundException()
    return current.id
  }

  async retryThumbnail(owner: string, id: string, revision: number) {
    const revisionId = await this.thumbnailRevision(owner, id, revision)
    this.effects.queueThumbnail({ owner, designId: id, revisionId, revision })
  }

  async thumbnail(owner: string, id: string, revision: number) {
    const revisionId = await this.thumbnailRevision(owner, id, revision)
    if (this.effects.thumbnailPending(id, revision)) return null
    const file = path.join(this.settings.catalogDir!, 'thumbnails', id, revisionId + '.png')
    try {
      return new StreamableFile(await readFile(file), { type: 'image/png' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFoundException()
      throw new ServiceUnavailableException()
    }
  }

  async usage(owner: string, db: Pick<DatabaseService['db'], 'select'> = this.database.db) {
    const [total] = await db.select({ used: sql<number>`count(*)::integer` })
      .from(designs).where(and(eq(designs.owner, owner), eq(designs.status, 'active')))
    if (!this.settings.practiceAdmin) return { used: total.used, limit: 100 }
    const configured = await db.select().from(limits).where(sql`${limits.scope} in ('default', ${owner})`)
    const values = new Map(configured.map(item => [item.scope, item.value]))
    return { used: total.used, limit: values.get(owner) ?? values.get('default') ?? 100 }
  }

  private owned() {
    return this.database.db.select({ generation: designs.trashGeneration, designId: designs.id, revision: designs.revision, updated: designs.updated, designName: designs.designName, policy: contexts.policy,
      contextId: contexts.id, variantId: variants.external, version: versions, listed: products.listed })
      .from(designs).innerJoin(contexts, eq(contexts.id, designs.context)).innerJoin(versions, eq(versions.id, contexts.version))
      .leftJoin(variants, and(eq(variants.id, contexts.variant), eq(variants.product, versions.product))).innerJoin(products, eq(products.id, versions.product))
  }

  async list(owner: string, v2 = false) {
    const rows = await this.owned().where(and(catalogSource(this.settings.practiceAdmin && v2), eq(designs.owner, owner), await visibleDesign(this.database.db, this.settings, owner))).orderBy(desc(designs.updated), desc(designs.id))
    return { items: rows.map(({ version, variantId, listed, updated, designId, revision, generation, designName }) => ({
      ...(v2 ? { designName } : {}), ...(v2 && this.settings.practiceAdmin ? { generation } : {}),
      product: project(version, v2, variantId), variantId, listed, updated, designId, revision,
    })) }
  }

  async detail(owner: string, id: string, v2 = false) {
    const [row] = await this.owned().where(and(catalogSource(this.settings.practiceAdmin && v2), eq(designs.owner, owner), eq(designs.id, id), await visibleDesign(this.database.db, this.settings, owner, id)))
    if (!row) throw new NotFoundException()
    const [saved] = await this.database.db.select({ document: revisions.document }).from(revisions)
      .where(and(eq(revisions.owner, owner), eq(revisions.design, id), eq(revisions.revision, row.revision)))
    if (!saved) throw new NotFoundException()
    const { version, policy, generation, designName, ...info } = row
    await verifyPhotos(version, this.settings.catalogDir!)
    const context = template(version, row.variantId)
    if (policy) context.policy = policy
    return { ...info, ...(v2 ? { designName } : {}), product: project(version, v2, row.variantId), context, document: saved.document }
  }
}
