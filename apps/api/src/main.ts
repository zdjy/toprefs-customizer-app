import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module'
import { loadApiSettings } from './config/env'

async function bootstrap(): Promise<void> {
  const settings = loadApiSettings()
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] })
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
