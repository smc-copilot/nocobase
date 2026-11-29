import { describe, expect, it } from 'vitest';

import { EnterpriseIdentityClientAuthorizationProvider } from '../../server/authorization.js';
import { EnterpriseIdentityClientProvider } from '../../server/providers/enterprise-identity-client.js';
import serviceProviders from '../../server/providers/index.js';
import routes from '../../server/routes/index.js';
import enterpriseIdentityClientPlugin from '../../server/index.js';

describe('@nocobase/app-plugin-enterprise-identity-client', () => {
  it('declares its server contributions', () => {
    expect(enterpriseIdentityClientPlugin).toMatchObject({
      packageName: '@nocobase/app-plugin-enterprise-identity-client',
      serviceProviders,
      routes,
    });
    expect(serviceProviders).toContain(EnterpriseIdentityClientProvider);
    expect(serviceProviders).toContain(
      EnterpriseIdentityClientAuthorizationProvider,
    );
    expect(enterpriseIdentityClientPlugin.database).toEqual({
      migrations: './database/migrations',
    });
  });
});
