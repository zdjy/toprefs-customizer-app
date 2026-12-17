#!/usr/bin/env node
// 轻量静态规则检查：只覆盖本项目已经明确的约束，不用占位规则冒充完整 lint。
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const ROOT = path.resolve(import.meta.dirname, '..')
const SKIP_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  'dist-ssr',
  'coverage',
  'playwright-report',
  'test-results',
  '.local-preview',
  '.git',
  // 工作树是独立检出与独立检查单元，不递归扫描其源码或检查器示例。
  '.worktrees',
])
const CODE_EXTENSIONS = new Set(['.ts', '.mts', '.js', '.mjs', '.vue'])
const failures = []

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(entry.name)) {
        walk(path.join(directory, entry.name))
      }
      continue
    }
    if (entry.isFile()) {
      files.push(path.join(directory, entry.name))
    }
  }
}

const files = []
walk(ROOT)
for (const name of readdirSync(path.join(ROOT, 'tools'))) {
  if (/\.[cm]?js$/.test(name)) execFileSync(process.execPath, ['--check', path.join(ROOT, 'tools', name)])
}
const relative = file => path.relative(ROOT, file).split(path.sep).join('/')
const read = file => readFileSync(file, 'utf8')

// 规则 1：源码与脚本不得用 any 吞掉类型；依赖类型问题应显式收敛而不是放行。
const ANY_PATTERNS = [
  { pattern: /:\s*any\b/, hint: '使用了 : any' },
  { pattern: /\bas\s+any\b/, hint: '使用了 as any' },
  { pattern: /<\s*any\s*>/, hint: '使用了 <any>' },
]
for (const file of files) {
  if (!CODE_EXTENSIONS.has(path.extname(file)) || relative(file).startsWith('tools/static-check')) {
    continue
  }
  const content = read(file)
  const lines = content.split(/\r?\n/)
  lines.forEach((line, index) => {
    for (const { pattern, hint } of ANY_PATTERNS) {
      if (pattern.test(line)) {
        failures.push(`${relative(file)}:${index + 1} ${hint}`)
      }
    }
  })
}

// 规则 2：仓库文本不得写入本机绝对路径，避免私有路径进入共享提交。
const ABSOLUTE_PATH_PATTERNS = [/[A-Za-z]:\\\\/, /[A-Za-z]:\\/, /\/(Users|home)\//]
for (const file of files) {
  if (!CODE_EXTENSIONS.has(path.extname(file)) && !/\.(json|yml|yaml|md|example|txt)$/.test(file)) {
    continue
  }
  if (relative(file) === '.env.example') {
    continue
  }
  const content = read(file)
  const lines = content.split(/\r?\n/)
  lines.forEach((line, index) => {
    if (ABSOLUTE_PATH_PATTERNS.some(pattern => pattern.test(line))) {
      failures.push(`${relative(file)}:${index + 1} 出现本机绝对路径`)
    }
  })
}

// 规则 3：本机配置不入库，模板必须存在且保持占位。
const ignoreContent = read(path.join(ROOT, '.gitignore'))
if (!/^\.env\s*$/m.test(ignoreContent)) {
  failures.push('.gitignore 未忽略 .env')
}
if (execFileSync('git', ['ls-files', '--', '.env', '.env.local', '.env.*.local', '**/.env', '**/.env.local'], { cwd: ROOT }).length) {
  failures.push('仓库中存在 .env 本机配置')
}

// 规则 4：严格类型基线必须开启，且每个应用 tsconfig 继承统一基线。
const baseConfig = JSON.parse(read(path.join(ROOT, 'tsconfig.base.json')))
if (baseConfig?.compilerOptions?.strict !== true) {
  failures.push('tsconfig.base.json 未开启 strict')
}
for (const app of ['api', 'web']) {
  const appConfig = JSON.parse(read(path.join(ROOT, 'apps', app, 'tsconfig.json')))
  if (appConfig.extends !== '../../tsconfig.base.json') {
    failures.push(`apps/${app}/tsconfig.json 未继承统一严格基线`)
  }
}

// 规则 5：应用代码用框架日志或统一错误出口，只有进程入口保留启动摘要。
const LOG_SOURCE_PREFIXES = ['apps/api/src/', 'apps/web/src/', 'apps/worker/src/', 'packages/']
for (const file of files) {
  const rel = relative(file)
  if (!CODE_EXTENSIONS.has(path.extname(file)) || rel === 'apps/api/src/main.ts') {
    continue
  }
  if (!LOG_SOURCE_PREFIXES.some(prefix => rel.startsWith(prefix))) {
    continue
  }
  read(file)
    .split(/\r?\n/)
    .forEach((line, index) => {
      if (/\bconsole\.\w+\s*\(/.test(line)) {
        failures.push(`${rel}:${index + 1} 应用代码使用了 console，改用框架日志或统一错误出口`)
      }
    })
}

// 规则 6：禁止 @ts-ignore 与 enum，类型绕过必须用带原因的 @ts-expect-error。
for (const file of files) {
  if (!CODE_EXTENSIONS.has(path.extname(file)) || relative(file).startsWith('tools/static-check')) {
    continue
  }
  const rel = relative(file)
  read(file)
    .split(/\r?\n/)
    .forEach((line, index) => {
      if (/@ts-ignore\b/.test(line)) {
        failures.push(`${rel}:${index + 1} 使用了 @ts-ignore，改用带原因的 @ts-expect-error`)
      }
      if (/^\s*(?:export\s+)?enum\s+\w+/.test(line)) {
        failures.push(`${rel}:${index + 1} 使用了 enum，改用字符串字面量联合`)
      }
    })
}

// 规则 7：模板不直接注入 HTML，避免把用户输入拼进页面。
for (const file of files) {
  if (path.extname(file) !== '.vue') {
    continue
  }
  const rel = relative(file)
  read(file)
    .split(/\r?\n/)
    .forEach((line, index) => {
      if (/\sv-html\b/.test(line)) {
        failures.push(`${rel}:${index + 1} 使用了 v-html`)
      }
    })
}

// 规则 8：Vue 模板与样式不得写内联样式或十六进制颜色，颜色与圆角取语义令牌。
for (const file of files) {
  if (path.extname(file) !== '.vue') {
    continue
  }
  const rel = relative(file)
  let inScript = false
  read(file)
    .split(/\r?\n/)
    .forEach((line, index) => {
      if (/<script\b/i.test(line)) {
        inScript = true
      }
      if (!inScript) {
        if (/\s:?style\s*=/.test(line)) {
          failures.push(`${rel}:${index + 1} 模板或样式使用了内联 style`)
        }
        if (/#[0-9a-fA-F]{3,8}\b/.test(line)) {
          failures.push(`${rel}:${index + 1} 模板或样式出现十六进制颜色，改用语义令牌`)
        }
      }
      if (/<\/script>/i.test(line)) {
        inScript = false
      }
    })
}

// 规则 9：通信只在 apps/web/src/api 内出现，组件与 store 经业务请求函数调用。
for (const file of files) {
  if (!CODE_EXTENSIONS.has(path.extname(file))) {
    continue
  }
  const rel = relative(file)
  if (!rel.startsWith('apps/web/src/') || rel.startsWith('apps/web/src/api/')) {
    continue
  }
  const source = read(file)
  if (/from\s+['"]ofetch['"]/.test(source)) {
    failures.push(`${rel} 直接引用了 ofetch，改用 src/api/ 的请求函数`)
  }
  if (/\bfetch\s*\(/.test(source)) {
    failures.push(`${rel} 直接调用了 fetch，改用 src/api/ 的请求函数`)
  }
  if (/['"`]\/api\//.test(source)) {
    failures.push(`${rel} 包含 API 路径，移入 src/api/ 的业务目录`)
  }
  if (/import\s*\{[^}]*\b(?:request|requestBinary)\b[^}]*\}\s*from\s*['"][^'"]*api\/client['"]/.test(source)) {
    failures.push(`${rel} 直接引用通用请求函数，改用 src/api/ 的业务请求函数`)
  }
}

// 规则 10：错误码只在 packages/contracts 登记，并与服务端通用错误映射保持一致。
const contractsSource = read(path.join(ROOT, 'packages/contracts/src/index.ts'))
const errorResponseSource = read(path.join(ROOT, 'apps/api/src/http/error-response.ts'))
const errorCodeBlock = contractsSource.match(/export type ApiErrorCode\s*=\s*([\s\S]*?)\n\n/)?.[1] ?? ''
const contractCodes = new Set([...errorCodeBlock.matchAll(/'([a-z0-9_]+)'/g)].map(match => match[1]))
const messageBlock = errorResponseSource.match(/CLIENT_ERROR_MESSAGES[^=]*=\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
const mappedCodes = new Set([...messageBlock.matchAll(/^\s*([a-z0-9_]+):/gm)].map(match => match[1]))
if (contractCodes.size === 0 || mappedCodes.size === 0) {
  failures.push('无法解析 ApiErrorCode 或 CLIENT_ERROR_MESSAGES，请检查错误码登记格式')
} else {
  for (const code of contractCodes) {
    if (!mappedCodes.has(code)) {
      failures.push(`错误码 ${code} 已在 packages/contracts 登记，但缺少服务端安全提示映射`)
    }
  }
  for (const code of mappedCodes) {
    if (!contractCodes.has(code)) {
      failures.push(`服务端错误映射 ${code} 未在 packages/contracts 的 ApiErrorCode 登记`)
    }
  }
}

// 规则 11：数据库主键默认值用 PostgreSQL 18 的 uuidv7()，不用 v4 生成器。
for (const file of files) {
  const rel = relative(file)
  if (!(rel.startsWith('apps/api/src/database/') || rel.startsWith('apps/api/drizzle/'))) {
    continue
  }
  if (!['.ts', '.sql'].includes(path.extname(file))) {
    continue
  }
  read(file)
    .split(/\r?\n/)
    .forEach((line, index) => {
      if (/defaultRandom\s*\(/.test(line) || /gen_random_uuid\s*\(/i.test(line)) {
        failures.push(`${rel}:${index + 1} 使用了 v4 主键生成器，主键默认值改用 uuidv7()`)
      }
    })
}

if (failures.length > 0) {
  console.error('静态规则检查失败：')
  for (const failure of failures) {
    console.error(`  - ${failure}`)
  }
  process.exit(1)
}
console.log(`静态规则检查通过（${files.length} 个文件）`)
