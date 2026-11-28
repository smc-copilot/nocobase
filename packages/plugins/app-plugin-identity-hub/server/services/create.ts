import { AdmissionPolicyService } from '../admission.js';
import { createEnvSecretResolver } from '../adapters/secret-resolver.js';
import type { AdapterDependencies } from '../adapters/types.js';
import { AdapterRegistry } from '../adapters/registry.js';
import type { HubRuntime } from '../runtime.js';
import { AppRegistryService, MembershipService } from './apps.js';
import { IdentityAuditLog } from './audit.js';
import { ConflictQueue } from './conflicts.js';
import { IdentityLinkService } from './identities.js';
import { OidcFlowService } from './oidc-flow.js';
import { OidcPersonResolveService } from './oidc-resolve.js';
import { OrganizationService } from './organizations.js';
import { PersonService } from './persons.js';
import { ProviderRegistry } from './providers.js';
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
  readonly memberships: MembershipService;
  readonly admission: AdmissionPolicyService;
  readonly adapters: AdapterRegistry;
  readonly sync: IdentitySyncService;
  readonly oidcPersons: OidcPersonResolveService;
  readonly oidcFlow: OidcFlowService;
}

export function createIdentityHubServices(
  runtime: HubRuntime,
  deps: AdapterDependencies = {},
): IdentityHubServices {
  const audit = new IdentityAuditLog(runtime);
  const conflicts = new ConflictQueue(runtime, audit);
  const persons = new PersonService(runtime, audit, conflicts);
  const providers = new ProviderRegistry(runtime, audit);
  const organizations = new OrganizationService(runtime, audit);
  const apps = new AppRegistryService(runtime, audit);
  const memberships = new MembershipService(runtime, audit, persons, apps);
  const identities = new IdentityLinkService(runtime, audit, persons);
  const admission = new AdmissionPolicyService();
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
    memberships,
    admission,
    adapters,
    sync,
    oidcPersons,
    oidcFlow,
  };
}
