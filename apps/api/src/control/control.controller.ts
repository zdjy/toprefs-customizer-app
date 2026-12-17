import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpCode, Inject, NotFoundException, Param, Post } from '@nestjs/common'
import type { ControlRequest } from '@toprefs-customizer/contracts'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { ControlService, OperationConflict } from './control.service'
import { CheckDirectory } from './control.store'

function parseId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)) throw new BadRequestException()
  return value
}
function parseRequest(body: unknown): ControlRequest {
  if (!body || typeof body !== 'object' || Object.keys(body).sort().join(',') !== 'action,expectedVersion,operationId,targetId') throw new BadRequestException()
  const { operationId, targetId, action, expectedVersion } = body as Record<string, unknown>
  if (action !== 'grant' && action !== 'revoke') throw new BadRequestException()
  // 保证下一个版本仍在 PostgreSQL integer 范围内。
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 0 || expectedVersion >= 2147483647) throw new BadRequestException()
  return { operationId: parseId(operationId), targetId: parseId(targetId), action, expectedVersion }
}

@Controller('v1/technical/control-records')
export class ControlController {
  constructor(private readonly service: ControlService, @Inject(API_SETTINGS) private readonly settings: ApiSettings) {}
  private store() {
    if (!this.settings.controlCheckDir) throw new NotFoundException()
    return new CheckDirectory(this.settings.controlCheckDir)
  }
  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async submit(@Body() body: unknown) {
    const store = this.store()
    try {
      return await this.service.submit(parseRequest(body), store)
    } catch (error) {
      if (error instanceof OperationConflict) throw new ConflictException()
      throw error
    }
  }
  @Get(':id')
  @Header('Cache-Control', 'no-store')
  async lookup(@Param('id') id: string) {
    const store = this.store()
    const result = await this.service.lookup(parseId(id), store)
    if (!result) throw new NotFoundException()
    return result
  }
}
