import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException, StreamableFile } from '@nestjs/common'
import { and, eq, gt, inArray, lt, sql } from 'drizzle-orm'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import type { EffectRequest, ExportJob } from '@toprefs-customizer/contracts'
import { SAMPLE_FONT } from '@toprefs-customizer/design-core'
import { DatabaseService } from '../database/database.service'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { assets, designs, references, revisions } from '../designs/tables'
import { identifier } from '../designs/service'
import { contexts, products, versions, variants } from '../catalog/tables'
import { LOCAL_SOURCE } from '../catalog/adapter'
import { jobs } from './table'

const execute = promisify(execFile)
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const generator = 'plane-1'
type Job = typeof jobs.$inferSelect

function parse(body: unknown): EffectRequest {
  if (!body || typeof body !== 'object' || Object.keys(body).length !== 4 || !('purpose' in body) || body.purpose !== 'effect' ||
    !('designId' in body) || !('operationId' in body) || !('revision' in body) || typeof body.revision !== 'number' ||
    !Number.isSafeInteger(body.revision) || body.revision < 1) throw new BadRequestException()
  return { purpose: 'effect', designId: identifier(body.designId), operationId: identifier(body.operationId), revision: body.revision }
}

@Injectable()
export class EffectsService {
  private readonly logger = new Logger(EffectsService.name)
  private timer?: NodeJS.Timeout
  private readonly queue: { job: Job; authorize: () => Promise<string> }[] = []
  private busy = false
  constructor(private readonly database: DatabaseService, @Inject(API_SETTINGS) private readonly settings: ApiSettings) {}

  private directory(id: string) {
    if (!this.settings.catalogDir) throw new NotFoundException()
    return path.resolve(this.settings.catalogDir, 'effects', identifier(id))
  }

  async onModuleInit() {
    if (!this.settings.catalogDir || process.env.ENABLE_MALL_MOCK !== '1') return
    // One local API owns this isolated store. Never publish leftovers from a stopped worker.
    const interrupted = await this.database.db.update(jobs).set({ status: 'failed', files: [] })
      .where(inArray(jobs.status, ['running','queued'])).returning({ id: jobs.id })
    for (const row of interrupted) await this.remove(row.id)
    await this.sweep()
    this.timer = setInterval(() => void this.sweep().catch(() => this.logger.warn('effect_cleanup')), 60 * 60 * 1000)
    this.timer.unref()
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

  async create(owner: string, body: unknown, authorize: () => Promise<string>) {
    const input = parse(body)
    const result = await this.database.db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner}))`)
      const [prior] = await tx.select({ job: jobs, design: revisions.design, revision: revisions.revision }).from(jobs)
        .innerJoin(revisions, eq(revisions.id, jobs.revisionId)).where(and(eq(jobs.owner, owner), eq(jobs.operation, input.operationId)))
      if (prior) {
        if (prior.design !== input.designId || prior.revision !== input.revision) throw new ConflictException()
        return { job: prior.job, fresh: false }
      }
      const [saved] = await tx.select({ revisionId: revisions.id, revision: designs.revision }).from(designs)
        .innerJoin(revisions, and(eq(revisions.design, designs.id), eq(revisions.revision, designs.revision), eq(revisions.owner, owner)))
        .where(and(eq(designs.owner, owner), eq(designs.id, input.designId))).for('share')
      if (!saved) throw new NotFoundException()
      if (saved.revision !== input.revision) throw new ConflictException()
      // One active render per practice account bounds the local worker queue.
      const [active] = await tx.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.owner, owner), inArray(jobs.status, ['running','queued'])))
      if (active) throw new ConflictException()
      await authorize()
      const [job] = await tx.insert(jobs).values({ owner, operation: input.operationId, revisionId: saved.revisionId,
        generator, font: SAMPLE_FONT.sha256, status: 'queued', files: [] }).returning()
      return { job, fresh: true }
    })
    if (result.fresh) {
      this.queue.push({ job: result.job, authorize })
      void this.drain()
    }
    return this.status(owner, result.job.id)
  }

  private async owned(owner: string, id: string) {
    const [row] = await this.database.db.select({ job: jobs, revision: revisions.revision }).from(jobs)
      .innerJoin(revisions, and(eq(revisions.id, jobs.revisionId), eq(revisions.owner, owner)))
      .innerJoin(designs, and(eq(designs.id, revisions.design), eq(designs.owner, owner)))
      .where(and(eq(jobs.id, id), eq(jobs.owner, owner), gt(jobs.expires, new Date())))
    if (!row) throw new NotFoundException()
    return row
  }

  async status(owner: string, id: string): Promise<ExportJob> {
    const { job, revision } = await this.owned(owner, id)
    const files = job.status === 'succeeded' ? job.files.map(({ key, name, width, height }) => ({ key, name, width, height })) : []
    return { jobId: job.id, revision, status: job.status, files }
  }

  async download(owner: string, id: string, body: unknown, authorize: () => Promise<string>) {
    if (!body || typeof body !== 'object' || Object.keys(body).length !== 1 || !('key' in body) || typeof body.key !== 'string') throw new BadRequestException()
    const { job } = await this.owned(owner, id)
    if (job.status !== 'succeeded') throw new ConflictException()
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
    if (!output || (await this.owned(owner, id)).job.status !== 'succeeded') throw new ConflictException()
    await authorize()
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

  private async generate(job: Job, authorize: () => Promise<string>) {
    const db = this.database.db
    const [row] = await db.select({ document: revisions.document, version: versions, variant: variants.external, policy: contexts.policy }).from(revisions)
      .innerJoin(designs, and(eq(revisions.design, designs.id), eq(designs.owner, job.owner)))
      .innerJoin(contexts, eq(designs.context, contexts.id)).innerJoin(versions, eq(versions.id, contexts.version))
      .innerJoin(products, and(eq(versions.product, products.id), eq(products.source, LOCAL_SOURCE)))
      .leftJoin(variants, and(eq(variants.id, contexts.variant), eq(variants.product, products.id)))
      .where(and(eq(revisions.id, job.revisionId), eq(revisions.owner, job.owner)))
    if (!row || row.document.productVersionId !== row.version.id || job.generator !== generator || job.font !== SAMPLE_FONT.sha256) throw Error('binding')
    const { item, templates } = row.version
    const context = templates[row.variant ?? 'product']
    const choice = item.variants.find(v => v.id === row.variant)
    if (!context || (row.variant === null ? item.variants.length > 0 : !choice)) throw Error('template')
    if (row.policy) context.policy = row.policy
    context.product = { ...context.product, id: row.version.id, productId: item.id, name: item.name }
    const photo = choice?.image ?? item.image
    if (!/^[a-f0-9]{64}\.(png|webp)$/.test(photo)) throw Error('photo')
    await db.update(jobs).set({ status: 'running' }).where(eq(jobs.id, job.id))
    const dir = this.directory(job.id)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const stage = async (source: string, digest: string, key: string) => {
      const bytes = await readFile(source)
      if (hash(bytes) !== digest) throw Error('source')
      await writeFile(path.join(dir, key), bytes, { flag: 'wx', mode: 0o600 })
    }
    const root = this.settings.catalogDir!
    await stage(path.join(root, 'products', photo), photo.split('.')[0], 'product')
    const linked = await db.select({ asset: assets }).from(references).innerJoin(assets, eq(references.asset, assets.id))
      .where(and(eq(references.revision, job.revisionId), eq(assets.owner, job.owner)))
    for (const { asset } of linked) await stage(path.join(root, 'private', asset.id), asset.digest, 'asset-' + asset.local)
    await writeFile(path.join(dir, 'input.json'), JSON.stringify({ context, document: row.document }), { mode: 0o600 })
    await authorize()
    // Same local resource budget as the text-output worker.
    await execute(process.execPath, ['--max-old-space-size=256', path.resolve('apps/worker/dist/effect.js'), dir], { timeout: 30000, maxBuffer: 4096 })
    for (const key of ['input.json','product', ...linked.map(({ asset }) => 'asset-' + asset.local)]) await rm(path.join(dir, key))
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
    await this.owned(job.owner, job.id)
    await authorize()
    await db.update(jobs).set({ status: 'succeeded', files }).where(and(eq(jobs.id, job.id), eq(jobs.status, 'running')))
  }
}
