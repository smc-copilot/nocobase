# Enterprise Demo application

This application is the Enterprise Demo business app. Package name `@superice/app-enterprise-demo`. Catalog key `enterprise-demo`. Public base path `main`. Local ports: public proxy `13020`, backend `14020`, Vite `5190`.

It is copied from `@nocobase/app-template-smc-enterprise` and registers `@nocobase/app-plugin-enterprise-identity-client`. Do not register the Identity Hub admin plugin, Casdoor identity, or Agents here.

Copy `config.example.yml` to `config.yml` before a local start. The example database is PostgreSQL `nocobase_enterprise_demo` with a dedicated non-superuser login. `enterpriseIdentityClient` keeps secrets in `clientSecretRef` and `deploymentKeyRef`; do not commit `clientSecret` or `deploymentKey`. `identityHubUrl` points at Identity Center (`http://127.0.0.1:13010/main`), not at this app. The server code default remains sqlite only so an unconfigured process has a dialect; `start-dev.ps1` refuses that path.
