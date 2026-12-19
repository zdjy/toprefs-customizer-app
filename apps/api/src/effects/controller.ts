import { Body, Controller, Get, Headers, HttpCode, Inject, NotFoundException, Param, Post } from '@nestjs/common'
import type { IncomingHttpHeaders } from 'node:http'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { IdentityService, requireWrite } from '../session/identity'
import { identifier } from '../designs/identifier'
import { EffectsService } from './service'

@Controller('v1')
export class EffectsController {
  constructor(private readonly identity: IdentityService, private readonly effects: EffectsService, @Inject(API_SETTINGS) private readonly settings: ApiSettings) {}
  private owner(headers: IncomingHttpHeaders, write = false) {
    if (!this.settings.catalogDir || process.env.ENABLE_MALL_MOCK !== '1') throw new NotFoundException()
    if (write) requireWrite(headers)
    return this.identity.currentCustomer(headers)
  }
  @Post('designs/:id/export-checks')
  @HttpCode(200)
  async check(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown) {
    return this.effects.check(await this.owner(headers, true), identifier(id), body)
  }
  @Post('exports')
  @HttpCode(200)
  async create(@Headers() headers: IncomingHttpHeaders, @Body() body: unknown) {
    return this.effects.create(await this.owner(headers, true), body, () => this.identity.currentCustomer(headers))
  }
  @Get('exports/:id')
  async status(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string) {
    return this.effects.status(await this.owner(headers), identifier(id))
  }
  @Post('exports/:id/download')
  @HttpCode(200)
  async download(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown) {
    return this.effects.download(await this.owner(headers, true), identifier(id), body, () => this.identity.currentCustomer(headers))
  }
}
