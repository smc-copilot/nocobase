import {
  authenticationToken,
  userAdministrationServiceToken,
} from '@nocobase/app-plugin-authentication/server';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import { databaseManagerToken } from '@nocobase/db';
import { ServiceProvider } from '@nocobase/service-provider';

import { resolveEnterpriseIdentityConfig } from '../config.js';
import { EnterpriseIdentityClientService } from '../services/enterprise-identity-client.js';
import { createAuthAccounts } from '../services/auth-accounts.js';
import { enterpriseIdentityClientServiceToken } from '../tokens.js';

export class EnterpriseIdentityClientProvider extends ServiceProvider<AppPluginApplication> {
  public readonly name: string =
    '@nocobase/app-plugin-enterprise-identity-client';

  public override register(): void {
    const { container } = this.app;
    container.singleton(enterpriseIdentityClientServiceToken, (resolver) => {
      return new EnterpriseIdentityClientService({
        database: () => resolver.resolve(databaseManagerToken),
        accounts: () =>
          createAuthAccounts(
            resolver.resolve(authenticationToken),
            resolver.resolve(userAdministrationServiceToken),
          ),
        config: () =>
          resolveEnterpriseIdentityConfig(
            this.app.config.get('enterpriseIdentityClient') ?? {},
          ),
        publicBasePath: () => this.app.publicBasePath ?? '',
      });
    });
  }
}
