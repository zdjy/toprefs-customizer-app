# 鼎裁商品设计平台 · 业务工程

T01 本机运行基线已完成；T02 已接通合成文字、浏览器轮廓画布与毫米尺寸 PNG/PDF 的技术检查。
运行状态页仍经 ofetch、NestJS、Drizzle 查询真实 PostgreSQL。尚无完整商品编辑、登录、云端保存或业务导出；
技术样例不代表真实商品或制版软件验收，后续按知识空间任务清单逐片实现。

需求、设计、技术方案与验证入口在知识空间 `../toprefs-customizer-workspace`，本仓只保留源码、
本页运行说明与 `AGENTS.md` 回指。

## 环境

- Node.js 22.23.3（`engines` 要求 >= 22.12）、npm 10.9.9
- Docker Desktop 可用（本机隔离数据库容器）
- PostgreSQL 18.7（镜像 `postgres:18-alpine`，摘要 `sha256:160c9d77c84f…`），由 `infra/compose.yml` 提供

## 快速开始

```bash
npm ci
npm run dev
```

在业务根目录执行。已装依赖且本机 Docker 引擎可用时，新 PowerShell 只需 `npm run dev`。等待“就绪”后打开终端给出的商品页（默认 http://127.0.0.1:5183/products），API 默认端口 3210。`dev:mock` 是兼容入口。模拟登录只使用本机虚构账号，支持保存与重新打开设计。

命令只启动持久开发库，构建模块，应用已登记的待执行迁移；商品库和私有目录全空时才导入 16 款。已有目录不重新发布。若目录不完整、数据库连接失败或端口不符，请先核对卷、端口与文件目录，不要清库。已有 Vite 实例时复用它，或在原窗口按 Ctrl+C 后重启。Ctrl+C 停止本次应用，保留开发库；需要停库时用 `npm run db:down -- db`。

## 配置与隔离

业务根目录配置从低到高：内置默认值 → 可选 `.env` → `.env.development`、`.env.test` 或 `.env.production` 之一 → 仅开发的可选 `.env.local` → 进程变量。模式由命令决定，`.env.example` 只作文档。个人覆盖不入库。生产构建拒绝模拟、练习目录和技术检查；本机命令拒绝非回环目标和 `DATABASE_URL`。

独立运行时为每套环境指定不同的 `COMPOSE_PROJECT_NAME`（以 `toprefs-customizer-` 开头）、端口和 `PRODUCT_STORAGE_DIR`（本仓 `.local-preview` 下的独立目录）。测试使用 `customizer_test`、临时文件和独立测试端口，已有测试容器时停止。测试前无需 `db:up`。`dev:api` / `dev:web` 可分开排障，不代办迁移和导入。

- 在入口目录运行 `npm run test:integration -- mall-mode` 或 `npm run test:e2e -- mall-mode`。其余场景见知识空间的测试说明和 harness/tasks/mall-mock/task.md。工作树共享 node_modules 时，安装前先核对链接并隔离依赖。

## 命令

| 命令 | 作用 |
| --- | --- |
| `npm run check` | 严格类型检查（契约、API、前端、测试）、静态规则、单元测试、构建 |
| `npm run test:integration -- <场景>` | 真实集成场景：`app-health` 启动隔离测试库；`text-output` 不用数据库，启动真实 API 与 worker |
| `npm run test:e2e -- <场景>` | 按场景启动隔离实例并运行 Playwright（`app-health` / `text-output`），不复用已有服务 |
| `npm run db:up` / `db:down` / `db:status` | 本机数据库启停与状态 |
| `npm run db:generate` | 由 `apps/api/src/database/schema.ts` 生成版本化迁移 SQL（`apps/api/drizzle/migrations/`） |
| `npm run db:migrate` / `db:migrate:test` | 对开发库 / 隔离测试库应用迁移（测试场景会自动执行） |
| `npm run dev` / `dev:mock` | 同一终端并行启动 API 与 Web，任一端退出即一起停止；默认启用本机模拟账号及数据库商品目录 |
| `npm run dev:api` / `dev:web` | 分开运行 API / 前端（各占一个终端） |

端口与连接通过环境变量覆盖：`API_PORT`（默认 3210）、`WEB_PORT`（默认 5183）、
`DB_PORT`（55432）、`TEST_DB_PORT`（55433），以及 `DB_HOST`、`DB_NAME`、`DB_USER`、`DB_PASSWORD`。
字段清单见 `.env.example`。

## 文字与尺寸技术检查

先在业务工程根运行 `npm run build`。仅在隔离的合成数据验证中，设置环境变量 `ENABLE_TECHNICAL_CHECKS=1` 后启动 API：

```powershell
# PowerShell；仅对此终端有效，验证后移除此变量
$env:ENABLE_TECHNICAL_CHECKS = '1'
npm run dev:api
# 停止后：Remove-Item Env:ENABLE_TECHNICAL_CHECKS
```

另一个终端运行 `npm run dev:web`，打开 `http://127.0.0.1:5183/technical/text-output`。
默认不开此 API；本页不连接数据库、不上传客户素材、不提供业务下载按钮。运行脚本读取进程环境变量；
本机覆盖仅供开发命令使用。

```bash
npm run test:integration -- text-output
# 本机已安装 Chrome 时；PowerShell 用 $env:PLAYWRIGHT_CHANNEL = 'chrome'
PLAYWRIGHT_CHANNEL=chrome npm run test:e2e -- text-output
```

共享轮廓与文档在 `packages/design-core`，生成进程在 `apps/worker`；样例字体和 OFL 许可在 `fixtures/fonts`。
检查通过不表示正式字体、真实商品、凹区域或制版软件已验收。权威技术契约见知识空间
`src/content/03-技术空间/01-架构设计/04-文字与尺寸技术闭环.md`。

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
  `apps/api/src/database/schema.ts`，迁移由 `drizzle-kit` 0.31.11 生成并应用；当前已登记控制检查、商品与设计迁移，
  场景测试会自动应用迁移。
- 服务端：`ApiEnvelopeInterceptor` 生成成功信封，`ApiExceptionFilter` 生成失败信封；错误消息为安全
  提示，不转发框架、SQL 或连接原文。

## 验证边界

- `app-health` 集成场景覆盖：真实测试库读取与版本比对、成功信封与 `x-request-id`、数据库不可用时的受控
  降级、重复请求结论一致、未知路由的 404 失败信封，以及响应与日志不含口令、连接目标或绝对路径。
- `app-health` 浏览器场景覆盖：页面在数据库可用与不可用两种状态下的真实展示与无泄漏。
- 本机 Playwright CDN 不可达时，可用已安装浏览器运行：`PLAYWRIGHT_CHANNEL=chrome npm run test:e2e -- app-health`；
  CI 或无本地浏览器环境需先执行 `npx playwright install chromium`。
- `text-output` 覆盖真实 PNG/PDF 文件、默认关闭、缺字/未知版本/额外字段/超量拒绝、旋转翻转、透明度、sRGB和前后端轮廓一致；只是技术样例，不是客户导出链路。
- 未验证项：完整登录、商品编辑、保存、ZIP、真实商城、商品、正式字体、制版工具与移动设备，按知识空间资料门槛推进。

## 数据与安全

- 本机数据库仅绑定 `127.0.0.1`；开发库使用命名卷 `db-data`，测试库使用临时文件系统，场景结束即移除。
- 应用不记录数据库口令、连接串或 SQL 原文；健康接口只返回受控字段。
- 本仓已配置项目自有 GitHub origin；提交、推送与部署仍需用户另行授权。
