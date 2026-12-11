# 鼎裁商品设计平台 · 业务工程

当前处于 T01 最小运行闭环：浏览器页面经 Vite 代理、以 `ofetch` 请求 NestJS API，API 经 Drizzle ORM
每次真实查询本机隔离 PostgreSQL，并分别展示数据库可用与不可用两种真实状态。没有商品设计业务功能；
商品设计能力按知识空间任务清单逐片实现。

需求、设计、技术方案与验证入口在知识空间 `../toprefs-customizer-workspace`，本仓只保留源码、
本页运行说明与 `AGENTS.md` 回指。

## 环境

- Node.js 22.23.3（`engines` 要求 >= 22.12）、npm 10.9.9
- Docker Desktop 可用（本机隔离数据库容器）
- PostgreSQL 18.7（镜像 `postgres:18-alpine`，摘要 `sha256:160c9d77c84f…`），由 `infra/compose.yml` 提供

## 快速开始

```bash
npm install
npm run db:up            # 启动 db（55432）与 db-test（55433）
npm run dev:api          # http://127.0.0.1:3210/api/health
npm run dev:web          # http://127.0.0.1:5183/
```

页面展示平台状态、数据库可用性、数据库版本、往返耗时与检查时间；“重新检查”会重新请求 API，
不缓存上次结果。数据库不可用时页面显示降级状态与处理提示，不展示连接目标或原始错误。

## 命令

| 命令 | 作用 |
| --- | --- |
| `npm run check` | 严格类型检查（契约、API、前端、测试）、静态规则、单元测试、构建 |
| `npm run test:integration -- <场景>` | 启动隔离测试库，运行编译后 API 的真实集成场景（当前 `app-health`） |
| `npm run test:e2e -- <场景>` | 启动隔离测试库与两个运行实例，运行 Playwright 浏览器场景 |
| `npm run db:up` / `db:down` / `db:status` | 本机数据库启停与状态 |
| `npm run db:generate` | 由 `apps/api/src/database/schema.ts` 生成版本化迁移 SQL（`apps/api/drizzle/migrations/`） |
| `npm run db:migrate` / `db:migrate:test` | 对开发库 / 隔离测试库应用迁移（测试场景会自动执行） |
| `npm run dev:api` / `dev:web` | 本机开发运行 |

端口与连接通过环境变量覆盖：`API_PORT`（默认 3210）、`WEB_PORT`（默认 5183）、
`DB_PORT`（55432）、`TEST_DB_PORT`（55433），以及 `DB_HOST`、`DB_NAME`、`DB_USER`、`DB_PASSWORD`。
复制 `.env.example` 为 `.env` 后修改；`.env` 已被忽略。

## 前端技术栈

| 用途 | 选型 |
| --- | --- |
| 框架与构建 | Vue 3.5.47、Vite 8.4.2、TypeScript 5.9.3（`vue-tsc` 严格检查） |
| 路由 | `vue-router` 4.6.5（history 模式；`/` 运行状态，兜底 `/:pathMatch(.*)*` 404） |
| 状态 | `pinia` 4.1.0；运行状态集中在 `src/stores/health.ts`，视图只做展示 |
| 样式 | `tailwindcss` 4.3.5 + `@tailwindcss/vite`（CSS-first，无 `tailwind.config.js`），令牌与基础层在 `src/styles.css` |
| 组件 | `shadcn-vue` 2.9 的源码组件（`src/components/ui/`），运行时依赖 `reka-ui` 2.12.0、`class-variance-authority`、`clsx`、`tailwind-merge`、`lucide-vue-next`、`@vueuse/core`、`tw-animate-css` |

新增组件用 CLI 拷入源码，不把组件库当黑盒依赖：

```bash
cd apps/web && npx shadcn-vue@2.9.0 add <组件名>
```

当前只实现明亮主题：`src/styles.css` 不定义 `.dark` 令牌，`dark:` 工具类在本项目不生效。别名 `@/` 指向 `apps/web/src`。

## 接口约定

- 统一响应体：HTTP 状态码表达成败，响应体为 `{ ok: true, data, meta }` 或 `{ ok: false, error, meta }`；
  `meta.requestId` 同时写入响应头 `x-request-id`，便于把页面反馈与服务端日志对应。
- 类型来源：`packages/contracts`（仅类型）由 API 与前端共用；改动后运行 `npm run build:contracts`。
- 请求层：前端 `apps/web/src/api/client.ts` 用 `ofetch` 封装，统一解包 `data`、把传输/网关/业务失败
  收敛为 `ApiRequestError`，页面只处理这一种错误类型。
- 数据访问：`drizzle-orm` 0.45.4 + `pg` 8.23.1（node-postgres 连接池），表定义在
  `apps/api/src/database/schema.ts`，迁移由 `drizzle-kit` 0.31.11 生成并应用；当前 schema 尚无业务表，
  首张表随第一个业务切片落地，迁移目录已接通并纳入测试前置步骤。
- 服务端：`ApiEnvelopeInterceptor` 生成成功信封，`ApiExceptionFilter` 生成失败信封；错误消息为安全
  提示，不转发框架、SQL 或连接原文。

## 验证边界

- `app-health` 集成场景覆盖：真实测试库读取与版本比对、成功信封与 `x-request-id`、数据库不可用时的受控
  降级、重复请求结论一致、未知路由的 404 失败信封，以及响应与日志不含口令、连接目标或绝对路径。
- `app-health` 浏览器场景覆盖：页面在数据库可用与不可用两种状态下的真实展示与无泄漏。
- 本机 Playwright CDN 不可达时，可用已安装浏览器运行：`PLAYWRIGHT_CHANNEL=chrome npm run test:e2e -- app-health`；
  CI 或无本地浏览器环境需先执行 `npx playwright install chromium`。
- 未验证项：无业务交易、登录、商品设计与文件生成能力；真实商城、商品、字体、制版工具与移动设备验收
  按知识空间资料门槛推进。

## 数据与安全

- 本机数据库仅绑定 `127.0.0.1`；开发库使用命名卷 `db-data`，测试库使用临时文件系统，场景结束即移除。
- 应用不记录数据库口令、连接串或 SQL 原文；健康接口只返回受控字段。
- 本仓暂未建立 Git 远端；提交、推送与部署需用户另行授权。
