import { BadRequestException, Body, Controller, Get, Headers, HttpCode, NotFoundException, Param, Post, Query, Res } from '@nestjs/common'
import type { IncomingHttpHeaders, ServerResponse } from 'node:http'
import { eq } from 'drizzle-orm'
import type { DatabaseService } from '../database/database.service'
import { designs } from '../designs/tables'
import { DesignsService } from '../designs/service'
import { identifier } from '../designs/identifier'
import { EffectsService } from '../effects/service'
import { AdminAccessService, practiceAccounts, record } from './access'
import { failure } from './controller'
import { editingLimitIssues } from '@toprefs-customizer/design-core'
import { currentPolicy } from '../catalog/policy'

@Controller('v1/admin')
export class AdminDesignsController {
  constructor(private readonly access: AdminAccessService, private readonly library: DesignsService,
    private readonly effects: EffectsService) {}

  private async customer(id: string) {
    const db = this.access.database.db
    const [row] = await db.select({ owner: designs.owner }).from(designs).where(eq(designs.id, identifier(id)))
    const customer = (await practiceAccounts(db)).find(user => 'mock:' + user.legacy === row?.owner)
    if (!customer) throw new NotFoundException()
    return { owner: row.owner, account: customer.account }
  }

  private async requester(headers: IncomingHttpHeaders, tx?: Pick<DatabaseService['db'], 'select' | 'insert' | 'execute'>) {
    const { account, version } = await this.access.require(headers, true, tx)
    return 'admin:' + account + ':' + version
  }

  @Get('designs')
  async list(@Headers() headers: IncomingHttpHeaders) {
    await this.access.require(headers)
    const users = await practiceAccounts(this.access.database.db)
    const groups = await Promise.all(users.map(async user => {
      const result = await this.library.list('mock:' + user.legacy, true)
      return result.items.map(item => ({ ...item, account: user.account }))
    }))
    await this.access.require(headers)
    return { items: groups.flat().sort((a, b) => b.updated.valueOf() - a.updated.valueOf()) }
  }

  @Get('designs/:id')
  async detail(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string) {
    await this.access.require(headers)
    const { owner, account } = await this.customer(id)
    const { designId, designName, listed, product, variantId, revision, updated, document, context } = await this.library.detail(owner, id, true)
    const policy = await this.access.database.db.transaction(tx => currentPolicy(tx, owner, context.policy))
    const issues = editingLimitIssues({ ...context, policy }, document).map(issue => issue.label + ' · ' + issue.message)
    await this.access.require(headers)
    return { account, designId, designName, listed, product, variantId, revision, updated, issues,
      regions: document.regions.map(region => ({ id: region.regionId, layers: region.layers.length })) }
  }

  @Get('designs/:id/thumbnail')
  async thumbnail(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string,
    @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: ServerResponse) {
    await this.access.require(headers)
    const { owner } = await this.customer(id)
    const revision = Number(query.revision)
    if (Object.keys(query).length !== 1 || !Number.isSafeInteger(revision) || revision < 1) throw new BadRequestException()
    const image = await this.library.thumbnail(owner, id, revision)
    await this.access.require(headers)
    if (image) return image
    response.statusCode = 202
    return { status: 'pending' }
  }

  @Post('designs/:id/export-checks')
  @HttpCode(200)
  async check(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown) {
    const requester = await this.requester(headers)
    const { owner } = await this.customer(id)
    const result = await this.effects.check(owner, id, body, requester)
    await this.access.require(headers)
    return result
  }

  @Post('exports')
  @HttpCode(200)
  async create(@Headers() headers: IncomingHttpHeaders, @Body() body: unknown) {
    const requester = await this.requester(headers)
    if (!body || typeof body !== 'object' || !('designId' in body)) throw new BadRequestException()
    const { owner } = await this.customer(identifier(body.designId))
    const result = await this.effects.create(owner, body, tx => this.requester(headers, tx), requester)
    await this.access.require(headers)
    return result
  }

  @Get('exports/:id')
  async status(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string) {
    const { account, version } = await this.access.require(headers)
    return this.effects.status('admin:' + account + ':' + version, identifier(id))
  }

  @Post('exports/:id/download')
  @HttpCode(200)
  async download(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown) {
    const actor = await this.access.account(headers, true)
    const db = this.access.database.db
    const target = identifier(id)
    try {
      const requester = await this.requester(headers)
      const result = await this.effects.download(requester, target, body, () => this.requester(headers))
      await record(db, actor, 'download', target, 'succeeded')
      return result
    } catch (error) {
      await record(db, actor, 'download', target, failure(error))
      throw error
    }
  }
}
