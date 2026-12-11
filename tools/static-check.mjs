#!/usr/bin/env node
// 轻量静态规则检查：只覆盖本项目已经明确的约束，不用占位规则冒充完整 lint。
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
if (files.some(file => path.basename(file) === '.env')) {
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

if (failures.length > 0) {
  console.error('静态规则检查失败：')
  for (const failure of failures) {
    console.error(`  - ${failure}`)
  }
  process.exit(1)
}
console.log(`静态规则检查通过（${files.length} 个文件）`)
