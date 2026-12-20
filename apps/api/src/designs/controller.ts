import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Inject, NotFoundException, Param, PayloadTooLargeException, Post, Put, Query, Req, Res } from '@nestjs/common'
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import { MAX_IMAGE_BYTES } from '@toprefs-customizer/design-core'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { IdentityService, requireWrite } from '../session/identity'
import { DesignsService } from './service'
import { identifier } from './identifier'

function thumbnailRevision(query: Record<string, unknown>): number {
  const revision = query.revision
  if (Object.keys(query).length !== 1 || typeof revision !== 'string' || !/^[1-9][0-9]*$/.test(revision) ||
      Number(revision) > 2147483647) throw new BadRequestException()
  return Number(revision)
}

@Controller(['v1', 'v2'])
export class DesignsController {
  constructor(private readonly identity: IdentityService, private readonly service: DesignsService, @Inject(API_SETTINGS) private readonly settings: ApiSettings) {}
  private owner(headers: IncomingHttpHeaders, write = false) {
    if (!this.settings.catalogDir) throw new NotFoundException()
    if (write) requireWrite(headers)
    return this.identity.currentCustomer(headers)
  }
  @Post('design-assets/:local')
  @HttpCode(200)
  async upload(@Req() req: IncomingMessage, @Param('local') local: string) {
    const owner = await this.owner(req.headers, true)
    const parts: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_IMAGE_BYTES) throw new PayloadTooLargeException()
      parts.push(chunk)
    }
    return this.service.upload(owner, identifier(local), Buffer.concat(parts))
  }
  @Get('design-assets/:local')
  async asset(@Headers() headers: IncomingHttpHeaders, @Param('local') local: string) {
    return this.service.bytes(await this.owner(headers), identifier(local))
  }
  @Get('design-operations/:operation')
  async receipt(@Headers() headers: IncomingHttpHeaders, @Param('operation') operation: string) {
    return this.service.receipt(await this.owner(headers), identifier(operation))
  }
  @Post('designs/:id/copy-context')
  @HttpCode(200)
  async copy(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string) {
    return this.service.copyContext(await this.owner(headers, true), identifier(id))
  }
  @Post('designs')
  @HttpCode(200)
  async create(@Req() req: IncomingMessage, @Headers() headers: IncomingHttpHeaders, @Body() body: unknown) {
    return this.service.save(await this.owner(headers, true), body, undefined, req.url?.startsWith('/api/v2/'))
  }
  @Put('designs/:id')
  async update(@Req() req: IncomingMessage, @Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown) {
    return this.service.save(await this.owner(headers, true), body, identifier(id), req.url?.startsWith('/api/v2/'))
  }
  @Get('design-usage')
  async usage(@Headers() headers: IncomingHttpHeaders, @Req() req: IncomingMessage) {
    const usage = await this.service.usage(await this.owner(headers))
    return this.settings.practiceAdmin && req.url?.startsWith('/api/v2/') ? { ...usage, trashEnabled: true } : usage
  }
  @Get('designs')
  async list(@Req() req: IncomingMessage, @Headers() headers: IncomingHttpHeaders) { return this.service.list(await this.owner(headers), req.url?.startsWith('/api/v2/')) }
  @Post('designs/:id/thumbnail')
  @HttpCode(202)
  async retryThumbnail(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string,
    @Query() query: Record<string, unknown>) {
    const owner = await this.owner(headers, true)
    await this.service.retryThumbnail(owner, identifier(id), thumbnailRevision(query))
    return { status: 'pending' }
  }
  @Get('designs/:id/thumbnail')
  async thumbnail(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string,
    @Query() query: Record<string, unknown>, @Res({ passthrough: true }) response: ServerResponse) {
    const owner = await this.owner(headers)
    const image = await this.service.thumbnail(owner, identifier(id), thumbnailRevision(query))
    if (image) return image
    response.statusCode = 202
    return { status: 'pending' }
  }
  @Get('designs/:id')
  async detail(@Req() req: IncomingMessage, @Headers() headers: IncomingHttpHeaders, @Param('id') id: string) {
    return this.service.detail(await this.owner(headers), identifier(id), req.url?.startsWith('/api/v2/'))
  }
}
