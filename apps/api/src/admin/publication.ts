import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, StreamableFile } from '@nestjs/common'
import { and, eq, sql } from 'drizzle-orm'
import type { IncomingHttpHeaders } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { DraftDetail, MallItem, PublicationCheck, PublicationReceipt, PublicationRequest } from '@toprefs-customizer/contracts'
import { products, published, variants, versions } from '../catalog/tables'
import { PRACTICE_SOURCE } from '../catalog/adapter'
import { identifier, uuid } from '../designs/identifier'
import { ListingEvents } from '../catalog/listing'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { DraftService, type Tx } from './drafts'
import { digest, DraftError, fields, parseDraft, revisionNumber } from './draft-input'
import { DraftMedia } from './draft-media'
import { checks, releases } from './publication-tables'
import { audit } from './tables'
import { candidate, removeSample, renderSample, sampleGenerator } from './sample'

type Check = typeof checks.$inferSelect
function result(check: Check, value = check.result): PublicationCheck {
  const base = value.status === 'expired' ? 'expired' : 'passed'
  const sample = value.status === 'ready' ? 'passed' : value.status
  return { ...value, checkId: check.id, items: [
    { label: '基础配置', status: base },
    { label: '规格与模板', status: base },
    { label: '素材与字体', status: base },
    { label: '各面图文与制版清单', status: sample },
  ] }
}

async function reserveNumbers(tx: Tx, draft: DraftDetail) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('tmart-local-import'))`)
  const [product] = await tx.select().from(products).where(and(eq(products.id, draft.id), eq(products.source, PRACTICE_SOURCE))).for('update')
  if (!product) throw new NotFoundException()
  if (product.external === product.id) {
    for (;;) {
      const { rows } = await tx.execute(sql`select nextval('practice_product_numbers')::text as number`)
      const number = String(rows[0].number)
      const [taken] = await tx.select({ id: products.id }).from(products).where(eq(products.external, number)).limit(1)
      if (taken) continue
      await tx.update(products).set({ external: number }).where(eq(products.id, draft.id))
      product.external = number
      break
    }
  }
  const saved = await tx.select().from(variants).where(eq(variants.product, draft.id))
  const choices: { id: string; label: string }[] = []
  let next = saved.reduce((max, row) => Math.max(max, Number(row.external) || 0), 0)
  for (const label of draft.draft.specifications) {
    const previous = saved.find(row => row.practiceLabel === label)
    const id = previous?.external ?? String(++next)
    if (!previous) await tx.insert(variants).values({ product: draft.id, external: id, practiceLabel: label })
    choices.push({ id, label })
  }
  return { availabilityRevision: product.availabilityRevision, productId: product.external, listed: product.listed, variants: choices }
}

export function auditReference(id: string, body: unknown) {
  if (!uuid.test(id) || !body || typeof body !== 'object' || !('operationId' in body)) return
  if (typeof body.operationId === 'string' && uuid.test(body.operationId)) return { target: id, operation: body.operationId }
}

function parseRequest(body: unknown): PublicationRequest {
  const input = fields(body, ['operationId', 'checkId', 'revision', 'digest', 'expectedVersion', 'confirmed', 'listOnFirstPublish'])
  if (typeof input.digest !== 'string' || input.confirmed !== true || input.listOnFirstPublish !== (input.expectedVersion === null)) {
    throw new BadRequestException()
  }
  return { operationId: identifier(input.operationId), checkId: identifier(input.checkId), revision: revisionNumber(input.revision),
    digest: input.digest, expectedVersion: input.expectedVersion === null ? null : identifier(input.expectedVersion),
    confirmed: true, listOnFirstPublish: input.listOnFirstPublish }
}

@Injectable()
export class PublicationService {
  constructor(private readonly drafts: DraftService, private readonly media: DraftMedia,
    private readonly listing: ListingEvents, @Inject(API_SETTINGS) private readonly settings: ApiSettings) {}

  private directory(id: string) {
    return path.join(this.settings.catalogDir!, 'publication-checks', identifier(id))
  }

  async onModuleInit() {
    if (!this.settings.practiceAdmin) return
    // The local API owns its private worker directory. Only interrupted checks can be discarded.
    const db = this.drafts.access.database.db
    const interrupted = await db.select().from(checks).where(sql`${checks.result}->>'status' = 'checking'`)
    for (const row of interrupted) await this.fail(row, '生成中断，请重新检查')
  }

  private async fail(row: Check, reason: string) {
    const failed = { ...row.result, status: 'failed' as const, files: [], reason }
    const changed = await this.drafts.access.database.db.transaction(async tx => {
      const [updated] = await tx.update(checks).set({ result: failed })
        .where(and(eq(checks.id, row.id), sql`${checks.result}->>'status' = 'checking'`,
          sql`not exists (select 1 from ${releases} where ${releases.checkId} = ${row.id})`)).returning()
      if (!updated) return false
      await tx.update(audit).set({ outcome: 'failed', reason: 'sample_failed' })
        .where(and(eq(audit.correlation, row.operation), eq(audit.actor, row.actor), eq(audit.action, 'check'),
          eq(audit.outcome, 'succeeded')))
      return true
    })
    if (changed) {
      try { await removeSample(this.directory(row.id), row.id) } catch {
        Logger.warn('publication_cleanup_skipped', PublicationService.name)
      }
    }
    return result(row, failed)
  }

  private async validated(tx: Tx, actor: number, id: string) {
    const detail = await this.drafts.read(tx, actor, id)
    const draft = parseDraft(detail.draft)
    if (!/^.{1,100}$/u.test(draft.name)) throw new DraftError('name', '商品名称须为单行文字')
    for (const [index, label] of draft.specifications.entries()) {
      if (!/^.{1,100}$/u.test(label)) throw new DraftError('specifications.' + index, '规格 ' + (index + 1) + ' 须为单行文字')
    }
    if (digest(JSON.stringify([draft, detail.policy.id])) !== detail.digest) throw new DraftError('draft', '草稿摘要不符，请重新保存')
    for (const [index, asset] of draft.assets.entries()) {
      try { await this.drafts.bytes(tx, actor, id, asset) } catch (error) {
        if (!(error instanceof DraftError)) throw error
        throw new DraftError('assets.' + index, '素材 ' + (index + 1) + ' · ' + error.safeMessage)
      }
    }
    await this.media.sample()
    return { ...detail, draft }
  }

  async check(headers: IncomingHttpHeaders, id: string, body: unknown) {
    const created = await this.drafts.transact(headers, 'check', async (tx, actor, audit) => {
      const input = fields(body, ['revision', 'digest', 'operationId'])
      const operation = identifier(input.operationId)
      audit.target = identifier(id)
      audit.operation = operation
      const detail = await this.validated(tx, actor, id)
      if (detail.revision !== revisionNumber(input.revision) || detail.digest !== input.digest) throw new ConflictException()
      const authorization = Number(headers['x-admin-version'])
      const [prior] = await tx.select().from(checks).where(eq(checks.operation, operation))
      if (prior) {
        if (prior.product !== id || prior.actor !== actor || prior.authorization !== authorization ||
          prior.result.revision !== detail.revision || prior.result.digest !== detail.digest) throw new ConflictException()
        audit.replay = true
        return { row: prior }
      }
      const { availabilityRevision, ...numbers } = await reserveNumbers(tx, detail)
      const [row] = await tx.insert(checks).values({ product: id, actor, authorization, operation, availabilityRevision, generator: sampleGenerator,
        photos: [], result: { ...numbers, revision: detail.revision, digest: detail.digest, expectedVersion: detail.publishedVersion,
          checkedAt: new Date().toISOString(), status: 'checking', files: [], risks: [] } }).returning()
      return { row, detail }
    }, auditReference(id, body))
    const { row, detail } = created
    if (!detail) return this.status(headers, id, row.id)
    try {
      const { photos, files, risks } = await renderSample(this.directory(row.id), detail, result(row), this.media)
      return await this.drafts.transact(headers, null, async tx => {
        await this.current(tx, row)
        const ready = { ...row.result, files, risks, status: 'ready' as const }
        const [updated] = await tx.update(checks).set({ result: ready, photos })
          .where(and(eq(checks.id, row.id), sql`${checks.result}->>'status' = 'checking'`)).returning()
        if (!updated) throw new ConflictException()
        return result(row, ready)
      })
    } catch (error) {
      const reason = error instanceof DraftError ? error.field + ' · ' + error.safeMessage : '样例生成失败，请检查素材与字体后重试'
      if (!(error instanceof DraftError)) Logger.warn('publication_sample_failed', PublicationService.name)
      const failed = await this.fail(row, reason)
      await this.drafts.access.require(headers)
      return failed
    }
  }

  private async owned(tx: Tx, actor: number, headers: IncomingHttpHeaders, id: string, checkId: string) {
    const [row] = await tx.select().from(checks).where(and(eq(checks.id, identifier(checkId)), eq(checks.actor, actor),
      eq(checks.product, identifier(id)), eq(checks.authorization, Number(headers['x-admin-version']))))
    if (!row) throw new NotFoundException()
    return row
  }

  private async current(tx: Tx, row: Check) {
    const [state] = await tx.select({ revision: products.availabilityRevision }).from(products).where(eq(products.id, row.product))
    if (row.availabilityRevision !== state?.revision) throw new DraftError('product', '商品状态已变化，请重新检查')
    const detail = await this.validated(tx, row.actor, row.product)
    this.matchRevision(row, detail)
    return detail
  }

  private matchRevision(row: Check, detail: DraftDetail) {
    if (row.result.revision !== detail.revision || row.result.digest !== detail.digest ||
      row.result.expectedVersion !== detail.publishedVersion || row.generator !== sampleGenerator) {
      throw new DraftError('draft', '草稿、发布版本或生成依赖已变更，请重新检查')
    }
  }

  private async read(row: Check, name: string, expected: string) {
    const bytes = await readFile(path.join(this.directory(row.id), name)).catch(() => { throw new DraftError('assets', '样例文件缺失，请重新检查') })
    if (digest(bytes) !== expected) throw new DraftError('assets', '样例文件损坏，请重新检查')
    return bytes
  }

  private async verify(row: Check, detail: DraftDetail) {
    const keys = [...detail.draft.faces.map((_, index) => 'face-' + index), 'overview', 'production']
    if (row.result.status !== 'ready' || row.photos.length !== detail.draft.faces.length || row.result.files.length !== keys.length) {
      throw new DraftError('draft', '样例尚未全部就绪，请重新检查')
    }
    for (const key of keys) {
      const file = row.result.files.find(item => item.key === key)
      if (!file) throw new DraftError('draft', '样例清单缺项，请重新检查')
      await this.read(row, key + (key === 'production' ? '.zip' : '.png'), file.digest)
    }
    for (const photo of new Set(row.photos)) {
      if (!/^[a-f0-9]{64}[.]png$/.test(photo)) throw new DraftError('assets', '底图清单无效，请重新检查')
      await this.read(row, photo, photo.slice(0, 64))
    }
  }

  status(headers: IncomingHttpHeaders, id: string, checkId: string) {
    return this.drafts.transact(headers, null, async (tx, actor) => {
      const row = await this.owned(tx, actor, headers, id, checkId)
      try {
        const detail = await this.current(tx, row)
        if (row.result.status === 'ready') await this.verify(row, detail)
        return result(row)
      } catch (error) {
        if (!(error instanceof DraftError)) throw error
        return result(row, { ...row.result, status: 'expired', reason: error.safeMessage, files: [] })
      }
    })
  }

  file(headers: IncomingHttpHeaders, id: string, checkId: string, key: string, body: unknown) {
    const { confirmed } = fields(body, ['confirmed'])
    return this.drafts.transact(headers, 'download', async (tx, actor, audit) => {
      const row = await this.owned(tx, actor, headers, id, checkId)
      audit.target = row.id
      const file = row.result.files.find(item => item.key === key)
      if (!file || row.result.status !== 'ready') throw new NotFoundException()
      const detail = await this.current(tx, row)
      const zip = key === 'production'
      if (typeof confirmed !== 'boolean' || (zip && row.result.risks.length && !confirmed)) throw new BadRequestException()
      if (zip) await this.verify(row, detail)
      const bytes = await this.read(row, key + (zip ? '.zip' : '.png'), file.digest)
      return new StreamableFile(bytes, { type: zip ? 'application/zip' : 'image/png' })
    })
  }

  async publish(headers: IncomingHttpHeaders, id: string, body: unknown): Promise<PublicationReceipt> {
    const receipt = await this.drafts.transact<PublicationReceipt>(headers, 'publish', async (tx, actor, audit) => {
      const input = parseRequest(body)
      const operation = input.operationId
      audit.target = identifier(id)
      audit.operation = operation
      const requestDigest = digest(JSON.stringify([id, input]))
      const [prior] = await tx.select().from(releases).where(eq(releases.operation, operation))
      if (prior) {
        if (prior.actor !== actor || prior.requestDigest !== requestDigest) throw new ConflictException()
        audit.replay = true
        return { operationId: operation, status: 'succeeded', version: prior.version, listed: prior.listed, revision: input.revision }
      }
      const row = await this.owned(tx, actor, headers, id, input.checkId)
      const check = result(row)
      const [product] = await tx.select().from(products).where(and(eq(products.id, id), eq(products.source, PRACTICE_SOURCE))).for('update')
      if (!product || product.external !== check.productId || product.listed !== check.listed || product.availabilityRevision !== row.availabilityRevision || check.status !== 'ready' ||
        check.revision !== input.revision || check.digest !== input.digest || check.expectedVersion !== input.expectedVersion) throw new ConflictException()
      const detail = await this.validated(tx, actor, id)
      if (detail.publishedVersion !== input.expectedVersion) throw new ConflictException()
      this.matchRevision(row, detail)
      await this.verify(row, detail)
      const context = candidate(detail, check)
      const item: MallItem = { id: check.productId, name: detail.draft.name, image: row.photos[0], faceImages: row.photos,
        salePrice: null, stock: null, summary: detail.draft.style,
        variants: check.variants.map(choice => ({ ...choice, price: null, soldOut: false, stock: null })) }
      const templates = Object.fromEntries(check.variants.map(choice => [choice.id, context]))
      // A checked candidate has its own digest and immutable ID, distinct from the shared draft snapshot.
      const version = row.id
      const versionDigest = digest(JSON.stringify([check.digest, row.generator, item, version]))
      await tx.insert(versions).values({ id: version, product: id, digest: versionDigest, item, templates })
      const listed = input.listOnFirstPublish || product.listed
      await tx.insert(published).values({ product: id, version }).onConflictDoUpdate({ target: published.product, set: { version } })
      await tx.update(products).set({ listed, availabilityRevision: product.availabilityRevision + 1 }).where(eq(products.id, id))
      await tx.insert(releases).values({ operation, actor, requestDigest, checkId: row.id, version, listed })
      return { operationId: operation, status: 'succeeded', version, listed, revision: detail.revision }
    }, auditReference(id, body))
    this.listing.notify(id)
    return receipt
  }
}

