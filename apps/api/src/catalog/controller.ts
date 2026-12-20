import type { IncomingMessage } from 'node:http'
import { Req, Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common'
import { CatalogService } from './service'

@Controller(['v1', 'v2'])
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}
  @Get('catalog-mode')
  mode() { return { enabled: Boolean(this.catalog.settings.catalogDir) } }
  @Get('products')
  list(@Req() req: IncomingMessage, @Query('category') category: string | undefined, @Query('q') q: unknown = '', @Query('offset') offset: unknown = '0') { return this.catalog.list(q, offset, req.url?.startsWith('/api/v2/'), category) }
  @Get('products/:id')
  detail(@Req() req: IncomingMessage, @Param('id') id: string) { return this.catalog.detail(id, req.url?.startsWith('/api/v2/')) }
  @Get('product-images/:name')
  photo(@Param('name') name: string) { return this.catalog.photo(name) }
  @Post('editing-contexts')
  @HttpCode(200)
  open(@Req() req: IncomingMessage, @Body() body: unknown) { return this.catalog.open(body, req.url?.startsWith('/api/v2/'), req.headers) }
}
