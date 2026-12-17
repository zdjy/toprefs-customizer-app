import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Post, ServiceUnavailableException, StreamableFile } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { EditingContextResult, ProductListResult } from '@toprefs-customizer/contracts'
import { SAMPLE_FONT } from '@toprefs-customizer/design-core'
import { SYNTHETIC_CONTEXT } from './synthetic-products'

@Controller('v1')
export class ProductsController {
  @Get('practice/products')
  list(): ProductListResult {
    const product = SYNTHETIC_CONTEXT.product
    return { items: [{ id: product.productId, name: product.name, synthetic: true }] }
  }

  @Post('practice/editing-contexts')
  @HttpCode(200)
  context(@Body() input: unknown): EditingContextResult {
    if (typeof input !== 'object' || input === null || Array.isArray(input) || !('productId' in input) || Object.keys(input).length !== 1 || typeof input.productId !== 'string') throw new BadRequestException()
    if (process.env.ENABLE_MALL_MOCK === '1') throw new NotFoundException()
    if (input.productId !== SYNTHETIC_CONTEXT.product.productId) throw new NotFoundException()
    // Pure configuration lookup: does not issue a trusted saving context or write a design.
    return SYNTHETIC_CONTEXT
  }

  @Get('editor-font')
  async font(): Promise<StreamableFile> {
    const bytes = await readFile(path.resolve('fixtures/fonts/NotoSansSC.ttf'))
    if (createHash('sha256').update(bytes).digest('hex') !== SAMPLE_FONT.sha256) throw new ServiceUnavailableException()
    return new StreamableFile(bytes, { type: 'font/ttf' })
  }
}
