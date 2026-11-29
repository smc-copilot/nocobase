# Local development start (Enterprise Demo)

Read this before starting or restarting this application on a developer machine.

This is an instance of the repository-wide agent rule `.cursor/rules/agent-scripts-and-ops.mdc`: every start/restart/one-click script the agent writes must encode known order, env hygiene, and readiness checks.

## Required entry

Use only:

- `start-dev.cmd` in this application root, or
- `pnpm dev:one` (runs `scripts/start-dev.ps1`)

Do not start Enterprise Demo from an agent shell with bare `pnpm dev` / `nocobase dev` on Windows when that path has already shown a Vite readiness hang.

## Required order

`scripts/start-dev.ps1` must keep this order:

1. Stop previous Enterprise Demo / Enterprise Demo proxy node processes and free only ports 13020, 14020 and 5190 when those processes own them. Leave Meeting (13000/14001/5173) and Identity Center (13010/14010/5180) running.
2. Clear parent-shell overrides that would replace `.env` or `config.yml` (`DB_DIALECT`, `DB_STORAGE`, other `DB_*`, `PROXY_TARGET_URL`, `DEBUG`).
3. Import `packages/apps/app-enterprise-demo/.env` when that file exists, then set the ports and base path below so they win.
4. Refuse to start when `config.yml` is missing and `DB_DIALECT` is unset, so the sqlite code default cannot replace PostgreSQL database `nocobase_enterprise_demo`.
5. Start Vite and wait until `http://127.0.0.1:5190/main/` answers.
6. Start the application server and wait until `http://127.0.0.1:14020/main/api/healthz` returns ok.
7. Start the public entry proxy (`13020` → backend) and wait until the public healthz answers.
8. Print the `Local:` URL from the successful public entry: `http://127.0.0.1:13020/main/`.

## Why

On this Windows workspace, starting Vite concurrently with the Hono server under `nocobase dev` has repeatedly left Vite unbound for 120 seconds; the supervisor then stops the stack. Vite alone becomes ready in about one second. Cursor agent shells have also injected `DB_DIALECT=sqlite` / `DB_STORAGE=:memory:`, which override an application `.env` and silently drop Postgres.

## Failure handling

If startup fails, fix `scripts/start-dev.ps1` or stop and ask. Do not invent a third unofficial launch path that reintroduces concurrent Vite start or polluted `DB_*` env.
