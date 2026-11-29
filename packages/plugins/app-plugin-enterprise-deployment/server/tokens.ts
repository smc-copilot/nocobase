import {
  createServiceToken,
  type ServiceToken,
} from '@nocobase/service-provider';

import type { EnterpriseDeploymentAction } from './model.js';
import type { EnterpriseDeploymentService } from './services/enterprise-deployment.js';
import type { HubRegistryPort, ReleasesPort } from './services/ports.js';

const namespace = '@nocobase/app-plugin-enterprise-deployment';

export interface EnterpriseDeploymentAccess {
  allows(userId: string, action: EnterpriseDeploymentAction): Promise<boolean>;
}

/** Bound by the assembling application. Unbound, every caller is denied. */
export const enterpriseDeploymentAccessToken: ServiceToken<EnterpriseDeploymentAccess> =
  createServiceToken<EnterpriseDeploymentAccess>(`${namespace}/access`);

export const enterpriseDeploymentServiceToken: ServiceToken<EnterpriseDeploymentService> =
  createServiceToken<EnterpriseDeploymentService>(`${namespace}/service`);

export const releasesPortToken: ServiceToken<ReleasesPort> =
  createServiceToken<ReleasesPort>(`${namespace}/releases-port`);

export const hubRegistryPortToken: ServiceToken<HubRegistryPort> =
  createServiceToken<HubRegistryPort>(`${namespace}/hub-registry`);
