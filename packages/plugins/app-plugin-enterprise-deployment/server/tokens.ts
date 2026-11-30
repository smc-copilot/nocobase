import {
  createServiceToken,
  type ServiceToken,
} from '@nocobase/service-provider';

import type { EnterpriseDeploymentAction } from './model.js';
import type { EnterpriseDeploymentService } from './services/enterprise-deployment.js';
import type { DeploymentExecutor } from './services/executor.js';
import type { HubSyncOutbox } from './services/outbox.js';
import type { HubRegistryPort, ReleasesPort } from './services/ports.js';
import type { DeploymentWorker } from './services/worker.js';

const namespace = '@nocobase/app-plugin-enterprise-deployment';

/** A permission check against one caller and, when known, one binding. */
export interface EnterpriseDeploymentAccessRequest {
  readonly userId: string;
  readonly action: EnterpriseDeploymentAction;
  readonly bindingId?: string;
  readonly appId?: string;
  readonly environmentId?: string;
}

export interface EnterpriseDeploymentAccess {
  allows(input: EnterpriseDeploymentAccessRequest): Promise<boolean>;
  /**
   * Bindings the caller may see. `'all'` is every binding. Omit the method
   * only when the list is not filtered.
   */
  visibleBindingIds?(userId: string): Promise<string[] | 'all'>;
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

export const enterpriseDeploymentExecutorToken: ServiceToken<DeploymentExecutor> =
  createServiceToken<DeploymentExecutor>(`${namespace}/executor`);

export const enterpriseDeploymentWorkerToken: ServiceToken<DeploymentWorker> =
  createServiceToken<DeploymentWorker>(`${namespace}/worker`);

export const enterpriseDeploymentOutboxToken: ServiceToken<HubSyncOutbox> =
  createServiceToken<HubSyncOutbox>(`${namespace}/outbox`);
