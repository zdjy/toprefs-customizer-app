import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common'
import type { IncomingMessage } from 'node:http'
import type { IncomingHttpHeaders } from 'node:http'
import { AvailabilityService } from './availability'
import { PublicationService } from './publication'
import { DraftService } from './drafts'
import { PolicyService } from './policy'

@Controller('v1/admin/editing-policies')
export class PolicyController {
  constructor(private readonly policies: PolicyService) {}
  @Get()
  list(@Headers() headers: IncomingHttpHeaders) { return this.policies.list(headers) }
  @Post()
  @HttpCode(200)
  update(@Headers() headers: IncomingHttpHeaders, @Body() body: unknown) { return this.policies.update(headers, body) }
}

@Controller('v1/admin/products')
export class DraftController {
  constructor(private readonly drafts: DraftService, private readonly publication: PublicationService,
    private readonly availability: AvailabilityService) {}
  @Get('published')
  published(@Headers() headers: IncomingHttpHeaders) { return this.availability.list(headers) }
  @Get(':id/availability')
  state(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string) { return this.availability.detail(headers, id) }
  @Post(':id/availability')
  @HttpCode(200)
  setAvailability(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown) {
    return this.availability.change(headers, id, body)
  }
  @Post(':id/checks')
  @HttpCode(200)
  check(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown) {
    return this.publication.check(headers, id, body)
  }
  @Post(':id/checks/:check/files/:file')
  @HttpCode(200)
  file(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Param('check') check: string, @Param('file') file: string, @Body() body: unknown) {
    return this.publication.file(headers, id, check, file, body)
  }
  @Post(':id/publish')
  @HttpCode(200)
  publish(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown) {
    return this.publication.publish(headers, id, body)
  }
  @Get(':id/checks/:check')
  status(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Param('check') check: string) {
    return this.publication.status(headers, id, check)
  }
  @Get()
  list(@Headers() headers: IncomingHttpHeaders) { return this.drafts.list(headers) }
  @Get(':id')
  detail(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Query('revision') revision?: string) {
    return this.drafts.detail(headers, id, revision)
  }
  @Post()
  @HttpCode(200)
  create(@Headers() headers: IncomingHttpHeaders, @Body() body: unknown) { return this.drafts.save(headers, body) }
  @Post(':id/assets')
  @HttpCode(200)
  upload(@Req() request: IncomingMessage, @Param('id') id: string, @Query('purpose') purpose: string) {
    return this.drafts.upload(request, id, purpose)
  }
  @Get(':id/assets/:asset')
  resource(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Param('asset') asset: string,
    @Query('revision') revision: string, @Query('purpose') purpose: string) {
    return this.drafts.resource(headers, id, asset, revision, purpose)
  }
  @Post(':id/preview')
  @HttpCode(200)
  preview(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown) {
    return this.drafts.preview(headers, id, body)
  }
  @Put(':id/draft')
  save(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown) {
    return this.drafts.save(headers, body, id)
  }
}
