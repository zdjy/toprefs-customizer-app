import { readFile } from 'node:fs/promises'
import { StreamableFile, BadRequestException, Body, ConflictException, Controller, Delete, GatewayTimeoutException, Get, GoneException, Headers, HttpCode, Param, Post, Query, Res, NotFoundException } from '@nestjs/common'
import type { ServerResponse, IncomingHttpHeaders } from 'node:http'
import type { MallItem, SessionResult, MallContext } from '@toprefs-customizer/contracts'
import { SYNTHETIC_CONTEXT } from '../products/synthetic-products'
import { loadMall } from './fixtures'

import { IdentityService } from '../session/identity'

function parseBody(input: unknown, fields: string[]): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== fields.length) throw new BadRequestException()
  const values = Object.create(null) as Record<string, string>
  for (const field of fields) {
    const value: unknown = Object.getOwnPropertyDescriptor(input, field)?.value
    if (typeof value !== 'string' || !value || value.length > 100) throw new BadRequestException()
    values[field] = value
  }
  return values
}
@Controller('v1')
export class MallController {
  private readonly mall = loadMall(undefined, process.env.ENABLE_PRODUCT_CATALOG === '1')
  constructor(private readonly identity: IdentityService) {}

  @Get('session')
  session(@Headers() headers: IncomingHttpHeaders, @Query() query: Record<string, unknown>): Promise<SessionResult> {
    if (Object.keys(query).length) throw new BadRequestException()
    return this.identity.read(headers)
  }

  @Post('session')
  @HttpCode(200)
  login(@Headers() headers: IncomingHttpHeaders, @Body() input: unknown, @Res({ passthrough: true }) res: ServerResponse) {
    return this.identity.login(headers, input, res)
  }

  @Delete('session')
  logout(@Headers() headers: IncomingHttpHeaders, @Res({ passthrough: true }) res: ServerResponse) {
    return this.identity.logout(headers, res)
  }

  @Get('mall/products')
  list(@Query('q') query: unknown): { items: MallItem[] } {
    if (query !== undefined && (typeof query !== 'string' || query.length > 60)) throw new BadRequestException()
    const q = typeof query === 'string' ? query.trim() : ''
    const items = this.mall.snapshot.filter(item => /^[0-9]+$/.test(q)
      ? item.id === q : item.name.toLowerCase().includes(q.toLowerCase()))
    return { items }
  }

  @Get('mall/images/:name')
  async photo(@Param('name') name: string): Promise<StreamableFile> {
    const path = this.mall.images.get(name)
    if (!path) throw new NotFoundException()
    const bytes = await readFile(path).catch(() => { throw new NotFoundException() })
    return new StreamableFile(bytes, { type: name.endsWith('.png') ? 'image/png' : 'image/webp' })
  }

  @Get('mall/products/:id')
  product(@Param('id') id: string): MallItem {
    const snapshot = this.mall.snapshot.find(item => item.id === id)
    if (snapshot) return snapshot
    const product = this.mall.catalog.find(entry => entry.item.id === id)
    if (!product) throw new NotFoundException()
    if (product.state === 'removed') throw new GoneException()
    if (product.state === 'timeout') throw new GatewayTimeoutException()
    if (product.state === 'unmapped') throw new ConflictException()
    return product.item
  }

  @Post('mall/editing-contexts')
  @HttpCode(200)
  context(@Body() data: unknown): MallContext {
    const { productId, variantId } = parseBody(data, ['productId','variantId'])
    const product = this.product(productId)
    if (!product.variants.some(row => row.id === variantId)) throw new BadRequestException()
    return { product, variantId, context: SYNTHETIC_CONTEXT }
  }
}
