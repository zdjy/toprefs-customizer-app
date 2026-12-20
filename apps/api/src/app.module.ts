import { TrashController } from './designs/trash'
import { AdminDesignsController } from './admin/designs'
import { PolicyService } from './admin/policy'
import { DraftController, PolicyController } from './admin/draft-controller'
import { AvailabilityService } from './admin/availability'
import { PublicationService } from './admin/publication'
import { DraftService } from './admin/drafts'
import { DraftMedia } from './admin/draft-media'
import { AdminController } from './admin/controller'
import { AdminAccessService } from './admin/access'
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
import { ListingController, ListingEvents } from './catalog/listing'
import { CatalogController } from './catalog/controller'
import { ProductsController } from './products/products.controller'

import { IdentityService } from './session/identity'
import { MallController } from './mall/mall.controller'

@Module({
  controllers: [TrashController, PolicyController, DraftController, AdminController, AdminDesignsController, EffectsController, ControlController, HealthController, TextCheckController, ProductsController, ListingController, CatalogController, DesignsController, process.env.ENABLE_MALL_MOCK === '1' ? MallController : SessionController],
  providers: [
    DraftService,
    AvailabilityService,
    PublicationService,
    DraftMedia,
    PolicyService,
    AdminAccessService,
    IdentityService,
    EffectsService,
    DesignsService,
    CatalogService,
    ListingEvents,
    ControlService,
    { provide: API_SETTINGS, useFactory: () => loadApiSettings() },
    { provide: APP_INTERCEPTOR, useClass: ApiEnvelopeInterceptor },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    DatabaseService,
    HealthService,
  ],
})
export class AppModule {}
