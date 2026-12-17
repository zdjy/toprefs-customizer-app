import { EffectsService } from './effects/service'
import { EffectsController } from './effects/controller'
import { ControlController } from './control/control.controller'
import { ControlService } from './control/control.service'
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
import { SessionController } from './session/session.controller'
import { DesignsController } from './designs/controller'
import { DesignsService } from './designs/service'
import { CatalogService } from './catalog/service'
import { CatalogController } from './catalog/controller'
import { ProductsController } from './products/products.controller'

import { IdentityService } from './session/identity'
import { MallController } from './mall/mall.controller'

@Module({
  controllers: [EffectsController, ControlController, HealthController, TextCheckController, ProductsController, CatalogController, DesignsController, process.env.ENABLE_MALL_MOCK === '1' ? MallController : SessionController],
  providers: [
    IdentityService,
    EffectsService,
    DesignsService,
    CatalogService,
    ControlService,
    { provide: API_SETTINGS, useFactory: () => loadApiSettings() },
    { provide: APP_INTERCEPTOR, useClass: ApiEnvelopeInterceptor },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    DatabaseService,
    HealthService,
  ],
})
export class AppModule {}
