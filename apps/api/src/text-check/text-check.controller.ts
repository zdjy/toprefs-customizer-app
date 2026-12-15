import { Body, Controller, Get, HttpCode, NotFoundException, Post, ServiceUnavailableException, StreamableFile } from '@nestjs/common'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { DESIGN_ERROR_MESSAGES, DesignInputError, SAMPLE_FONT, parseDesignDocument } from '@toprefs-customizer/design-core'
import type { TextOutputResult } from '@toprefs-customizer/contracts'
import { TextCheckError } from './text-check.error'

const execute = promisify(execFile)

@Controller('technical/text-output')
export class TextCheckController {
  private running = false

  private enabled(): void {
    if (process.env.ENABLE_TECHNICAL_CHECKS !== '1') throw new NotFoundException()
  }

  @Get('font')
  async font(): Promise<StreamableFile> {
    this.enabled()
    const bytes = await readFile(path.resolve('fixtures/fonts/NotoSansSC.ttf'))
    if (createHash('sha256').update(bytes).digest('hex') !== SAMPLE_FONT.sha256) throw new ServiceUnavailableException()
    return new StreamableFile(bytes, { type: 'font/ttf' })
  }

  @Post()
  @HttpCode(200)
  async generate(@Body() input: unknown): Promise<TextOutputResult> {
    this.enabled()
    let document
    try {
      document = parseDesignDocument(input)
    } catch (error: unknown) {
      if (error instanceof DesignInputError) throw new TextCheckError(error.code, DESIGN_ERROR_MESSAGES[error.code], 400)
      throw error
    }
    if (this.running) throw new ServiceUnavailableException()
    this.running = true
    let directory: string | undefined
    try {
      directory = await mkdtemp(path.join(tmpdir(), 'toprefs-text-'))
      await writeFile(path.join(directory, 'document.json'), JSON.stringify(document))
      // T02 初始预算：一个进程、256MiB JS 堆、30秒；不承诺真实商品生成性能。
      await execute(process.execPath, ['--max-old-space-size=256', path.resolve('apps/worker/dist/main.js'), directory], { timeout: 30_000, maxBuffer: 4096 })
      const [result, png, pdf] = await Promise.all([
        readFile(path.join(directory, 'result.json'), 'utf8'),
        readFile(path.join(directory, 'region.png')),
        readFile(path.join(directory, 'region.pdf')),
      ])
      return { ...(JSON.parse(result) as Omit<TextOutputResult, 'pngBase64' | 'pdfBase64'>), pngBase64: png.toString('base64'), pdfBase64: pdf.toString('base64') }
    } catch (error: unknown) {
      const stderr = typeof error === 'object' && error !== null && 'stderr' in error ? String(error.stderr) : ''
      if (Object.hasOwn(DESIGN_ERROR_MESSAGES, stderr)) throw new TextCheckError(stderr, DESIGN_ERROR_MESSAGES[stderr])
      throw new ServiceUnavailableException()
    } finally {
      try {
        if (directory) await rm(directory, { recursive: true, force: true })
      } finally {
        this.running = false
      }
    }
  }
}
