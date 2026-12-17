import { BadRequestException, Controller, Get, Query } from '@nestjs/common'
import type { SessionResult } from '@toprefs-customizer/contracts'

@Controller('v1/session')
export class SessionController {
  @Get()
  current(@Query() query: Record<string, unknown>): SessionResult {
    if (Object.keys(query).length > 0) throw new BadRequestException()
    return { status: 'unavailable' }
  }
}
