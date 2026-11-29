import type { ClientServiceProviderConstructor } from '@nocobase/app-client/plugins';

import { EnterpriseIdentityClientServiceProvider } from './enterprise-identity-client.js';

export const serviceProviders: readonly ClientServiceProviderConstructor[] = [
  EnterpriseIdentityClientServiceProvider,
];

export default serviceProviders;
