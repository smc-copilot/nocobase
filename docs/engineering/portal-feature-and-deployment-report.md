# Enterprise Portal 功能清单与部署环境报告

生成时间：2026-03-14  
范围：`packages/apps/app-enterprise-portal`（App key `enterprise-portal`）  
依据：应用源码、`deployment/apps.json`、本地 `.env`（不含密钥）、本地健康检查

---

## 1. 应用概览

| 项          | 值                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------- |
| App key     | `enterprise-portal`                                                                                       |
| 包名        | `@superice/app-enterprise-portal`                                                                         |
| displayName | Enterprise App Portal                                                                                     |
| 版本        | `0.1.0-beta.0`                                                                                            |
| 模板        | `@nocobase/app-template-default` @ `1.0.0-beta.99`                                                        |
| 应用类型    | `business`，`releaseEligible: true`                                                                       |
| 部署档案名  | `portal`（目录标识字符串；`deployment/` 下无独立 compose/env 树）                                         |
| 定位        | 员工应用门户：Casdoor 授权卡片、启动入口、本地用户与身份绑定；本地账户在 NocoBase，应用访问权威在 Casdoor |

本地入口（当前本机已在跑）：`http://app.superic.com:13000/main/`  
健康检查：`http://127.0.0.1:13000/main/api/healthz` → `{"ok":true}`

---

## 2. 功能清单

### 2.1 员工侧（已登录）

| 功能                   | 路径 / 能力    | 说明                                                                |
| ---------------------- | -------------- | ------------------------------------------------------------------- |
| 门户首页               | `/`            | 展示 Casdoor 已授权应用卡片；启动应用；默认应用 / 自动启动偏好      |
| 站内信                 | `/inbox`       | 应用内通知收件箱                                                    |
| Octop Route Entry      | `/route-entry` | Route Ticket + `form_post` 入站（受 `PORTAL_ROUTING_ENABLED` 控制） |
| 登录 / 注册 / 找回密码 | `/login` 等    | 本地账号；配置齐全时登录页提供 Casdoor OIDC                         |
| 设备授权               | `/device`      | CLI 设备码登录（RFC 8628）                                          |

应用自有 `server/routes` 为空；门户 HTTP API 由插件 `@superice/app-plugin-enterprise-app-portal` 提供，前缀大致为 `/api/enterpriseAppPortal`：

- 员工：`GET /applications`、`POST /applications/:appCode/launch`、`GET|PUT /preferences`
- 管理：catalog、audit、Casdoor、agent grants、Weknora、route tickets 等

### 2.2 管理侧（System settings）

| 模块                          | 路径（在 `/settings` 下）                     | 能力摘要                                         |
| ----------------------------- | --------------------------------------------- | ------------------------------------------------ |
| 用户                          | `/users`                                      | 本地用户与权限相关管理                           |
| 身份绑定                      | `/identity-bindings`                          | Casdoor `employeeNo` 预览 / 提交绑定             |
| 角色 / 默认访问               | `/roles`、`/default-access`                   | 权限集与默认访问                                 |
| Casdoor 连接                  | `/portal-casdoor`                             | 连接测试；用户 / 组 / 应用列表                   |
| Casdoor 授权                  | `/portal-grants`                              | 应用授权管理                                     |
| Agent 授权                    | `/portal-agent-grants`、`/portal-agent-users` | 与 Octop 的员工安装 / 对账                       |
| Weknora                       | `/portal-weknora`                             | 实例配置、连通性、身份确认、禁用管理             |
| 应用目录                      | `/portal-catalog`                             | 管理员目录（目录 ≠ 授权）                        |
| 访问审计                      | `/portal-audit`                               | 访问审计事件（不含密钥）                         |
| Database Explorer             | `/database-explorer`                          | 只读库结构浏览                                   |
| 插件 / API Keys / 调度 / 通知 | 插件贡献页                                    | Foundation、API Keys、Scheduler、Notification 等 |

### 2.3 身份与集成能力

| 能力                  | 实现要点                                                                                                    |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| Casdoor OIDC          | Better Auth `genericOAuth`；需 `CASDOOR_ISSUER` + client；插件 `@nocobase/app-plugin-casdoor-identity`      |
| Identity Hub 关联     | `@nocobase/app-plugin-enterprise-identity-client`，`linkMode`：绑定 Hub person 到已有本地用户（不另建账号） |
| 门户准入              | 配置项 `IDENTITY_HUB_URL` + admission key（可未写入当前 `.env`）                                            |
| Octop / Route Tickets | 路由开关、Router Entry URL、host allowlist、短时 ticket                                                     |
| Weknora               | 管理 API 与实例生命周期                                                                                     |
| 访问源                | 生产意图：`managementApi`；README 隔离演示可用 `contractFixture` + `APP_SAMPLE_DATA`                        |

### 2.4 已注册插件（Server）

平台能力：concurrency、authentication、authorization、authz-default-access / sharing-rules / restriction-rules、database-explorer、users、api-keys、i18n、notification（+ in-app / providers）、file、scheduler、mail、foundation。

门户特有：`enterprise-identity-client`、`casdoor-identity`、`@superice/app-plugin-enterprise-app-portal`。

说明：Client 不注册 `casdoor-identity` / `enterprise-app-portal`（门户 UI 为应用自有页面）。`knowledge` / `web-push` / `template-print` 等依赖存在但未列入当前 `plugins.ts`。

### 2.5 数据层主题

- 方言意图：示例配置偏 SQLite；**本机实际**为 PostgreSQL。
- 应用迁移：设备码、mutation receipts 等；无业务 demo seed（隔离样例在插件 sample seed，需 `APP_SAMPLE_DATA`）。
- 插件表主题：catalog / prefs / audit、agent grants、route tickets、hub app id、Weknora instances。

---

## 3. 部署环境

### 3.1 工程目录与发布档案

| 项                 | 值                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| 源码路径           | `packages/apps/app-enterprise-portal`                                                          |
| 目录登记           | `deployment/apps.json` → `enterprise-portal`                                                   |
| Identity 目录镜像  | `deployment/identity-app-catalog.json`（同 key / package / `deploymentProfile: portal`）       |
| `deployment/` 内容 | 仅 apps 目录 JSON；**无**名为 portal 的 compose/env 覆盖目录                                   |
| 制品               | `pnpm build --tar` → `storage/exports/dist.tar.gz`；自带 `Dockerfile`（EXPOSE 13000，healthz） |
| 集成分支约定       | `develop/v3.0.2`（见 `docs/engineering/`）                                                     |

同仓关联应用（互不 import，经目录 / IdP / Hub 协作）：

- `identity-hub`（system）
- `meeting`（business）
- `enterprise-demo`（demo，`releaseEligible: false`）

### 3.2 本机开发运行环境（当前 `.env`，密钥已省略）

| 类别             | 配置                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| 环境             | `APP_ENV=development`                                                                                              |
| 入口             | `APP_PUBLIC_ORIGIN=http://app.superic.com:13000`，base path `/main`，API `/api/`                                   |
| Auth URL         | `BETTER_AUTH_URL=http://app.superic.com:13000/main/api/auth`                                                       |
| 端口             | Hono `13000`；Vite 开发 `5173`（用户入口走 Hono，不直接用 Vite）                                                   |
| 数据库           | Postgres `192.168.99.161:5432`，库名 `nocobase3`，用户 `postgres`                                                  |
| Redis            | 当前 `.env` 未配置                                                                                                 |
| Casdoor          | `http://192.168.99.160:8000`，组织 `smartcore`，client/audience `nocobase-portal-…`                                |
| Octop            | allowlist `192.168.99.170,ai.superic.com,copilot.superic.com`；允许 HTTP；多机用户名占位                           |
| 路由             | `PORTAL_ROUTING_ENABLED=true`；`PORTAL_ROUTER_ENTRY_URL=http://127.0.0.1:9080/api/entry`；issuer/audience/TTL 已设 |
| Identity Hub URL | 当前 `.env` **未设置**（能力在代码配置中声明）                                                                     |

启动规范：仅用 `start-dev.cmd` / `pnpm dev:one`（先 Vite 就绪，再后端 healthz）；清掉父 shell 注入的 `DB_*` / `PROXY_TARGET_URL` 等。

### 3.3 生产 / 打包约定（文档级）

- 运行时提供 `/app/config.yml` + `/app/storage`；`APP_BASE_PATH` 可重挂载；`APP_PUBLIC_ORIGIN` 不含 base path。
- Docker 默认：`APP_SERVER_HOST=0.0.0.0`、`APP_SERVER_PORT=13000`、`APP_CONFIG_FILE=/app/config.yml`。
- 工程约定生产用 PostgreSQL；SQLite 仅本地/示例。
- 验收文档曾记录空库 `db apply` 目标 `nb_t2_portal_empty` @ `192.168.99.161:5432`（历史验收环境，不一定等于当前开发库名）。

---

## 4. 架构关系（简图）

```text
Browser ──► Portal :13000/main
              │
              ├─ local users / session (NocoBase)
              ├─ Casdoor OIDC / grants ──► Casdoor :8000
              ├─ Identity Hub (linkMode, optional admission)
              ├─ catalog launch ──► Meeting / 其他业务应用
              └─ Octop Route Tickets / Weknora / Agent grants
```

原则：业务应用之间不互相 import；跨应用身份与成员关系走 Identity Hub / Casdoor / 目录登记。

---

## 5. 当前运行快照

| 检查项                  | 状态                                                |
| ----------------------- | --------------------------------------------------- |
| `GET /main/api/healthz` | 200，`ok: true`                                     |
| 推荐打开                | `http://app.superic.com:13000/main/`                |
| 启动方式                | `packages/apps/app-enterprise-portal/start-dev.cmd` |

---

## 6. 材料来源

- `packages/apps/app-enterprise-portal/package.json`、`client/routes.ts`、`server/plugins.ts`、`client/plugins.ts`、`README.MD`
- `packages/apps/app-enterprise-portal/.agents/rules/local-dev-start.md`、`build-and-deploy.md`
- `packages/plugins/app-plugin-enterprise-app-portal`（门户 API）
- `deployment/apps.json`、`deployment/identity-app-catalog.json`
- 本机 `packages/apps/app-enterprise-portal/.env`（脱敏）
- `docs/engineering/application-architecture.md` 及相关验收笔记
