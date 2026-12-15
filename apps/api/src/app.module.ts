import { Module } from '@nestjs/common'
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core'
import { loadApiSettings } from './config/env'
import { API_SETTINGS } from './config/settings'
import { DatabaseService } from './database/database.service'
import { ApiEnvelopeInterceptor } from './http/api-envelope.interceptor'
import { ApiExceptionFilter } from './http/api-exception.filter'
import { HealthController } from './health/health.controller'
import { TextCheckController } from './text-check/text-check.controller'
import { HealthService } from './health/health.service'

@Module({
  controllers: [HealthController, TextCheckController],
  providers: [
    { provide: API_SETTINGS, useFactory: () => loadApiSettings() },
    { provide: APP_INTERCEPTOR, useClass: ApiEnvelopeInterceptor },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    DatabaseService,
    HealthService,
  ],
})
export class AppModule {}
