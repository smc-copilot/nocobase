# Identity Hub application

This application is the Identity Hub console. Package name `@superice/app-identity-hub`. Logical App ID `identity-hub`. Public base path `main`. Local ports: public proxy `13010`, backend `14010`, Vite `5180`.

Register `@nocobase/app-plugin-identity-hub` from `server/plugins.ts` and `client/plugins.ts`. Register `@nocobase/app-plugin-message-broker` from `server/plugins.ts`, add `MessageBrokerServiceProvider` in `server/app.ts`, and keep the `identity-hub` publisher binding in `server/config/message-broker.ts`. Production must not run the default no-op outbox publisher. Do not register Casdoor identity, Agents, or enterprise-app-portal here. Hub pages (`/persons` and the rest) come from the plugin. The application home route redirects to `/persons`.

`database/main/seeds/202611290001_identity_hub_admin.ts` upserts permission set `identity-hub-admin` with read and manage on every `identityHub.*` settings item that defines manage, and read on `identityHub.audit`. A later seed extends that set with the IAM settings items. It assigns that set to the `users.initialAdmin` user. It does not assign the set to `authenticated:*` or the inherited `member` role. `IdentityHubAuthorizationProvider` registers the settings items when the hub plugin boots.

Copy `config.example.yml` to `config.yml` before a local start. The example database is PostgreSQL `nocobase_identity` with a dedicated non-superuser login. Existing installs keep their current login role and must not be pointed at a second example database. The server code default remains sqlite only so an unconfigured process has a dialect; `start-dev.ps1` refuses that path.

Historical names `identity-center`, `@superice/app-identity-center`, `packages/apps/app-identity-center`, and `nocobase_identity_center` are migration inputs and history-query aliases only. They must not be registered as a second runnable App.
