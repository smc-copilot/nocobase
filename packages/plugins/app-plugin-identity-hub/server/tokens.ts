import {
  createServiceToken,
  type ServiceToken,
} from '@nocobase/service-provider';

import type { AdapterRegistry } from './adapters/registry.js';
import type { AdmissionPolicyService } from './admission.js';
import type { OutboxPublisher } from './outbox.js';
import type { AppCatalogSyncService } from './services/app-catalog-sync.js';
import type {
  AppRegistryService,
  DeploymentService,
  MembershipService,
} from './services/apps.js';
import type { IdentityAuditLog } from './services/audit.js';
import type { BrokerProvisioningService } from './services/broker.js';
import type { ConflictQueue } from './services/conflicts.js';
import type { IdentityLinkService } from './services/identities.js';
import type { OrganizationService } from './services/organizations.js';
import type { PersonService } from './services/persons.js';
import type { ProviderRegistry } from './services/providers.js';
import type { OidcFlowService } from './services/oidc-flow.js';
import type { OidcPersonResolveService } from './services/oidc-resolve.js';
import type { ReleaseAdmissionService } from './services/release-admission.js';
import type { AppIdAliasService } from './services/app-aliases.js';
import type { IdentityIamService } from './services/iam.js';
import type { DeploymentResolveService } from './services/resolve.js';
import type { IdentitySyncService } from './services/sync.js';
import type { ControlBridgeAuthenticator } from './control-bridge.js';

const namespace = '@nocobase/app-plugin-identity-hub';

export const personServiceToken: ServiceToken<PersonService> =
  createServiceToken<PersonService>(`${namespace}/person`);

export const identityLinkServiceToken: ServiceToken<IdentityLinkService> =
  createServiceToken<IdentityLinkService>(`${namespace}/identity-link`);

export const providerRegistryToken: ServiceToken<ProviderRegistry> =
  createServiceToken<ProviderRegistry>(`${namespace}/providers`);

export const organizationServiceToken: ServiceToken<OrganizationService> =
  createServiceToken<OrganizationService>(`${namespace}/organization`);

export const appRegistryServiceToken: ServiceToken<AppRegistryService> =
  createServiceToken<AppRegistryService>(`${namespace}/apps`);

export const appCatalogSyncServiceToken: ServiceToken<AppCatalogSyncService> =
  createServiceToken<AppCatalogSyncService>(`${namespace}/app-catalog-sync`);

export const deploymentServiceToken: ServiceToken<DeploymentService> =
  createServiceToken<DeploymentService>(`${namespace}/deployments`);

export const membershipServiceToken: ServiceToken<MembershipService> =
  createServiceToken<MembershipService>(`${namespace}/membership`);

export const identityAuditLogToken: ServiceToken<IdentityAuditLog> =
  createServiceToken<IdentityAuditLog>(`${namespace}/audit`);

export const conflictQueueToken: ServiceToken<ConflictQueue> =
  createServiceToken<ConflictQueue>(`${namespace}/conflicts`);

export const admissionPolicyToken: ServiceToken<AdmissionPolicyService> =
  createServiceToken<AdmissionPolicyService>(`${namespace}/admission`);

export const releaseAdmissionServiceToken: ServiceToken<ReleaseAdmissionService> =
  createServiceToken<ReleaseAdmissionService>(`${namespace}/release-admission`);

export const outboxPublisherToken: ServiceToken<OutboxPublisher> =
  createServiceToken<OutboxPublisher>(`${namespace}/outbox`);

export const adapterRegistryToken: ServiceToken<AdapterRegistry> =
  createServiceToken<AdapterRegistry>(`${namespace}/adapters`);

export const identitySyncServiceToken: ServiceToken<IdentitySyncService> =
  createServiceToken<IdentitySyncService>(`${namespace}/sync`);

export const oidcFlowServiceToken: ServiceToken<OidcFlowService> =
  createServiceToken<OidcFlowService>(`${namespace}/oidc-flow`);

export const oidcPersonResolveServiceToken: ServiceToken<OidcPersonResolveService> =
  createServiceToken<OidcPersonResolveService>(
    `${namespace}/oidc-person-resolve`,
  );

export const deploymentResolveServiceToken: ServiceToken<DeploymentResolveService> =
  createServiceToken<DeploymentResolveService>(
    `${namespace}/deployment-resolve`,
  );

export const brokerProvisioningServiceToken: ServiceToken<BrokerProvisioningService> =
  createServiceToken<BrokerProvisioningService>(`${namespace}/broker`);

export const controlBridgeAuthenticatorToken: ServiceToken<ControlBridgeAuthenticator> =
  createServiceToken<ControlBridgeAuthenticator>(`${namespace}/control-bridge`);

export const identityIamServiceToken: ServiceToken<IdentityIamService> =
  createServiceToken<IdentityIamService>(`${namespace}/iam`);

export const appIdAliasServiceToken: ServiceToken<AppIdAliasService> =
  createServiceToken<AppIdAliasService>(`${namespace}/app-id-aliases`);
