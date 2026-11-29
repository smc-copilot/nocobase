import type { AppPluginProviderConstructor } from '@nocobase/app-server/plugins';

import { EnterpriseIdentityClientAuthorizationProvider } from '../authorization.js';
import { EnterpriseIdentityClientProvider } from './enterprise-identity-client.js';

export const serviceProviders: readonly AppPluginProviderConstructor[] = [
  EnterpriseIdentityClientProvider,
  EnterpriseIdentityClientAuthorizationProvider,
];

export default serviceProviders;
