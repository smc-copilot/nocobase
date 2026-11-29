# Enterprise Platform app install smoke

Generated: 2026-11-29T17:42:57.266Z. Branch `feat/v3-enterprise-platform-core`. HEAD at generation time `15f4d8e0960690d835b81ee683e705fcc0e4a662`. This SHA is the parent of the commit that adds the report when the report is committed immediately after it is written.

Command: `node scripts/install-smoke.mjs`.

An app result of PASS means the steps that ran did not fail. Read each AC column for coverage. NOT RUN was not executed. BLOCKED means Docker or `--dry-run` stopped the install before it started. This report does not treat BLOCKED as PASS.

## Docker

Docker is unavailable. The docker executable was not found on PATH.

Version command attempts: `docker`, `C:\Program Files\Docker\Docker\resources\bin\docker.exe`, `C:\Program Files\Docker\Docker\docker.exe`.

app-installer does not run on Windows (`PLATFORM_UNSUPPORTED` in `packages/tools/app-installer/src/lib/prechecks.ts`) because the release switch uses symbolic links. This smoke runs the installer inside the Ubuntu container.

## APP_BASE_PATH

The app-installer skill (`.agents/skills/nocobase-app-installer/SKILL.md`) says `APP_BASE_PATH` is compiled into the client at build time, defaults to `/main` when unset, and cannot be changed afterwards by editing `app.env`.

The application Dockerfiles (`packages/apps/app-identity-center/Dockerfile`, `packages/apps/app-enterprise-portal/Dockerfile`, and `packages/apps/app-meeting/Dockerfile`) say the client is not tied to a mount path. Their build stage refuses a `dist/` whose `nocobase.relocatable` is not true, and the runtime image sets `ENV APP_BASE_PATH=/main` so a container can override it with `-e APP_BASE_PATH=<path>`. That image starts `node dist/server/standalone.js` and does not run app-installer.

Current `@nocobase/app-installer` accepts `--base-path` and writes `APP_BASE_PATH` into `app.env`. A release with `nocobase.relocatable === true` can be mounted at another path. A release built before relocatable builds still runs only at the compiled path (`BASE_PATH_MISMATCH` in `packages/tools/app-installer/src/lib/mount-path.ts`). When `APP_BASE_PATH` is unset, the installer treats the server default as `/main` (`packages/tools/app-installer/src/lib/env-file.ts`).

This smoke probes `/main/api/healthz` and passes `--base-path /main` at install time. The skill text still describes the pre-relocatable client. The Dockerfiles and the current installer agree for a relocatable archive: the mount path is chosen when the process starts, and `/main` is the default.

## Acceptance

AC-APP-03: a clean Ubuntu host installs and starts from the artifact plus environment configuration. AC-APP-04: `/main/api/healthz` returns `ok === true`, and the install or upgrade document identifies the release and migrations. AC-APP-06: a failed upgrade leaves the previous healthy release running (installer exit 3). AC-APP-07: rollback uses only that app directory, and any other app that was healthy is still healthy afterwards.

| App               | Package                         | Result  | AC-APP-03 | AC-APP-04 | AC-APP-06 | AC-APP-07 |
| ----------------- | ------------------------------- | ------- | --------- | --------- | --------- | --------- |
| identity-center   | @superice/app-identity-center   | BLOCKED | NOT RUN   | NOT RUN   | NOT RUN   | NOT RUN   |
| enterprise-portal | @superice/app-enterprise-portal | BLOCKED | NOT RUN   | NOT RUN   | NOT RUN   | NOT RUN   |
| meeting           | @nocobase/app-meeting           | BLOCKED | NOT RUN   | NOT RUN   | NOT RUN   | NOT RUN   |

## identity-center

Result: BLOCKED. Package `@superice/app-identity-center` at `packages/apps/app-identity-center`.

The docker executable was not found on PATH.

Steps:

- node scripts/build-app-artifact.mjs --app identity-center --target linux-x64
- docker network create <run>
- docker run -d --name <pg> --network <run> postgres:16 with POSTGRES_USER, POSTGRES_DB, and POSTGRES_PASSWORD from an env file
- docker build -t nocobase-install-smoke:node24 FROM ubuntu:24.04 with the Node 24 linux tarball and global pm2
- docker run -d --name <app> --network <run> -p 127.0.0.1:<port>:13000 nocobase-install-smoke:node24
- npx --yes @nocobase/app-installer@beta install /srv/nocobase/identity-center --archive /archives/dist.tar.gz --base-path /main --dialect postgres --set database.connections.main.host=<pg> --set-from-env database.connections.main.password=INSTALL_SMOKE_DB_PASSWORD --host 0.0.0.0 --port 13000 --json
- Probe http://127.0.0.1:13000/main/api/healthz inside the container and the published host port. Expect ok === true.
- Repack the archive in the container with a later nocobase.builtAt and upgrade --yes --backup-done.
- Repack a release whose server entry throws, upgrade it, and expect installer exit 3 with health still ok (AC-APP-06).
- rollback --yes --no-restore --dir /srv/nocobase/identity-center, then probe the other apps (AC-APP-07).

Notes:

No local dist/package.json was read from a deployment archive.

No archive at packages/apps/app-identity-center/storage/exports/dist.tar.gz in this checkout.

## enterprise-portal

Result: BLOCKED. Package `@superice/app-enterprise-portal` at `packages/apps/app-enterprise-portal`.

The docker executable was not found on PATH.

Steps:

- node scripts/build-app-artifact.mjs --app enterprise-portal --target linux-x64
- docker network create <run>
- docker run -d --name <pg> --network <run> postgres:16 with POSTGRES_USER, POSTGRES_DB, and POSTGRES_PASSWORD from an env file
- docker build -t nocobase-install-smoke:node24 FROM ubuntu:24.04 with the Node 24 linux tarball and global pm2
- docker run -d --name <app> --network <run> -p 127.0.0.1:<port>:13000 nocobase-install-smoke:node24
- npx --yes @nocobase/app-installer@beta install /srv/nocobase/enterprise-portal --archive /archives/dist.tar.gz --base-path /main --dialect postgres --set database.connections.main.host=<pg> --set-from-env database.connections.main.password=INSTALL_SMOKE_DB_PASSWORD --host 0.0.0.0 --port 13000 --json
- Probe http://127.0.0.1:13000/main/api/healthz inside the container and the published host port. Expect ok === true.
- Repack the archive in the container with a later nocobase.builtAt and upgrade --yes --backup-done.
- Repack a release whose server entry throws, upgrade it, and expect installer exit 3 with health still ok (AC-APP-06).
- rollback --yes --no-restore --dir /srv/nocobase/enterprise-portal, then probe the other apps (AC-APP-07).

Notes:

Archive dist/package.json records nocobase.relocatable=true and nocobase.basePath=(absent).

## meeting

Result: BLOCKED. Package `@nocobase/app-meeting` at `packages/apps/app-meeting`.

The docker executable was not found on PATH.

Steps:

- node scripts/build-app-artifact.mjs --app meeting --target linux-x64
- docker network create <run>
- docker run -d --name <pg> --network <run> postgres:16 with POSTGRES_USER, POSTGRES_DB, and POSTGRES_PASSWORD from an env file
- docker build -t nocobase-install-smoke:node24 FROM ubuntu:24.04 with the Node 24 linux tarball and global pm2
- docker run -d --name <app> --network <run> -p 127.0.0.1:<port>:13000 nocobase-install-smoke:node24
- npx --yes @nocobase/app-installer@beta install /srv/nocobase/meeting --archive /archives/dist.tar.gz --base-path /main --dialect postgres --set database.connections.main.host=<pg> --set-from-env database.connections.main.password=INSTALL_SMOKE_DB_PASSWORD --host 0.0.0.0 --port 13000 --json
- Probe http://127.0.0.1:13000/main/api/healthz inside the container and the published host port. Expect ok === true.
- Repack the archive in the container with a later nocobase.builtAt and upgrade --yes --backup-done.
- Repack a release whose server entry throws, upgrade it, and expect installer exit 3 with health still ok (AC-APP-06).
- rollback --yes --no-restore --dir /srv/nocobase/meeting, then probe the other apps (AC-APP-07).

Notes:

Archive dist/package.json records nocobase.relocatable=true and nocobase.basePath=(absent).

## Summary

Overall: BLOCKED. Exit 0.
