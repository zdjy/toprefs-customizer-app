import { defineConfig } from '@playwright/test'

// 端口与数据库连接全部来自环境，便于与开发服务并排运行；scenario.mjs 负责启动隔离测试库。
const apiPort = process.env.API_PORT ?? '3210'
const degradedApiPort = process.env.API_DEGRADED_PORT ?? '3211'
const webPort = process.env.WEB_PORT ?? '5183'
const degradedWebPort = process.env.WEB_DEGRADED_PORT ?? '5184'
const closedDatabasePort = process.env.CLOSED_DB_PORT ?? '55439'
const browserChannel = process.env.PLAYWRIGHT_CHANNEL === 'chrome' ? 'chrome' : undefined

const sharedDatabaseEnv = {
  DB_HOST: process.env.DB_HOST ?? '127.0.0.1',
  DB_NAME: process.env.TEST_DB_NAME ?? 'customizer_test',
  DB_USER: process.env.DB_USER ?? 'customizer',
  DB_PASSWORD: process.env.DB_PASSWORD ?? 'customizer_local_dev',
}

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    // 默认使用 Playwright 自带 Chromium；本机 CDN 不可达时可用 PLAYWRIGHT_CHANNEL=chrome 指定已安装浏览器。
    browserName: 'chromium',
    channel: browserChannel,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node apps/api/dist/main.js',
      url: `http://127.0.0.1:${apiPort}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { ...sharedDatabaseEnv, ENABLE_TECHNICAL_CHECKS: '1', API_PORT: apiPort, DB_PORT: process.env.TEST_DB_PORT ?? '55433' },
    },
    {
      command: 'node apps/api/dist/main.js',
      url: `http://127.0.0.1:${degradedApiPort}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { ...sharedDatabaseEnv, API_PORT: degradedApiPort, DB_PORT: closedDatabasePort },
    },
    {
      command: `npx --no-install vite preview --port ${webPort} --strictPort --bypass-lock`,
      cwd: 'apps/web',
      url: `http://127.0.0.1:${webPort}/`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { WEB_PORT: webPort, API_PORT: apiPort },
    },
    {
      command: `npx --no-install vite preview --port ${degradedWebPort} --strictPort --bypass-lock`,
      cwd: 'apps/web',
      url: `http://127.0.0.1:${degradedWebPort}/`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { WEB_PORT: degradedWebPort, API_PORT: degradedApiPort },
    },
  ],
})
