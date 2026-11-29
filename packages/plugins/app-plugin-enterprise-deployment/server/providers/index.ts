import type { AppPluginProviderConstructor } from '@nocobase/app-server/plugins';

import { EnterpriseDeploymentAuthorizationProvider } from '../authorization.js';
import { EnterpriseDeploymentProvider } from './enterprise-deployment.js';

export const serviceProviders: readonly AppPluginProviderConstructor[] = [
  EnterpriseDeploymentProvider,
  EnterpriseDeploymentAuthorizationProvider,
];

export default serviceProviders;
