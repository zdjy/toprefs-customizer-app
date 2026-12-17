// 在加载 Nest 模块或 Vite 配置之前选定模式。只在当前进程生效。
const { load } = require('./environment.cjs')
const mode = process.argv[2]
const target = process.argv[3]
const env = load(mode)
if (mode === 'development' && process.env.NODE_ENV === 'production') throw Error('生产环境不能运行开发命令')
if (target === 'api' && mode === 'development') {
  Object.assign(process.env, env)
  require('../apps/api/dist/main.js')
} else if (target === 'web') {
  for (const key of ['NODE_ENV', 'API_PORT', 'WEB_PORT', 'WEB_HOST', 'ENABLE_MALL_MOCK']) {
    if (env[key] !== undefined) process.env[key] = env[key]
  }
  for (const key of Object.keys(process.env)) {
    if (/^(VITE_|DB_|TEST_DB_|DATABASE_URL|PRODUCT_STORAGE_DIR|CONTROL_CHECK_DIR)/i.test(key)) delete process.env[key]
  }
  process.chdir('apps/web')
  process.argv.splice(2, 2, ...(mode === 'production' ? ['build'] : []))
  import('../node_modules/vite/bin/vite.js')
} else throw Error('未知运行目标')
