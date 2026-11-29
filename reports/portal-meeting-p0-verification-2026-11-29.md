# Portal / Meeting P0 verification — 2026-11-29

WS4 build evidence for PUB-01 artifacts. Built on branch `feat/v3-portal-meeting-release` at `b5fe025c28167aea3d9ee19f0821bb79ae269753`, host Node `v24.14.1`, pnpm `11.11.0`, Windows `win32` / `AMD64`. Each build shell cleared `DB_*`, `PROXY_TARGET_URL`, `DEBUG`, and `APP_CONFIG_FILE` before the command. Every build printed `DB_DIALECT=[]`. Both apps then reported production database drivers `sqlite, postgres` because those drivers are production dependencies, with no sqlite dialect override injected.

The working tree was dirty when these commands ran. The digests below are builds of that tree, including uncommitted Portal, Meeting-related identity client, and workspace changes. They are not a clean build of commit `b5fe025c` alone.

Parallel linux builds raced on shared workspace `dist/` directories. The first Meeting attempt failed with `EPERM` while deleting `packages/app/app-client/dist`. The first Portal attempt then failed with `Missing ..\..\libs\db\dist` because the Meeting retry cleaned `@nocobase/db` during Portal package generation. Sequential reruns of the same commands passed. Nothing in the requested win32 or linux-x64 scope was skipped.

After the win32 builds, each app's on-disk `dist/` is the current-platform tree. The linux delivery artifact is `storage/exports/dist.tar.gz`, whose SHA-256 was unchanged by the later win32 builds. Ship the tar, not the workspace `dist/` left behind.

## PUB-01 Artifacts

| App     | Key                 | Package                           | Version        | Artifact                                                          |
| ------- | ------------------- | --------------------------------- | -------------- | ----------------------------------------------------------------- |
| Meeting | `meeting`           | `@nocobase/app-meeting`           | `0.1.0-beta.0` | `packages/apps/app-meeting/storage/exports/dist.tar.gz`           |
| Portal  | `enterprise-portal` | `@superice/app-enterprise-portal` | `0.1.0-beta.0` | `packages/apps/app-enterprise-portal/storage/exports/dist.tar.gz` |

| App     | SHA-256                                                            | Bytes    | Packed size (build log) | Entries | `nocobase.buildTarget` inside the tar         |
| ------- | ------------------------------------------------------------------ | -------- | ----------------------- | ------- | --------------------------------------------- |
| Meeting | `632c4db1cd999ec49e965b2a89f31ec40673cb6f41e858c0c5b08074c4cdb1c6` | 21277221 | 20.3 MB                 | 26429   | `linux` / `x64` / `glibc` / Node 24 / ABI 137 |
| Portal  | `5f5134b6959d52d1e01e81b0e45b1c341b57cc7a125a35ed2635f949938f48f2` | 72985567 | 69.6 MB                 | 37307   | `linux` / `x64` / `glibc` / Node 24 / ABI 137 |

Both archives contain `dist/variables.json`, `dist/package.json`, `dist/cli/index.js`, `dist/server/standalone.js`, `config.example.yml`, `Dockerfile`, and `Dockerfile.dockerignore`. `dist/package.json` records `nocobase.relocatable: true`. PostgreSQL is present: `dist/node_modules/pg/package.json` is in both archives, and Portal's generated manifest also vendors `@nocobase/db-postgres`. The only `better-sqlite3` native file in each archive is `dist/node_modules/better-sqlite3/prebuilds/linux-x64.node`. Portal also contains `sqlite-vec-linux-x64` and `@napi-rs/canvas-linux-x64-gnu` after the linux retarget.

Archive listing scan, full `tar -tzf` member list for each file:

| Check                                         | Meeting | Portal  |
| --------------------------------------------- | ------- | ------- |
| `dist/variables.json`                         | present | present |
| paths matching `.env` or `.env.*`             | 0       | 0       |
| paths ending in `config.yml` or `config.yaml` | 0       | 0       |
| paths containing `storage/`                   | 0       | 0       |
| `*.sqlite`, `*.sqlite-wal`, `*.sqlite-shm`    | 0       | 0       |
| paths containing `/uploads/`                  | 0       | 0       |

`config.example.yml` is the example contract and is expected. No application `config.yml` is in either archive.

## Build commands

| Command                                                               | cwd                                   | Exit | Result                                                                                                                                                                                                       |
| --------------------------------------------------------------------- | ------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm exec nocobase build --target linux-x64 --node-version 24 --tar` | `packages/apps/app-meeting`           | 1    | FAIL. Parallel with Portal. `EPERM` deleting `packages/app/app-client/dist`. Elapsed about 101s. Started 2026-11-29T20:46:13+08:00.                                                                          |
| `node scripts/build.mjs --target linux-x64 --node-version 24 --tar`   | `packages/apps/app-enterprise-portal` | 1    | FAIL. Client and `dist/variables.json` were produced, then server package generation failed: `Missing ..\..\libs\db\dist`. Elapsed about 597s. Started 2026-11-29T20:46:14+08:00.                            |
| `pnpm exec nocobase build --target linux-x64 --node-version 24 --tar` | `packages/apps/app-meeting`           | 0    | PASS. Packed `storage\exports\dist.tar.gz` (20.3 MB). Retarget log: `linux-x64 (Node 24, ABI 137)`. Elapsed 451560ms. Started 2026-11-29T20:55:42+08:00.                                                     |
| `node scripts/build.mjs --target linux-x64 --node-version 24 --tar`   | `packages/apps/app-enterprise-portal` | 0    | PASS. Packed `storage\exports\dist.tar.gz` (69.6 MB). Retarget log: `linux-x64 (Node 24, ABI 137)`, including canvas and sqlite-vec linux replacements. Elapsed 540497ms. Started 2026-11-29T21:03:33+08:00. |
| `pnpm exec nocobase build`                                            | `packages/apps/app-meeting`           | 0    | PASS. Current-platform dist. `nocobase.buildTarget` `win32` / `x64` / Node 24 / ABI 137. `dist/variables.json` present. Linux tar SHA-256 unchanged. Elapsed 423467ms. Started 2026-11-29T21:12:58+08:00.    |
| `node scripts/build.mjs`                                              | `packages/apps/app-enterprise-portal` | 0    | PASS. Current-platform dist. `nocobase.buildTarget` `win32` / `x64` / Node 24 / ABI 137. `dist/variables.json` present. Linux tar SHA-256 unchanged. Elapsed 478881ms. Started 2026-11-29T21:20:14+08:00.    |

Portal's `package.json` `build` script is `node scripts/build.mjs`. That script inserts `build` and forwards the remaining arguments to the app CLI, so `--target`, `--node-version`, and `--tar` reach the same build used by `nocobase build`. The linux retarget lines above are the evidence those flags were applied.

On win32, `libc` in `nocobase.buildTarget` is the documented compatibility placeholder (`glibc`), not a claim that the local dist is a Linux build. The linux archives record `platform: linux` and `arch: x64`.

No step is BLOCKED. Both linux-x64 `--tar` archives and both current-platform `dist/` builds succeeded on the sequential rerun.

## PUB-01 / PUB-02 local runtime (isolated PG)

Three PostgreSQL databases already existed on `192.168.99.164:5432` and were reused: `nocobase_p0_identity`, `nocobase_p0_portal`, `nocobase_p0_meeting`. Local `127.0.0.1:5432` is not listening. Parent-shell `DB_*` overrides were cleared before each start.

The win32 `dist/server/standalone.js` for Meeting failed immediately with `ERR_MODULE_NOT_FOUND` for `@nocobase/audit` from `@nocobase/app-plugin-api-keys`. `pnpm start` in the source tree reports the same missing-module as `Missing dist/server/standalone.js`. Identity Center has no `dist/` in this checkout. Local runtime therefore used production-shaped source servers (`pnpm exec tsx server/standalone.ts`, `NODE_ENV=production`, Vite not started), not installer/PM2 archives.

| App             | Database               | Port  | Healthz                              | Entry `/main/`                                       |
| --------------- | ---------------------- | ----- | ------------------------------------ | ---------------------------------------------------- |
| Identity Center | `nocobase_p0_identity` | 13110 | 200 `{"ok":true,"basePath":"/main"}` | 500 (no client dist; expected for source-only start) |
| Meeting         | `nocobase_p0_meeting`  | 13120 | 200                                  | 200 HTML                                             |
| Portal          | `nocobase_p0_portal`   | 13130 | 200                                  | 200 HTML                                             |

Entry URLs: `http://127.0.0.1:13110/main/`, `http://127.0.0.1:13120/main/`, `http://127.0.0.1:13130/main/`. Port 13000 stayed occupied by an unrelated listener (PID 58652) and was not killed. An existing Identity Center stack on 13010/14010 was left running.

## PUB-03 Identity Center catalog and deployments

`node scripts/export-identity-app-catalog.mjs` wrote `deployment/identity-app-catalog.json` with `sourceCommit=b5fe025c28167aea3d9ee19f0821bb79ae269753` and apps `enterprise-demo`, `enterprise-portal`, `identity-center`, `meeting`.

Admin sign-in on 13110 succeeded with `INITIAL_ADMIN_PASSWORD` from `packages/apps/app-identity-center/.env` (`IdentityAdmin!2026`). `POST /api/identityHub/appCatalog/sync` returned `created: ["enterprise-demo","enterprise-portal","identity-center","meeting"]`, `conflicts: []`. Synced apps defaulted to `disabled`. `PATCH` set `meeting` and `enterprise-portal` to `active`. `POST` created `meeting-local` and `portal-local` (`environment: local`, `status: active`). Deployment keys and Hub membership grants were not created.

Identity Center on 13110 was stopped and restarted against the same database. After restart, healthz was 200; apps remained `meeting:active`, `enterprise-portal:active`; deployments remained `meeting-local` and `portal-local`.

## PUB-04 Control / adopt

Not exercised as a running Control instance. The Control template registers `@nocobase/app-plugin-enterprise-deployment`; confirmed adopt stays `needsReview` and does not claim Host/Releases management. No Host field G2, OCI, or production cutover. These instances are independent and unmanaged.

## PUB-05 same-person access / identity smoke

Casdoor discovery `http://ai.superic.com:8000/.well-known/openid-configuration` returned 200. Meeting and Portal `GET /api/identityClient/me` returned 401 `AUTHENTICATION_REQUIRED` without a session (route is mounted). Portal `GET /main/identity/login` returned 200 HTML. Browser OIDC login, explicit linkMode bind, Meeting list, and Casdoor Portal directory authorization were not driven in a browser, so PUB-05 is BLOCKED (not simulated). Meeting/Portal local admin passwords on the P0 databases did not match `admin123`; those apps were not signed in for a business-list smoke.

## Out of scope (this round)

Production/remote install, migration, or cutover. M4 session revoke/outbox, M5 aggregate UI, full adopt, OCI/Host G2, G3 backup drill. Portal local-user data migration. Casdoor business-authorization regression (directory list / negatives) not retested.

## 内部说明

两次并行构建互相清掉了 workspace 包的 `dist/`，第一次 Meeting 与 Portal 的 linux 构建因此失败；改为先后执行后，四个命令均通过。当前工作区里的 `dist/` 已是 win32，linux 交付物只以各自的 `storage/exports/dist.tar.gz` 为准，且 win32 构建后摘要未变。工作区有未提交改动，摘要不能当作干净提交 `b5fe025c` 的制品。

本机 win32 `dist` 因缺 `@nocobase/audit` 无法直接 `node dist/server/standalone.js`；三库隔离运行改用源码 standalone、独立端口 13110/13120/13130。Hub 同步与启用、本地 deployment 创建、Identity Center 重启保留均已实测。浏览器统一身份绑定与同人双 App 业务权限记 BLOCKED。
