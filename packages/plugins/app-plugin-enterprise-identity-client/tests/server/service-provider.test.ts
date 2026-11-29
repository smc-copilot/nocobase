import { ServiceContainer } from '@nocobase/service-provider';
import { describe, expect, it } from 'vitest';

import { EnterpriseIdentityClientProvider } from '../../server/providers/enterprise-identity-client.js';
import { EnterpriseIdentityClientService } from '../../server/services/enterprise-identity-client.js';
import { enterpriseIdentityClientServiceToken } from '../../server/tokens.js';

describe('@nocobase/app-plugin-enterprise-identity-client', () => {
  it('registers its service as a lazy singleton', () => {
    const container = new ServiceContainer();
    const provider = new EnterpriseIdentityClientProvider({
      container,
      publicBasePath: '',
      config: { get: () => ({}) },
    } as never);

    expect(provider.name).toBe(
      '@nocobase/app-plugin-enterprise-identity-client',
    );
    expect(
      container.resolveIfCreated(enterpriseIdentityClientServiceToken),
    ).toBeUndefined();

    provider.register();

    const service = container.resolve(enterpriseIdentityClientServiceToken);
    expect(service).toBeInstanceOf(EnterpriseIdentityClientService);
    expect(container.resolve(enterpriseIdentityClientServiceToken)).toBe(
      service,
    );
  });
});
