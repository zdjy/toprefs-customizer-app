import { defineConfig } from 'drizzle-kit'
import { buildDatabaseUrl } from './src/config/env'

// 迁移与生成都通过 tools/drizzle.mjs 运行，由它加载本机环境变量；
// 直接运行 drizzle-kit 时也会回退到本项目默认的本机隔离库配置。
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema.ts',
  out: './drizzle/migrations',
  dbCredentials: {
    url: buildDatabaseUrl(process.env),
  },
})
