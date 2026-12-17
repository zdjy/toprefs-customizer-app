import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module'
import { loadApiSettings } from './config/env'

async function bootstrap(): Promise<void> {
  if (process.env.NODE_ENV === 'production' && (process.env.ENABLE_PRODUCT_CATALOG === '1' ||
      process.env.ENABLE_TECHNICAL_CHECKS === '1' || process.env.PRODUCT_STORAGE_DIR || process.env.CONTROL_CHECK_DIR)) {
    throw new Error('生产禁止本机练习数据与技术检查')
  }
  const settings = loadApiSettings()
  const mock = process.env.ENABLE_MALL_MOCK === '1'
  if (mock && (!['development','test'].includes(process.env.NODE_ENV ?? '') ||
      [process.env.API_HOST, process.env.WEB_HOST, process.env.HOST].some(host => host && host !== '127.0.0.1'))) {
    throw new Error('商城模拟仅允许本机开发与测试')
  }
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] })
  if (mock) {
    const hosts = new Set(['127.0.0.1:' + settings.port, '127.0.0.1:' + (process.env.WEB_PORT ?? '5183')])
    app.use((req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: () => void) => {
      const { host, origin } = req.headers
      if (!host || !hosts.has(host) || req.socket.remoteAddress !== '127.0.0.1' ||
          (origin !== undefined && origin !== 'http://' + host) || req.headers['sec-fetch-site'] === 'cross-site') {
        res.writeHead(403, { 'Cache-Control': 'no-store' }).end()
        return
      }
      next()
    })
  }
  app.setGlobalPrefix('api')
  app.enableShutdownHooks()
  await app.listen(settings.port, '127.0.0.1')
  console.log(`[api] 监听 http://127.0.0.1:${settings.port}/api`)
}

bootstrap().catch((error: unknown) => {
  // 启动期只输出非敏感摘要，避免把连接配置写进日志。
  console.error('[api] 启动失败', error instanceof Error ? error.name : 'unknown_error')
  process.exitCode = 1
})
