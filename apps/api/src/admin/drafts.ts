import { ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, StreamableFile } from '@nestjs/common'
import { inspectImageBytes } from '@toprefs-customizer/design-core'
import { and, desc, eq } from 'drizzle-orm'
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { randomUUID } from 'node:crypto'
import type { AdminAction, DraftAsset, DraftDetail } from '@toprefs-customizer/contracts'
import { products, published, versions } from '../catalog/tables'
import { currentPolicy } from '../catalog/policy'
import type { DatabaseService } from '../database/database.service'
import { identifier } from '../designs/identifier'
import { SYNTHETIC_CONTEXT } from '../products/synthetic-products'
import { adminLock, AdminAccessService, record } from './access'
import { failure } from './controller'
import { draftAssets, draftRevisions as revisions } from './draft-tables'
import { digest, DraftConflict, DraftError, fields, parseDraft, purpose, revisionNumber, template } from './draft-input'
import { DraftMedia } from './draft-media'
import { checks, releases } from './publication-tables'

type Audit = { target: string; operation?: string; replay: boolean }

export type Tx = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0]
const summary = { id: revisions.product, revision: revisions.revision, digest: versions.digest, publishedVersion: published.version }
const joins = and(eq(versions.product, revisions.product), eq(versions.id, revisions.version))

@Injectable()
export class DraftService {
  constructor(readonly access: AdminAccessService, private readonly media: DraftMedia) {}

  async transact<Result>(headers: IncomingHttpHeaders, action: AdminAction | null,
    execute: (tx: Tx, actor: number, audit: Audit) => Promise<Result>, reference?: { target: string; operation: string }) {
    const audit: Audit = { target: action === 'policy' ? 'policy' : 'product', replay: false, ...reference }
    const actor = await this.access.account(headers, Boolean(action))
    const db = this.access.database.db
    try {
      return await db.transaction(async tx => {
        await tx.execute(adminLock)
        const current = await this.access.permission(actor, tx)
        if (String(current.version) !== headers['x-admin-version']) throw new ForbiddenException()
        const result = await execute(tx, actor, audit)
        if (action && !audit.replay) await record(tx, actor, action, audit.target, 'succeeded', audit.operation)
        return result
      })
    } catch (error) {
      if (action) {
        const reason = error instanceof HttpException ? 'http_' + error.getStatus() : 'internal_error'
        await record(db, actor, action, audit.target, failure(error), audit.operation,
          action === 'check' || action === 'publish' || action === 'availability' ? reason : undefined)
      }
      throw error
    }
  }

  list(headers: IncomingHttpHeaders) {
    return this.transact(headers, null, async (tx, actor) => {
      const rows = await tx.selectDistinctOn([revisions.product], { ...summary, draft: revisions.draft, templates: versions.templates })
        .from(revisions).innerJoin(versions, joins).leftJoin(published, eq(published.product, revisions.product))
        .where(eq(revisions.actor, actor)).orderBy(revisions.product, desc(revisions.revision))
      const items = rows.map(({ draft, templates, ...item }) => ({ ...item, name: draft.name, policy: templates.product.policy }))
      return { items, template: template(), policy: await currentPolicy(tx, undefined, SYNTHETIC_CONTEXT.policy) }
    })
  }

  async read(tx: Tx, actor: number, id: string, revision?: number): Promise<DraftDetail> {
    const [row] = await tx.select({ ...summary, draft: revisions.draft, templates: versions.templates }).from(revisions)
      .innerJoin(versions, joins).leftJoin(published, eq(published.product, revisions.product))
      .where(and(eq(revisions.actor, actor), eq(revisions.product, identifier(id)),
        revision === undefined ? undefined : eq(revisions.revision, revisionNumber(revision))))
      .orderBy(desc(revisions.revision)).limit(1)
    if (!row) throw new NotFoundException()
    const { templates, ...detail } = row
    const snapshot = { ...detail, policy: templates.product.policy }
    if (!row.publishedVersion) return snapshot
    const [release] = await tx.select({ result: checks.result }).from(releases)
      .innerJoin(checks, eq(checks.id, releases.checkId))
      .where(and(eq(releases.version, row.publishedVersion), eq(checks.product, id), eq(checks.actor, actor)))
    if (!release) throw new ConflictException()
    return { ...snapshot, publishedRevision: release.result.revision }
  }

  detail(headers: IncomingHttpHeaders, id: string, revision?: string) {
    return this.transact(headers, null, (tx, actor) => this.read(tx, actor, id, revision === undefined ? undefined : Number(revision)))
  }

  async bytes(tx: Tx, actor: number, product: string, asset: DraftAsset) {
    const [row] = await tx.select().from(draftAssets).where(and(eq(draftAssets.actor, actor), eq(draftAssets.product, product),
      eq(draftAssets.id, asset.id), eq(draftAssets.purpose, asset.purpose), eq(draftAssets.digest, asset.digest)))
    if (!row) throw new DraftError('assets', '素材引用失效，请检查归属和用途后重传')
    return this.media.read(row.id, row.digest)
  }

  async upload(request: IncomingMessage, id: string, use: unknown) {
    const { headers } = request
    await this.access.require(headers, true)
    const kind = purpose(use)
    const bytes = await this.media.receive(request)
    const asset = { id: randomUUID(), digest: digest(bytes), purpose: kind }
    let stored = false
    try {
      return await this.transact(headers, 'asset', async (tx, actor, audit) => {
        await this.read(tx, actor, id)
        audit.target = id
        await tx.insert(draftAssets).values({ ...asset, actor, product: id })
        await this.media.store(asset.id, bytes)
        stored = true
        return asset
      })
    } catch (error) {
      if (stored) await this.media.remove(asset.id)
      throw error
    }
  }

  resource(headers: IncomingHttpHeaders, id: string, assetId: string, revision: string, use: string) {
    return this.transact(headers, null, async (tx, actor) => {
      const detail = await this.read(tx, actor, id, Number(revision))
      const asset = detail.draft.assets.find(item => item.id === assetId && item.purpose === use)
      if (!asset) throw new NotFoundException()
      const bytes = await this.bytes(tx, actor, id, asset)
      return new StreamableFile(bytes, { type: inspectImageBytes(bytes).mime })
    })
  }

  preview(headers: IncomingHttpHeaders, id: string, body: unknown) {
    return this.transact(headers, 'preview', async (tx, actor, audit) => {
      const input = fields(body, ['revision', 'operationId'])
      const operation = identifier(input.operationId)
      audit.operation = operation
      audit.target = identifier(id)
      const detail = await this.read(tx, actor, id, revisionNumber(input.revision))
      const draft = parseDraft(detail.draft)
      if (digest(JSON.stringify([draft, detail.policy.id])) !== detail.digest) throw new DraftError('draft', '草稿摘要不符，请检查原修订')
      for (const asset of draft.assets) await this.bytes(tx, actor, id, asset)
      const previewId = digest(JSON.stringify([actor, headers['x-admin-version'], id, detail.revision, operation]))
      return { ...detail, previewId, status: 'ready', glyphs: await this.media.sample() }
    })
  }

  save(headers: IncomingHttpHeaders, body: unknown, id?: string) {
    return this.transact(headers, 'draft', async (tx, actor, audit) => {
      const raw = fields(body, ['draft', 'operationId', 'expectedRevision'])
      const operation = identifier(raw.operationId)
      audit.operation = operation
      if (id) audit.target = identifier(id)
      const expected = revisionNumber(raw.expectedRevision, 0)
      const draft = parseDraft(raw.draft)
      const inputDigest = digest(JSON.stringify([id, expected, draft]))
      const [prior] = await tx.select().from(revisions).where(eq(revisions.operation, operation))
      if (prior) {
        if (prior.actor !== actor || prior.inputDigest !== inputDigest) throw new ConflictException()
        audit.replay = true
        return this.read(tx, actor, prior.product, prior.revision)
      }
      const current = id ? await this.read(tx, actor, id) : null
      if ((current?.revision ?? 0) !== expected) throw new DraftConflict(current?.revision ?? 0)
      const product = id ?? randomUUID()
      audit.target = product
      for (const asset of draft.assets) await this.bytes(tx, actor, product, asset)
      await this.media.sample()
      if (!id) await tx.insert(products).values({ id: product, external: product, source: 'practice-draft', listed: false })
      const policy = await currentPolicy(tx, undefined, SYNTHETIC_CONTEXT.policy)
      const hash = digest(JSON.stringify([draft, policy.id]))
      const versionId = randomUUID()
      const item = { id: product, name: draft.name, image: '', variants: draft.specifications.map((label, index) => ({ id: String(index + 1), label })) }
      const context = { policy, product: { ...SYNTHETIC_CONTEXT.product, id: versionId, productId: product,
        name: draft.name, faces: draft.faces, palette: draft.palette } }
      await tx.insert(versions).values({ id: versionId, product, digest: hash, item, templates: { product: context } }).onConflictDoNothing()
      const [version] = await tx.select({ id: versions.id }).from(versions).where(and(eq(versions.product, product), eq(versions.digest, hash)))
      await tx.insert(revisions).values({ actor, product, version: version.id, revision: expected + 1, operation, inputDigest, draft })
      return this.read(tx, actor, product, expected + 1)
    })
  }
}
