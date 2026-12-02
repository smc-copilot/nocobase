import { AdmissionPolicyService } from '../admission.js';
import { createEnvSecretResolver } from '../adapters/secret-resolver.js';
import type { AdapterDependencies } from '../adapters/types.js';
import { AdapterRegistry } from '../adapters/registry.js';
import type { HubRuntime } from '../runtime.js';
import { AppIdAliasService } from './app-aliases.js';
import { AppCatalogSyncService } from './app-catalog-sync.js';
import {
  AppRegistryService,
  DeploymentService,
  MembershipService,
} from './apps.js';
import { IdentityIamService } from './iam.js';
import { IdentityAuditLog } from './audit.js';
import { BrokerProvisioningService } from './broker.js';
import { ConflictQueue } from './conflicts.js';
import { IdentityLinkService } from './identities.js';
import { OidcFlowService } from './oidc-flow.js';
import { OidcPersonResolveService } from './oidc-resolve.js';
import { OrganizationService } from './organizations.js';
import { PersonService } from './persons.js';
import { DeploymentResolveService } from './resolve.js';
import { ProviderRegistry } from './providers.js';
import { ReleaseAdmissionService } from './release-admission.js';
import { IdentitySyncService } from './sync.js';

export interface IdentityHubServices {
  readonly runtime: HubRuntime;
  readonly audit: IdentityAuditLog;
  readonly conflicts: ConflictQueue;
  readonly persons: PersonService;
  readonly identities: IdentityLinkService;
  readonly providers: ProviderRegistry;
  readonly organizations: OrganizationService;
  readonly apps: AppRegistryService;
  readonly catalogSync: AppCatalogSyncService;
  readonly deployments: DeploymentService;
  readonly memberships: MembershipService;
  readonly admission: AdmissionPolicyService;
  readonly releaseAdmission: ReleaseAdmissionService;
  readonly adapters: AdapterRegistry;
  readonly sync: IdentitySyncService;
  readonly oidcPersons: OidcPersonResolveService;
  readonly oidcFlow: OidcFlowService;
  readonly resolve: DeploymentResolveService;
  readonly broker: BrokerProvisioningService;
  readonly aliases: AppIdAliasService;
  readonly iam: IdentityIamService;
}

export function createIdentityHubServices(
  runtime: HubRuntime,
  deps: AdapterDependencies = {},
): IdentityHubServices {
  const audit = new IdentityAuditLog(runtime);
  const conflicts = new ConflictQueue(runtime, audit);
  const providers = new ProviderRegistry(runtime, audit);
  const organizations = new OrganizationService(runtime, audit);
  const persons = new PersonService(runtime, audit, conflicts, organizations);
  const apps = new AppRegistryService(runtime, audit);
  const catalogSync = new AppCatalogSyncService(runtime, audit);
  const aliases = new AppIdAliasService(runtime, audit);
  const deployments = new DeploymentService(runtime, audit, apps);
  const memberships = new MembershipService(
    runtime,
    audit,
    persons,
    deployments,
  );
  const identities = new IdentityLinkService(runtime, audit, persons);
  const admission = new AdmissionPolicyService();
  const releaseAdmission = new ReleaseAdmissionService(runtime, audit);
  const adapters = new AdapterRegistry(providers, deps);
  const sync = new IdentitySyncService(
    runtime,
    adapters,
    providers,
    persons,
    identities,
    conflicts,
    audit,
  );
  const oidcPersons = new OidcPersonResolveService(
    runtime,
    providers,
    admission,
    audit,
  );
  const resolve = new DeploymentResolveService(
    runtime,
    identities,
    persons,
    deployments,
    memberships,
  );
  const broker = new BrokerProvisioningService(
    runtime,
    audit,
    persons,
    providers,
    identities,
    deployments,
    createEnvSecretResolver(),
  );
  const oidcFlow = new OidcFlowService(
    runtime,
    providers,
    createEnvSecretResolver(),
    oidcPersons,
    globalThis.fetch,
    audit,
  );
  return {
    runtime,
    audit,
    conflicts,
    persons,
    identities,
    providers,
    organizations,
    apps,
    catalogSync,
    deployments,
    memberships,
    admission,
    releaseAdmission,
    adapters,
    sync,
    oidcPersons,
    oidcFlow,
    resolve,
    broker,
    aliases,
    iam: new IdentityIamService(runtime, audit, apps, deployments, aliases),
  };
}
