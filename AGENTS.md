# 鼎裁商品设计平台 · 业务工程

本仓是 鼎裁商品设计平台 的业务源码工程。跨仓规则、需求、设计、技术方案与验证资料集中在知识空间
`../toprefs-customizer-workspace`；开始任务前先读该空间的
[Agent 入口](../toprefs-customizer-workspace/AGENTS.md)，再按路由读取当前权威正文和相关规则。

本文件只保留单仓目录、启动与测试命令以及本仓专属约定，不复制跨仓规范、设计正文或验收全文。

## 目录

- `apps/api`：NestJS API 服务，`drizzle-orm` + `pg` 连接 PostgreSQL，统一输出 `{ok,data|error,meta}` 信封；表定义与迁移在 `apps/api/src/database/`、`apps/api/drizzle/`。
- `apps/web`：Vue 3 + Vite 前端，`ofetch` 封装统一解包信封后读取 `/api`。
  - `src/api/` 按业务分目录（`<业务>/index.ts` 请求函数、`<业务>/parse.ts` 响应解析）；`src/router/` 路由（vue-router 4）、`src/stores/` 状态（Pinia）、`src/views/` 页面、`src/components/ui/` shadcn-vue 源码组件、`src/lib/utils.ts` 类名合并。
- `packages/contracts`：前后端共享的契约类型（仅类型，构建产出 `dist/*.d.ts`）。
- `packages/design-core`：共享文档解析、毫米变换与文字轮廓；`apps/worker`：独立文件生成进程。
- `fixtures/fonts`：未修改的OFL技术样例字体与来源摘要，不是正式字体库。
- `infra/compose.yml`：本机隔离开发库 `db` 与测试库 `db-test`（PostgreSQL 18）。
- `tools/`：场景运行器、数据库启停与静态规则检查等轻量脚本。
- `tests/e2e`：Playwright 浏览器场景。

## 命令

```bash
npm ci                      # 安装锁定依赖
npm run db:up               # 启动本机隔离开发库与测试库
npm run check               # 严格类型、静态规则、单元测试与构建
npm run test:integration -- app-health
npm run test:e2e -- app-health
npm run test:integration -- text-output
npm run test:e2e -- text-output
npm run dev                 # 默认入口：等待开发库、构建、迁移、空库首次导入，验证就绪后打印商品页
npm run dev:mock            # 兼容入口；dev 默认开启数据库目录和本机模拟账号
npm run dev:api             # 只启动 API
npm run dev:web             # 只启动前端
```

根目录 `tools/environment.cjs` 按命令选择模式；`.env` → 模式文件 → 仅开发 `.env.local` → 进程覆盖，示例只作文档。个人配置、私有存储与构建产物不入库。并行验证使用独立项目名、端口、卷与文件目录；先检查工作树依赖是否为共享链接，勿在共享链接上执行安装。已有 Vite 进程时复用或从原窗口退出。

## 本仓约定

- 实现与验收先读知识空间对应规范：前端 [前端规范](../toprefs-customizer-workspace/src/content/03-技术空间/02-前端设计/02-前端规范.md)、后端 [后端规范](../toprefs-customizer-workspace/src/content/03-技术空间/03-后端设计/02-后端规范.md)、接口 [API 规范](../toprefs-customizer-workspace/src/content/03-技术空间/03-后端设计/03-API规范.md)；交付前按对应页末尾的验收清单自检，跨仓或高风险改动按知识空间 `code-review` 技能评审，规范与实现不一致时在同一次任务中修订知识空间权威正文。
- TypeScript 严格模式，源码与测试不使用 `any` 吞掉依赖类型问题；`npm run static:check` 会拦截，并检查 `@ts-ignore`/`enum`、本机绝对路径、`.env` 入库、`.vue` 内联样式与十六进制色、`v-html`、业务代码直引 `ofetch`、组件外 `console`、数据库 v4 主键生成器及错误码与契约一致。
- 接口信封与错误码只在 `packages/contracts` 定义；新增业务错误码时同步契约与服务端映射，不让前后端各写一份。
- 样式统一用 Tailwind v4 工具类与 `src/styles.css` 语义令牌，不写独立 CSS 文件；UI 组件以 shadcn-vue 源码入仓（`npx shadcn-vue@2.9.0 add`），可就地修改。
- 技术检查接口仅在隔离合成数据实例显式设置 `ENABLE_TECHNICAL_CHECKS=1` 时开启，默认404；不能改成游客业务导出。
- 当前只交付明亮主题，不添加 `.dark` 令牌；若业务要求深色，需按项目规则分别验证明暗两套。
- 健康检查及后续业务输出不返回凭据、本机绝对路径或原始数据库错误；日志只记录安全原因码。
- 集成测试使用编译后的真实 API 进程与隔离测试库，测试前先对测试库应用版本化迁移，不通过源码转译绕过装饰器元数据。
- 数据库结构变更走 `npm run db:generate` 生成 SQL 并入库；不直接改库或使用无版本同步。
- 未经用户明确授权不提交、推送、创建远程仓库或部署。
