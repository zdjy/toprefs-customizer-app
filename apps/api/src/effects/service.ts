import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException, StreamableFile } from '@nestjs/common'
import { and, eq, gt, inArray, lt, sql } from 'drizzle-orm'
import { renderWorker } from './render-worker'
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import type { EffectRequest, ExportJob, ProductionRequest, ProductionJob } from '@toprefs-customizer/contracts'
import { generator, verifyPackage } from './verify-package'
import { PrintChecks, printRisks } from './checks'
import { parseEditingContext, SAMPLE_FONT } from '@toprefs-customizer/design-core'
import { DatabaseService } from '../database/database.service'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { visibleDesign } from '../designs/visibility'
import { activeDesign, assets, designs, references, revisions } from '../designs/tables'
import { identifier, uuid } from '../designs/identifier'
import { contexts, products, versions, variants } from '../catalog/tables'
import { catalogSource } from '../catalog/adapter'
import { jobs } from './table'

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
type Job = typeof jobs.$inferSelect
type Authorize = (tx?: Pick<DatabaseService['db'], 'select' | 'insert' | 'execute'>) => Promise<string>
type Thumbnail = { owner: string; designId: string; revisionId: string; revision: number }

function thumbnailMarker(designId: string, stageName: string) {
  return '.thumbnail-' + designId + '-' + stageName
}

function parse(body: unknown): EffectRequest | ProductionRequest {
  if (!body || typeof body !== 'object' || !('purpose' in body) ||
    !('designId' in body) || !('operationId' in body) || !('revision' in body) || typeof body.revision !== 'number' ||
    !Number.isSafeInteger(body.revision) || body.revision < 1) throw new BadRequestException()
  const common = { designId: identifier(body.designId), operationId: identifier(body.operationId), revision: body.revision }
  if (body.purpose === 'effect' && Object.keys(body).length === 4) return { ...common, purpose: 'effect' }
  if (body.purpose !== 'production' || Object.keys(body).length !== 6 || !('checkId' in body) ||
    !('confirmed' in body) || typeof body.confirmed !== 'boolean') throw new BadRequestException()
  return { ...common, purpose: 'production', checkId: identifier(body.checkId), confirmed: body.confirmed }
}

@Injectable()
export class EffectsService {
  private readonly logger = new Logger(EffectsService.name)
  private timer?: NodeJS.Timeout
  private readonly queue: { job: Job; authorize: () => Promise<string> }[] = []
  private busy = false
  private readonly checks = new PrintChecks()
  private readonly thumbnails = new Map<string, Thumbnail>()
  private renderingThumbnail = false

  thumbnailPending(designId: string, revision: number) {
    return this.thumbnails.get(designId)?.revision === revision
  }

  queueThumbnail(task: Thumbnail) {
    const previous = this.thumbnails.get(task.designId)
    if (previous && previous.revision >= task.revision) return
    // Reinsert at the tail even if the iterator is currently rendering this design.
    this.thumbnails.delete(task.designId)
    this.thumbnails.set(task.designId, task)
    if (!this.renderingThumbnail) void this.drainThumbnails()
  }

  // One local renderer for cards. A new save replaces any queued work for the same design.
  private async drainThumbnails() {
    this.renderingThumbnail = true
    for (const [id, task] of this.thumbnails) {
      try {
        await this.renderThumbnail(task)
      } catch {
        this.logger.warn('thumbnail_generation_failed')
      }
      if (this.thumbnails.get(id) === task) this.thumbnails.delete(id)
    }
    this.renderingThumbnail = false
  }

  private async renderThumbnail(task: Thumbnail) {
    const { designId, revisionId, owner, revision } = task
    const dir = path.join(this.settings.catalogDir!, 'thumbnails', designId)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const stage = await mkdtemp(path.join(dir, 'render-'))
    try {
      await writeFile(path.join(stage, thumbnailMarker(designId, path.basename(stage))), '', { flag: 'wx', mode: 0o600 })
      const inputs = await this.inputs(owner, revisionId)
      await this.render(stage, inputs, { thumbnail: true })
      const [current] = await this.database.db.select({ id: designs.id }).from(designs)
        .where(and(eq(designs.id, designId), eq(designs.owner, owner), await visibleDesign(this.database.db, this.settings, owner, designId), eq(designs.revision, revision)))
      if (!current) return
      // Publish only a complete PNG. A revision-specific key also isolates any late result.
      const name = revisionId + '.png'
      await rename(path.join(stage, 'overview.png'), path.join(dir, name))
      await this.removeOldThumbnails(dir, designId)
    } finally {
      await this.removeThumbnailStage(stage, designId, 'finished')
    }
  }

  // Only the database can establish that a PNG belongs to an older revision of this design.
  private async removeOldThumbnails(dir: string, designId: string) {
    const ids = (await readdir(dir, { withFileTypes: true }))
      .filter(entry => entry.isFile() && entry.name.endsWith('.png'))
      .map(entry => entry.name.slice(0, -4))
      .filter(id => uuid.test(id))
    if (!ids.length) return
    const stale = await this.database.db.select({ id: revisions.id }).from(revisions)
      .innerJoin(designs, and(eq(designs.id, revisions.design), eq(designs.owner, revisions.owner), activeDesign))
      .where(and(eq(designs.id, designId), inArray(revisions.id, ids), lt(revisions.revision, designs.revision)))
    for (const { id } of stale) await rm(path.join(dir, id + '.png'), { force: true })
  }

  private async removeThumbnailStage(stage: string, designId: string, source: 'finished' | 'sweep') {
    try {
      if (!(await lstat(stage)).isDirectory()) return
      const files = await readdir(stage, { withFileTypes: true })
      if (source === 'sweep' && this.thumbnails.has(designId)) return
      const marker = thumbnailMarker(designId, path.basename(stage))
      if (!files.some(file => file.name === marker)) return
      if (!files.every(file => file.isFile() && (
        file.name === marker ||
        /^(product(?:-\d+)?|input\.json|overview\.png|face-\d+\.png)$/.test(file.name) ||
        (file.name.startsWith('asset-') && uuid.test(file.name.slice(6)))
      ))) {
        this.logger.warn('thumbnail_cleanup_unrecognized_file')
        return
      }

      // Keep proof of ownership until every private input has been removed, even across a crash.
      for (const file of files) {
        if (file.name !== marker) await unlink(path.join(stage, file.name))
      }
      await unlink(path.join(stage, marker))
      await rmdir(stage)
    } catch {
      this.logger.warn('thumbnail_cleanup_failed')
    }
  }

  // The single API owns this store. Retry failed removals hourly, including leftovers from a crash.
  private async sweepThumbnails() {
    const root = path.join(this.settings.catalogDir!, 'thumbnails')
    try {
      if (!(await lstat(root)).isDirectory()) return
      for (const design of await readdir(root, { withFileTypes: true })) {
        if (!design.isDirectory() || !uuid.test(design.name)) continue
        const dir = path.join(root, design.name)
        try {
          for (const entry of await readdir(dir, { withFileTypes: true })) {
            // The map includes running work even while a newer revision replaces it.
            if (this.thumbnails.has(design.name)) break
            if (!entry.isDirectory() || !/^render-[a-zA-Z0-9]{6}$/.test(entry.name)) continue
            await this.removeThumbnailStage(path.join(dir, entry.name), design.name, 'sweep')
          }
          if (!this.thumbnails.has(design.name)) await this.removeOldThumbnails(dir, design.name)
        } catch {
          this.logger.warn('thumbnail_cleanup_failed')
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.logger.warn('thumbnail_cleanup_failed')
    }
  }

  private async canRetry(db: Pick<DatabaseService['db'], 'select'>, requester: string, revisionId: string, production: boolean) {
    if (!requester.startsWith('admin:')) return false
    const [failed] = await db.select({ id: jobs.id }).from(jobs).where(and(
      eq(jobs.owner, requester), eq(jobs.revisionId, revisionId), eq(jobs.status, 'failed'),
      production ? sql`${jobs.production} is not null` : sql`${jobs.production} is null`,
      gt(jobs.expires, new Date()),
    )).limit(1)
    return !!failed
  }

  async check(owner: string, designId: string, body: unknown, requester = owner) {
    if (!body || typeof body !== 'object' || !('purpose' in body) || body.purpose !== 'production' ||
      !('revision' in body) || typeof body.revision !== 'number' || !Number.isSafeInteger(body.revision) ||
      Object.keys(body).some(key => !['purpose', 'revision', 'jobId'].includes(key))) throw new BadRequestException()
    const jobId = 'jobId' in body ? identifier(body.jobId) : undefined
    const [saved] = await this.database.db.select({ id: revisions.id, current: designs.revision }).from(revisions)
      .innerJoin(designs, and(eq(designs.id, revisions.design), eq(designs.owner, owner), await visibleDesign(this.database.db, this.settings, owner)))
      .where(and(eq(revisions.owner, owner), eq(revisions.design, designId), eq(revisions.revision, body.revision)))
    if (!saved) throw new NotFoundException()
    if (jobId) {
      const { job } = await this.owned(requester, jobId)
      if (!job.production || job.revisionId !== saved.id || job.status !== 'succeeded') throw new ConflictException()
    } else if (saved.current !== body.revision && !await this.canRetry(this.database.db, requester, saved.id, true)) {
      throw new ConflictException()
    }
    const { context, document, linked, listed } = await this.inputs(owner, saved.id)
    const sizes = new Map<string, { width: number; height: number }>()
    for (const { asset } of linked) {
      const bytes = await readFile(path.join(this.settings.catalogDir!, 'private', asset.id))
      if (hash(bytes) !== asset.digest) throw new ConflictException()
      sizes.set(asset.local, (await sharp(bytes).metadata()).autoOrient)
    }
    return this.checks.issue(requester, saved.id, printRisks(context, document, sizes), listed, jobId)
  }
  constructor(private readonly database: DatabaseService, @Inject(API_SETTINGS) private readonly settings: ApiSettings) {}

  private directory(id: string) {
    if (!this.settings.catalogDir) throw new NotFoundException()
    return path.resolve(this.settings.catalogDir, 'effects', identifier(id))
  }

  async onModuleInit() {
    if (!this.settings.catalogDir) return
    await this.sweepThumbnails()
    const exportsEnabled = process.env.ENABLE_MALL_MOCK === '1'
    if (exportsEnabled) await this.recoverExports()
    this.timer = setInterval(() => {
      void this.sweepThumbnails()
      if (exportsEnabled) void this.sweep().catch(() => this.logger.warn('effect_cleanup'))
    }, 60 * 60 * 1000)
    this.timer.unref()
  }

  private async recoverExports() {
    // One local API owns this isolated store. Never publish leftovers from a stopped worker.
    const interrupted = await this.database.db.update(jobs).set({ status: 'failed', files: [] })
      .where(inArray(jobs.status, ['running','queued'])).returning({ id: jobs.id })
    for (const row of interrupted) await this.remove(row.id)
    await this.sweep()
  }
  onModuleDestroy() { clearInterval(this.timer) }
  private remove(id: string) { return rm(this.directory(id), { recursive: true, force: true }) }
  private async sweep() {
    const expired = await this.database.db.select({ id: jobs.id }).from(jobs).where(lt(jobs.expires, new Date()))
    for (const row of expired) {
      await this.remove(row.id)
      await this.database.db.delete(jobs).where(eq(jobs.id, row.id))
    }
  }

  // jobs.owner 限定取件人和幂等范围，客户归属始终来自保存修订。
  async create(owner: string, body: unknown, authorize: Authorize, requester = owner) {
    const input = parse(body)
    const requestDigest = input.purpose === 'production' ? hash(Buffer.from(JSON.stringify(input))) : undefined
    const result = await this.database.db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${requester}))`)
      const activeDesign = await visibleDesign(tx, this.settings, owner, input.designId)
      const [prior] = await tx.select({ job: jobs, design: revisions.design, revision: revisions.revision }).from(jobs)
        .innerJoin(revisions, eq(revisions.id, jobs.revisionId)).innerJoin(designs, and(eq(designs.id, revisions.design), activeDesign))
        .where(and(eq(jobs.owner, requester), eq(jobs.operation, input.operationId)))
      if (prior) {
        if (prior.design !== input.designId || prior.revision !== input.revision ||
          prior.job.production?.requestDigest !== requestDigest) throw new ConflictException()
        return { job: prior.job, fresh: false }
      }
      const [saved] = await tx.select({ revisionId: revisions.id, current: designs.revision, listed: products.listed }).from(designs)
        .innerJoin(contexts, eq(designs.context, contexts.id))
        .innerJoin(versions, eq(versions.id, contexts.version))
        .innerJoin(products, eq(products.id, versions.product))
        .innerJoin(revisions, and(eq(revisions.design, designs.id), eq(revisions.revision, input.revision), eq(revisions.owner, owner)))
        .where(and(eq(designs.owner, owner), eq(designs.id, input.designId), activeDesign)).for('share')
      if (!saved) {
        const [known] = await tx.select({ id: designs.id }).from(designs).where(and(activeDesign, eq(designs.owner, owner), eq(designs.id, input.designId)))
        if (!known) throw new NotFoundException()
        throw new ConflictException()
      }
      if (saved.current !== input.revision && !await this.canRetry(tx, requester, saved.revisionId, input.purpose === 'production')) {
        throw new ConflictException()
      }
      // One active render per practice account bounds the local worker queue.
      const [active] = await tx.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.owner, requester), inArray(jobs.status, ['running','queued'])))
      if (active) throw new ConflictException()
      if (await authorize(tx) !== requester) throw new ConflictException()
      const check = input.purpose === 'production'
        ? this.checks.require(input.checkId, requester, saved.revisionId, input.confirmed, saved.listed) : undefined
      const [job] = await tx.insert(jobs).values({ owner: requester, operation: input.operationId, revisionId: saved.revisionId,
        production: requestDigest ? { requestDigest, revision: input.revision } : null,
        generator, font: SAMPLE_FONT.sha256, status: 'queued', files: [] }).returning()
      return { job, fresh: true, check }
    })
    if (result.fresh) {
      if (result.check) result.check.jobId = result.job.id
      this.queue.push({ job: result.job, authorize })
      void this.drain()
    }
    return this.status(requester, result.job.id)
  }

  private async owned(owner: string, id: string) {
    const [row] = await this.database.db.select({ designId: designs.id, job: jobs, customer: revisions.owner, revision: revisions.revision, listed: products.listed }).from(jobs)
      .innerJoin(revisions, eq(revisions.id, jobs.revisionId))
      .innerJoin(designs, and(eq(designs.id, revisions.design), eq(designs.owner, revisions.owner), activeDesign))
      .innerJoin(contexts, eq(designs.context, contexts.id))
      .innerJoin(versions, eq(versions.id, contexts.version))
      .innerJoin(products, eq(products.id, versions.product))
      .where(and(eq(jobs.id, id), eq(jobs.owner, owner), gt(jobs.expires, new Date()),
          owner.startsWith('admin:') ? catalogSource(this.settings.practiceAdmin) : eq(revisions.owner, owner)))
    if (!row) throw new NotFoundException()
    const [available] = await this.database.db.select({ id: designs.id }).from(designs)
      .where(and(eq(designs.id, row.designId), await visibleDesign(this.database.db, this.settings, row.customer, row.designId)))
    if (!available) throw new NotFoundException()
    return row
  }

  async status(owner: string, id: string): Promise<ExportJob | ProductionJob> {
    const { job, revision } = await this.owned(owner, id)
    if (job.production) {
      const result: ProductionJob = { jobId: id, revision, status: job.status, files: [] }
      if (job.status === 'succeeded') result.files.push({ key: 'production', name: '练习，禁止投产-v' + revision + '.zip' })
      return result
    }
    const files = job.status === 'succeeded' ? job.files.map(({ key, name, width, height }) => ({ key, name, width, height })) : []
    return { jobId: job.id, revision, status: job.status, files }
  }

  async download(owner: string, id: string, body: unknown, authorize: () => Promise<string>) {
    if (!body || typeof body !== 'object' || !('key' in body) || typeof body.key !== 'string') throw new BadRequestException()
    const { job, listed } = await this.owned(owner, id)
    if (job.status !== 'succeeded') throw new ConflictException()
    if (job.production) {
      if (body.key !== 'production' || Object.keys(body).length !== 3 || !('checkId' in body) ||
        !('confirmed' in body) || typeof body.confirmed !== 'boolean') throw new BadRequestException()
      const checkId = identifier(body.checkId)
      this.checks.require(checkId, owner, job.revisionId, body.confirmed, listed, id)
      let archive: Buffer
      try {
        archive = await readFile(path.join(this.directory(id), 'production.zip'))
        if (hash(archive) !== job.production.digest) throw Error('integrity')
      } catch {
        await this.fail(id)
        throw new ServiceUnavailableException()
      }
      if (await authorize() !== owner) throw new ConflictException()
      const current = await this.owned(owner, id)
      if (current.job.status !== 'succeeded') throw new ConflictException()
      this.checks.consume(checkId, owner, job.revisionId, body.confirmed, current.listed, id)
      return new StreamableFile(archive, { type: 'application/zip', disposition: 'attachment; filename="practice-only.zip"' })
    }
    const confirmed = 'confirmed' in body ? body.confirmed : undefined
    if (Object.keys(body).some(key => key !== 'key' && key !== 'confirmed') ||
        (confirmed !== undefined && typeof confirmed !== 'boolean')) throw new BadRequestException()
    if (!listed && confirmed !== true) throw new BadRequestException()
    const selected = job.files.find(file => file.key === body.key)
    if (!selected) throw new NotFoundException()
    let output: Buffer | undefined
    try {
      for (const file of job.files) {
        const bytes = await readFile(path.join(this.directory(id), file.key + '.png'))
        if (hash(bytes) !== file.digest) throw Error('integrity')
        if (file === selected) output = bytes
      }
    } catch {
      await this.fail(id)
      throw new ServiceUnavailableException()
    }
    if (!output) throw new ConflictException()
    if (await authorize() !== owner) throw new ConflictException()
    const current = await this.owned(owner, id)
    if (current.job.status !== 'succeeded') throw new ConflictException()
    if (!current.listed && confirmed !== true) throw new BadRequestException()
    return new StreamableFile(output, { type: 'image/png', disposition: `attachment; filename="${selected.key}.png"` })
  }

  private async fail(id: string) {
    await this.database.db.update(jobs).set({ status: 'failed', files: [] }).where(eq(jobs.id, id))
    await this.remove(id)
  }
  private async drain() {
    if (this.busy) return
    this.busy = true
    try {
      while (this.queue.length) {
        const next = this.queue.shift()!
        try {
          await next.authorize()
          await this.owned(next.job.owner, next.job.id)
          await this.generate(next.job, next.authorize)
        } catch {
          this.logger.warn('effect_generation_failed')
          await this.fail(next.job.id).catch(() => this.logger.warn('effect_cleanup_failed'))
        }
      }
    } finally { this.busy = false }
  }

  private async inputs(owner: string, revisionId: string) {
    const db = this.database.db
    const [row] = await db.select({ document: revisions.document, version: versions, variant: variants.external, policy: contexts.policy, listed: products.listed }).from(revisions)
      .innerJoin(designs, and(eq(revisions.design, designs.id), eq(designs.owner, owner), await visibleDesign(this.database.db, this.settings, owner)))
      .innerJoin(contexts, eq(designs.context, contexts.id)).innerJoin(versions, eq(versions.id, contexts.version))
      .innerJoin(products, and(eq(versions.product, products.id), catalogSource(this.settings.practiceAdmin)))
      .leftJoin(variants, and(eq(variants.id, contexts.variant), eq(variants.product, products.id)))
      .where(and(eq(revisions.id, revisionId), eq(revisions.owner, owner)))
    if (!row || row.document.productVersionId !== row.version.id) throw new ConflictException()
    const { item, templates } = row.version
    const context = templates[row.variant ?? 'product']
    const choice = item.variants.find(v => v.id === row.variant)
    if (!context || (row.variant === null ? item.variants.length > 0 : !choice)) throw Error('template')
    if (row.policy) context.policy = row.policy
    context.product = { ...context.product, id: row.version.id, productId: item.id, name: item.name }
    const photo = choice?.image ?? item.image
    if (!/^[a-f0-9]{64}\.(png|webp)$/.test(photo)) throw Error('photo')
    const linked = await db.select({ asset: assets }).from(references).innerJoin(assets, eq(references.asset, assets.id))
      .where(and(eq(references.revision, revisionId), eq(assets.owner, owner)))
    try {
      return { context: parseEditingContext(context), document: row.document, photo, faceImages: item.faceImages, version: row.version.id, linked, listed: row.listed }
    } catch {
      throw new BadRequestException()
    }
  }

  private async generate(job: Job, authorize: () => Promise<string>) {
    const db = this.database.db
    if (job.generator !== generator || job.font !== SAMPLE_FONT.sha256) throw Error('binding')
    const { customer } = await this.owned(job.owner, job.id)
    const inputs = await this.inputs(customer, job.revisionId)
    const { context, document, linked } = inputs
    await db.update(jobs).set({ status: 'running' }).where(eq(jobs.id, job.id))
    const dir = this.directory(job.id)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const production = job.production && { revision: job.production.revision, generator }
    await this.render(dir, inputs, { production, authorize })
    const files: Job['files'] = []
    const names = [...context.product.faces.map(face => face.name), '多面总览']
    for (const [index, name] of names.entries()) {
      const overview = index === names.length - 1
      const key = overview ? 'overview' : `face-${index}`
      const bytes = await readFile(path.join(dir, key + '.png'))
      const image = sharp(bytes, { failOn: 'warning' })
      const { width, height, format, hasProfile } = await image.metadata()
      if (!width || !height || !hasProfile || format !== 'png' || Math.max(width, height) !== (overview ? 4096 : 2048)) throw Error('output')
      await image.resize(1, 1).raw().toBuffer()
      files.push({ key, name, width, height, digest: hash(bytes) })
    }
    if (job.production) {
      const archive = await readFile(path.join(dir, 'production.zip'))
      await verifyPackage(archive, context, document, job.production.revision, files, linked.map(row => row.asset))
      job.production.digest = hash(archive)
      for (const file of files) await rm(path.join(dir, file.key + '.png'))
    }
    await this.owned(job.owner, job.id)
    await authorize()
    await db.update(jobs).set({ status: 'succeeded', files: job.production ? [] : files, production: job.production })
      .where(and(eq(jobs.id, job.id), eq(jobs.status, 'running')))
  }

  private async render(dir: string, inputs: Awaited<ReturnType<EffectsService['inputs']>>,
    options: { thumbnail: true } | { production: { revision: number; generator: string } | null; authorize: () => Promise<string> }) {
    const { context, document, photo, faceImages, version, linked } = inputs
    const stage = async (source: string, digest: string, key: string) => {
      const bytes = await readFile(source)
      if (hash(bytes) !== digest) throw Error('source')
      await writeFile(path.join(dir, key), bytes, { flag: 'wx', mode: 0o600 })
    }
    const root = this.settings.catalogDir!
    const photos = faceImages ?? [photo]
    if (faceImages && photos.length !== context.product.faces.length) throw Error('face_images')
    const directory = faceImages ? path.join(root, 'publication-checks', version) : path.join(root, 'products')
    const keys = photos.map((_, index) => index ? 'product-' + index : 'product')
    for (const [index, name] of photos.entries()) {
      if (!/^[a-f0-9]{64}\.(png|webp)$/.test(name)) throw Error('photo')
      await stage(path.join(directory, name), name.split('.')[0], keys[index])
    }
    for (const { asset } of linked) await stage(path.join(root, 'private', asset.id), asset.digest, 'asset-' + asset.local)
    const mode = 'thumbnail' in options ? { thumbnail: true } : { production: options.production }
    await writeFile(path.join(dir, 'input.json'), JSON.stringify({ context, document, facePhotos: Boolean(faceImages), ...mode }), { mode: 0o600 })
    if ('authorize' in options) await options.authorize()
    await renderWorker(dir)
    for (const key of ['input.json', ...keys, ...linked.map(({ asset }) => 'asset-' + asset.local)]) await rm(path.join(dir, key))
  }
}
