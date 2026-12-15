import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

// 代理目标与监听端口都从环境读取，测试与并排运行时可各自指定，避免固定端口冲突。
const apiPort = process.env.API_PORT ?? '3210'
const webPort = Number(process.env.WEB_PORT ?? '5183')
const apiProxy = { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } }

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      '@toprefs-customizer/design-core': fileURLToPath(new URL('../../packages/design-core/src/index.ts', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: { host: '127.0.0.1', port: webPort, strictPort: true, proxy: apiProxy },
  preview: { host: '127.0.0.1', port: webPort, strictPort: true, proxy: apiProxy },
})
