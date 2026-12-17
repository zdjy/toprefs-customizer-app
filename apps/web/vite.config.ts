import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

// 代理目标与监听端口都从环境读取，测试与并排运行时可各自指定，避免固定端口冲突。
const apiPort = process.env.API_PORT ?? '3210'
const webPort = Number(process.env.WEB_PORT ?? '5183')
const apiProxy = { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } }

export default defineConfig({
  envDir: false,
  plugins: [vue(), tailwindcss(), {
    name: 'local-mall-only',
    configResolved(config) {
      if (process.env.ENABLE_MALL_MOCK !== '1' || config.command === 'build') return
      if (config.server.host !== '127.0.0.1' || config.preview.host !== '127.0.0.1' ||
          !['development', 'test'].includes(process.env.NODE_ENV ?? '') || (process.env.WEB_HOST && process.env.WEB_HOST !== '127.0.0.1')) {
        throw new Error('模拟商城仅允许本机开发与测试')
      }
    },
  }],
  resolve: {
    alias: {
      '@toprefs-customizer/design-core': fileURLToPath(new URL('../../packages/design-core/src/index.ts', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/fixtures/mock/**', '**/.local-preview/**'] }, host: '127.0.0.1', port: webPort, strictPort: true, proxy: apiProxy },
  preview: { host: '127.0.0.1', port: webPort, strictPort: true, proxy: apiProxy },
})
