import {
  createServiceToken,
  type ServiceToken,
} from '@nocobase/service-provider';

import type { EnterpriseIdentityClientService } from './services/enterprise-identity-client.js';

export const enterpriseIdentityClientServiceToken: ServiceToken<EnterpriseIdentityClientService> =
  createServiceToken<EnterpriseIdentityClientService>(
    '@nocobase/app-plugin-enterprise-identity-client/service',
  );
