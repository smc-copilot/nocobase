# AGENTS.md

Read the repository `AGENTS.md`, `.agents/rules/plugin-development.md`, and `packages/app/app-skills/skills/nocobase-app-plugin-development/SKILL.md` before changing this plugin.

This package is a NocoBase application plugin with a Server API and a Client console. It owns `identityHub*` tables. It does not import `@nocobase/app-plugin-casdoor-identity`. Do not register it into Portal or Meeting from this package. `pluginPolicy` stays `do-not-preinstall`.

Identity-sensitive packages (`@nocobase/app-server`, `@nocobase/app-client`, `@nocobase/db`, `@nocobase/i18n`, `@nocobase/service-provider`, `@nocobase/message-broker`, `@nocobase/app-plugin-message-broker`, and other `@nocobase/app-plugin-*`) stay in `peerDependencies`. Client value imports (`react`, `react-dom`, `react-router`, `lucide-react`, `@base-ui/react`, `@tanstack/react-table`, `class-variance-authority`, `cn`) stay in `peerDependencies`. `hono` and `zod` stay in `dependencies`. Lifecycle events go out through `messageBrokerServiceToken` as publisher `identity-hub`; the audit row keeps the stored action name.

Migrations are self-contained and immutable once merged. The migration `name` matches its filename. Routes live under `/api/identityHub` and declare `describeRoute()`.
