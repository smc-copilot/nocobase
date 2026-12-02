import type { ApiClient } from '@nocobase/app-client';

export const PERSON_STATUSES = [
  'pending',
  'active',
  'disabled',
  'archived',
] as const;
export const PROVIDER_TYPES = [
  'manual',
  'ldap',
  'oidc',
  'oauth2',
  'casdoor',
  'oa-ltpa',
] as const;
export const RECORD_STATUSES = ['active', 'disabled'] as const;
export const ORGANIZATION_STATUSES = [
  'active',
  'disabled',
  'archived',
] as const;
export const REGISTRY_STATUSES = [
  'draft',
  'validating',
  'active',
  'rejected',
  'suspended',
  'retiring',
  'retired',
] as const;
export const DEPLOYMENT_ENVIRONMENTS = [
  'dev',
  'test',
  'staging',
  'prod',
] as const;
export const APP_KINDS = ['system', 'business', 'demo'] as const;
export const MEMBERSHIP_SOURCES = [
  'manual',
  'group-rule',
  'migration',
] as const;
export const MEMBERSHIP_STATUSES = [
  'invited',
  'active',
  'suspended',
  'revoked',
] as const;
export const CONFLICT_STATUSES = ['open', 'resolved', 'rejected'] as const;
export const ROLE_STATUSES = ['active', 'disabled'] as const;
export const ASSIGNMENT_SUBJECT_TYPES = ['person', 'department'] as const;
export const ASSIGNMENT_STATUSES = ['active', 'revoked', 'expired'] as const;
export const ASSIGNMENT_SOURCES = ['iam', 'migration', 'emergency'] as const;
export const POLICY_DELIVERY_STATUSES = [
  'pending',
  'delivered',
  'acknowledged',
  'failed',
  'stale',
] as const;

export type PersonStatus = (typeof PERSON_STATUSES)[number];
export type ProviderType = (typeof PROVIDER_TYPES)[number];
export type RecordStatus = (typeof RECORD_STATUSES)[number];
export type OrganizationStatus = (typeof ORGANIZATION_STATUSES)[number];
export type RegistryStatus = (typeof REGISTRY_STATUSES)[number];
export type DeploymentEnvironment = (typeof DEPLOYMENT_ENVIRONMENTS)[number];
export type AppKind = (typeof APP_KINDS)[number];
export type MembershipSource = (typeof MEMBERSHIP_SOURCES)[number];
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];
export type ConflictStatus = (typeof CONFLICT_STATUSES)[number];
export type RoleStatus = (typeof ROLE_STATUSES)[number];
export type AssignmentSubjectType = (typeof ASSIGNMENT_SUBJECT_TYPES)[number];
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];
export type AssignmentSource = (typeof ASSIGNMENT_SOURCES)[number];
export type PolicyDeliveryStatus = (typeof POLICY_DELIVERY_STATUSES)[number];

export interface PageQuery {
  readonly page?: number;
  readonly pageSize?: number;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface HubPerson {
  readonly personId: string;
  readonly employeeNo: string | null;
  readonly username: string | null;
  readonly displayName: string;
  readonly legalName: string | null;
  readonly email: string | null;
  readonly mobile: string | null;
  readonly organizationId: string | null;
  readonly departmentId: string | null;
  readonly status: PersonStatus;
  readonly version: number;
  readonly disabledAt: string | null;
  readonly manualIdentityId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreatePersonInput {
  readonly displayName: string;
  readonly legalName?: string | null;
  readonly employeeNo?: string | null;
  readonly username?: string | null;
  readonly email?: string | null;
  readonly mobile?: string | null;
  readonly organizationId?: string | null;
  readonly departmentId?: string | null;
  readonly status?: PersonStatus;
}

export type UpdatePersonInput = Partial<CreatePersonInput>;

export interface PersonIdentity {
  readonly identityId: string;
  readonly personId: string;
  readonly providerId: string;
  readonly providerType: string;
  readonly issuer: string | null;
  readonly subject: string;
  readonly externalId: string | null;
  readonly externalUsername: string | null;
  readonly identityKey: string;
  readonly status: 'active' | 'disabled' | 'pending' | 'unlinked';
  readonly verifiedAt: string | null;
  readonly lastAuthenticatedAt: string | null;
  readonly lastSyncedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface HubMembership {
  readonly membershipId: string;
  readonly personId: string;
  readonly deploymentId: string;
  readonly status: MembershipStatus;
  readonly source: string;
  readonly actorId: string | null;
  readonly validFrom: string | null;
  readonly validTo: string | null;
  readonly revision: number;
  readonly reason: string | null;
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AuditEvent {
  readonly eventId: string;
  readonly actorId: string | null;
  readonly personId: string | null;
  readonly providerId: string | null;
  readonly appId: string | null;
  readonly action: string;
  readonly result: string;
  readonly reason: string | null;
  readonly requestId: string | null;
  readonly details: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface PersonDetail {
  readonly person: HubPerson;
  readonly identities: readonly PersonIdentity[];
  readonly memberships: readonly HubMembership[];
  readonly auditEvents: readonly AuditEvent[];
}

export interface HubProvider {
  readonly providerId: string;
  readonly providerType: ProviderType;
  readonly displayName: string;
  readonly enabled: boolean;
  readonly issuer: string | null;
  readonly discoveryUrl: string | null;
  readonly secretConfigured: boolean;
  readonly lastHealthCheckAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ProviderBody {
  readonly providerId: string;
  readonly providerType: ProviderType;
  readonly displayName: string;
  readonly enabled?: boolean;
  readonly issuer?: string | null;
  readonly discoveryUrl?: string | null;
  readonly secretRef?: string | null;
}

export interface ProviderHealth {
  readonly ok: boolean;
  readonly checkedAt: string;
  readonly detail: string | null;
}

export interface LinkIdentityInput {
  readonly personId: string;
  readonly providerId: string;
  readonly subject: string;
  readonly issuer?: string | null;
  readonly externalId?: string | null;
  readonly externalUsername?: string | null;
  readonly email?: string | null;
}

export interface HubApp {
  readonly appId: string;
  readonly displayName: string;
  readonly packageName: string | null;
  readonly sourcePath: string | null;
  readonly sourceVersion: string | null;
  readonly sourceCommit: string | null;
  readonly appKind: AppKind | null;
  readonly repository: string | null;
  readonly releaseEligible: boolean;
  readonly status: RegistryStatus;
  readonly owner: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AppBody {
  readonly appId: string;
  readonly displayName: string;
  readonly packageName?: string | null;
  readonly appKind?: AppKind | null;
  readonly repository?: string | null;
  readonly releaseEligible?: boolean;
  readonly status?: RegistryStatus;
  readonly owner?: string | null;
}

export interface HubDeployment {
  readonly deploymentId: string;
  readonly appId: string;
  readonly environment: string;
  readonly publicOrigin: string | null;
  readonly oidcClientId: string | null;
  readonly issuer: string | null;
  readonly redirectUris: readonly string[];
  readonly postLogoutRedirectUris: readonly string[];
  readonly releaseId: string | null;
  readonly currentReleaseId: string | null;
  readonly releaseEligible: boolean;
  readonly allowedHosts: readonly string[];
  readonly allowedArtifactSources: readonly string[];
  readonly identityMode: string | null;
  readonly configProfile: string | null;
  readonly status: RegistryStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DeploymentBody {
  readonly deploymentId?: string;
  readonly environment: string;
  readonly publicOrigin?: string | null;
  readonly oidcClientId?: string | null;
  readonly issuer?: string | null;
  readonly releaseId?: string | null;
  readonly currentReleaseId?: string | null;
  readonly releaseEligible?: boolean;
  readonly allowedHosts?: readonly string[] | null;
  readonly allowedArtifactSources?: readonly string[] | null;
  readonly identityMode?: string | null;
  readonly configProfile?: string | null;
  readonly status?: RegistryStatus;
}

export interface DeploymentApiKey {
  readonly deploymentId: string;
  readonly apiKey: string;
}

export interface BrokerSubject {
  readonly mappingId: string;
  readonly brokerId: string;
  readonly brokerIssuer: string;
  readonly brokerSubject: string;
  readonly personId: string;
  readonly status: string;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BrokerAccount extends BrokerSubject {
  readonly outcome: 'created' | 'invited' | 'linked';
}

export interface RegisteredOidcClient {
  readonly deploymentId: string;
  readonly brokerId: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly clientSecretRef: string;
}

export interface GrantMembershipInput {
  readonly personId: string;
  readonly status?: 'invited' | 'active';
  readonly source?: MembershipSource;
  readonly reason?: string | null;
  readonly validFrom?: string | null;
  readonly validTo?: string | null;
}

export interface HubOrganization {
  readonly organizationId: string;
  readonly displayName: string;
  readonly code: string | null;
  readonly parentId: string | null;
  readonly status: OrganizationStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface OrganizationBody {
  readonly displayName: string;
  readonly code?: string | null;
  readonly parentId?: string | null;
  readonly status?: OrganizationStatus;
}

export interface HubDepartment {
  readonly departmentId: string;
  readonly organizationId: string;
  readonly displayName: string;
  readonly code: string | null;
  readonly ownerPersonId: string | null;
  readonly parentId: string | null;
  readonly status: OrganizationStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DepartmentBody {
  readonly organizationId: string;
  readonly displayName: string;
  readonly code?: string | null;
  readonly ownerPersonId?: string | null;
  readonly parentId?: string | null;
  readonly status?: OrganizationStatus;
}

export interface AdmissionCheck {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

export interface AdmissionDecision {
  readonly decisionId: string;
  readonly deploymentId: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly checks: readonly AdmissionCheck[];
  readonly outcome: 'approved' | 'rejected';
  readonly reason: string | null;
  readonly actorId: string | null;
  readonly createdAt: string;
}

export interface EvaluateAdmissionInput {
  readonly deploymentId: string;
  readonly targetReleaseId?: string;
  readonly versionRelation?: 'initial' | 'upgrade' | 'same' | 'downgrade';
  readonly policy?: {
    readonly repository?: string;
    readonly branch?: string;
    readonly commit?: string;
  };
  readonly artifact?: {
    readonly repository?: string;
    readonly branch?: string;
    readonly commit?: string;
    readonly packageName?: string;
    readonly appId?: string;
    readonly artifactDigest?: string;
    readonly trustedSource?: string;
    readonly manifest?: {
      readonly packageName?: string;
      readonly version?: string;
      readonly digest?: string;
    };
    readonly buildAttestation?: {
      readonly verified?: boolean;
      readonly source?: string;
    };
  };
  readonly host?: {
    readonly hostId?: string;
    readonly healthy?: boolean;
    readonly capacityOk?: boolean;
  };
  readonly publisher?: {
    readonly actorId?: string;
    readonly permitted?: boolean;
  };
  readonly approval?: {
    readonly approvalId?: string;
    readonly approved?: boolean;
  };
  readonly migration?: {
    readonly risk?: string;
    readonly backup?: string;
    readonly rollback?: string;
  };
}

export interface HubConflict {
  readonly conflictId: string;
  readonly conflictType: string;
  readonly status: ConflictStatus;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly personId: string | null;
  readonly providerId: string | null;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
}

export interface PermissionActionInput {
  readonly key: string;
  readonly name: string;
}

export interface PermissionResourceInput {
  readonly resource: string;
  readonly name: string;
  readonly actions: readonly PermissionActionInput[];
  readonly scopes?: readonly string[];
}

export interface ManifestBody {
  readonly packageName: string;
  readonly appVersion?: string;
  readonly manifestVersion: number;
  readonly permissions: readonly PermissionResourceInput[];
}

export interface HubManifest {
  readonly manifestId: string;
  readonly appId: string;
  readonly packageName: string;
  readonly appVersion: string;
  readonly manifestVersion: number;
  readonly digest: string;
  readonly payload: unknown;
  readonly status: string;
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RolePermissionInput {
  readonly resourceKey: string;
  readonly actionKey: string;
  readonly dataScope?: string | null;
  readonly fieldScope?: readonly string[] | null;
}

export interface RoleBody {
  readonly roleKey: string;
  readonly displayName: string;
  readonly status?: RoleStatus;
  readonly permissions: readonly RolePermissionInput[];
}

export interface HubRolePermission {
  readonly bindingId: string;
  readonly resourceKey: string;
  readonly actionKey: string;
  readonly dataScope: string | null;
  readonly fieldScope: readonly string[] | null;
  readonly status: string;
}

export interface HubRole {
  readonly roleId: string;
  readonly appId: string;
  readonly roleKey: string;
  readonly displayName: string;
  readonly status: RoleStatus;
  readonly revision: number;
  readonly permissions: readonly HubRolePermission[];
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AssignmentBody {
  readonly roleKey: string;
  readonly subjectType: AssignmentSubjectType;
  readonly subjectId: string;
  readonly source?: AssignmentSource;
  readonly validFrom?: string | null;
  readonly validTo?: string | null;
  readonly reason?: string | null;
}

export interface HubAssignment {
  readonly assignmentId: string;
  readonly appId: string;
  readonly roleKey: string;
  readonly subjectType: AssignmentSubjectType;
  readonly subjectId: string;
  readonly status: AssignmentStatus;
  readonly source: AssignmentSource;
  readonly validFrom: string | null;
  readonly validTo: string | null;
  readonly revision: number;
  readonly reason: string | null;
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface HubPolicy {
  readonly policyId: string;
  readonly appId: string;
  readonly deploymentId: string;
  readonly policyRevision: number;
  readonly manifestVersion: number;
  readonly policyDigest: string;
  readonly payload: unknown;
  readonly publishedBy: string | null;
  readonly reason: string | null;
  readonly publishedAt: string;
}

export interface HubPolicyDelivery {
  readonly deliveryId: string;
  readonly policyId: string;
  readonly deploymentId: string;
  readonly status: PolicyDeliveryStatus;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly acknowledgedRevision: number | null;
  readonly acknowledgedAt: string | null;
  readonly lastAttemptAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface DataResponse<T> {
  readonly data: T;
}

interface ListResponse<T> {
  readonly data: readonly T[];
  readonly meta: {
    readonly page: number;
    readonly pageSize: number;
    readonly total: number;
  };
}

function queryOf(input: object): Record<string, string | number | boolean> {
  return Object.fromEntries(
    Object.entries(input).filter((entry) => entry[1] !== undefined),
  );
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

/** Typed wrapper for `/api/identityHub/*`. Paths are relative to the API base. */
export class IdentityHubClient {
  constructor(private readonly api: ApiClient) {}

  listPersons(
    input: PageQuery & { readonly status?: PersonStatus } = {},
  ): Promise<Page<HubPerson>> {
    return this.list<HubPerson>('identityHub/persons', input);
  }

  getPerson(personId: string): Promise<HubPerson> {
    return this.getData(`identityHub/persons/${segment(personId)}`);
  }

  getPersonDetail(personId: string): Promise<PersonDetail> {
    return this.getData(`identityHub/persons/${segment(personId)}/detail`);
  }

  createPerson(input: CreatePersonInput): Promise<HubPerson> {
    return this.send('identityHub/persons', 'POST', input);
  }

  updatePerson(personId: string, input: UpdatePersonInput): Promise<HubPerson> {
    return this.send(
      `identityHub/persons/${segment(personId)}`,
      'PATCH',
      input,
    );
  }

  disablePerson(personId: string): Promise<HubPerson> {
    return this.send(
      `identityHub/persons/${segment(personId)}/disable`,
      'POST',
    );
  }

  enablePerson(personId: string): Promise<HubPerson> {
    return this.send(`identityHub/persons/${segment(personId)}/enable`, 'POST');
  }

  archivePerson(personId: string): Promise<HubPerson> {
    return this.send(
      `identityHub/persons/${segment(personId)}/archive`,
      'POST',
    );
  }

  mergePerson(
    personId: string,
    input: {
      readonly survivorPersonId?: string;
      readonly survivor?: string;
      readonly reason?: string | null;
    },
  ): Promise<{
    readonly aliasPersonId: string;
    readonly survivorPersonId: string;
    readonly mergedBy: string | null;
    readonly reason: string | null;
    readonly mergedAt: string;
  }> {
    return this.send(
      `identityHub/persons/${segment(personId)}/merge`,
      'POST',
      input,
    );
  }

  linkIdentity(input: LinkIdentityInput): Promise<PersonIdentity> {
    return this.send('identityHub/identities/link', 'POST', input);
  }

  unlinkIdentity(input: {
    readonly providerId: string;
    readonly identityId: string;
  }): Promise<PersonIdentity> {
    return this.send('identityHub/identities/unlink', 'POST', input);
  }

  listProviders(input: PageQuery = {}): Promise<Page<HubProvider>> {
    return this.list('identityHub/providers', input);
  }

  getProvider(providerId: string): Promise<HubProvider> {
    return this.getData(`identityHub/providers/${segment(providerId)}`);
  }

  createProvider(input: ProviderBody): Promise<HubProvider> {
    return this.send('identityHub/providers', 'POST', input);
  }

  updateProvider(
    providerId: string,
    input: Partial<Omit<ProviderBody, 'providerId'>>,
  ): Promise<HubProvider> {
    return this.send(
      `identityHub/providers/${segment(providerId)}`,
      'PATCH',
      input,
    );
  }

  testProvider(providerId: string): Promise<ProviderHealth> {
    return this.send(
      `identityHub/providers/${segment(providerId)}/test`,
      'POST',
    );
  }

  listApps(input: PageQuery = {}): Promise<Page<HubApp>> {
    return this.list('identityHub/apps', input);
  }

  getApp(appId: string): Promise<HubApp> {
    return this.getData(`identityHub/apps/${segment(appId)}`);
  }

  createApp(input: AppBody): Promise<HubApp> {
    return this.send('identityHub/apps', 'POST', input);
  }

  updateApp(
    appId: string,
    input: Partial<Omit<AppBody, 'appId'>>,
  ): Promise<HubApp> {
    return this.send(`identityHub/apps/${segment(appId)}`, 'PATCH', input);
  }

  suspendApp(appId: string): Promise<HubApp> {
    return this.send(`identityHub/apps/${segment(appId)}/suspend`, 'POST');
  }

  retireApp(appId: string): Promise<HubApp> {
    return this.send(`identityHub/apps/${segment(appId)}/retire`, 'POST');
  }

  listDeployments(
    appId: string,
    input: PageQuery = {},
  ): Promise<Page<HubDeployment>> {
    return this.list(`identityHub/apps/${segment(appId)}/deployments`, input);
  }

  createDeployment(
    appId: string,
    input: DeploymentBody,
  ): Promise<HubDeployment> {
    return this.send(
      `identityHub/apps/${segment(appId)}/deployments`,
      'POST',
      input,
    );
  }

  updateDeployment(
    deploymentId: string,
    input: Partial<DeploymentBody>,
  ): Promise<HubDeployment> {
    return this.send(
      `identityHub/deployments/${segment(deploymentId)}`,
      'PATCH',
      input,
    );
  }

  suspendDeployment(deploymentId: string): Promise<HubDeployment> {
    return this.send(
      `identityHub/deployments/${segment(deploymentId)}/suspend`,
      'POST',
    );
  }

  retireDeployment(deploymentId: string): Promise<HubDeployment> {
    return this.send(
      `identityHub/deployments/${segment(deploymentId)}/retire`,
      'POST',
    );
  }

  rotateDeploymentKey(deploymentId: string): Promise<DeploymentApiKey> {
    return this.send(
      `identityHub/deployments/${segment(deploymentId)}/api-keys`,
      'POST',
    );
  }

  createBrokerAccount(
    personId: string,
    input: {
      readonly brokerId: string;
      readonly email?: string | null;
      readonly username?: string | null;
    },
  ): Promise<BrokerAccount> {
    return this.send(
      `identityHub/persons/${segment(personId)}/broker-accounts`,
      'POST',
      input,
    );
  }

  disableBrokerAccount(mappingId: string): Promise<BrokerSubject> {
    return this.send(
      `identityHub/broker-accounts/${segment(mappingId)}/disable`,
      'POST',
    );
  }

  enableBrokerAccount(mappingId: string): Promise<BrokerSubject> {
    return this.send(
      `identityHub/broker-accounts/${segment(mappingId)}/enable`,
      'POST',
    );
  }

  registerDeploymentClient(
    deploymentId: string,
    input: {
      readonly brokerId: string;
      readonly redirectUris: readonly string[];
      readonly postLogoutRedirectUris?: readonly string[];
    },
  ): Promise<RegisteredOidcClient> {
    return this.send(
      `identityHub/deployments/${segment(deploymentId)}/register-client`,
      'POST',
      input,
    );
  }

  listMemberships(
    deploymentId: string,
    input: PageQuery = {},
  ): Promise<Page<HubMembership>> {
    return this.list(
      `identityHub/deployments/${segment(deploymentId)}/memberships`,
      input,
    );
  }

  grantMembership(
    deploymentId: string,
    input: GrantMembershipInput,
  ): Promise<HubMembership> {
    return this.send(
      `identityHub/deployments/${segment(deploymentId)}/memberships`,
      'POST',
      input,
    );
  }

  pauseMembership(
    deploymentId: string,
    personId: string,
    reason?: string | null,
  ): Promise<HubMembership> {
    return this.send(
      `identityHub/deployments/${segment(deploymentId)}/memberships/${segment(personId)}/pause`,
      'POST',
      { reason: reason ?? null },
    );
  }

  revokeMembership(
    deploymentId: string,
    personId: string,
  ): Promise<HubMembership> {
    return this.send(
      `identityHub/deployments/${segment(deploymentId)}/memberships/${segment(personId)}`,
      'DELETE',
    );
  }

  listOrganizations(input: PageQuery = {}): Promise<Page<HubOrganization>> {
    return this.list('identityHub/organizations', input);
  }

  createOrganization(input: OrganizationBody): Promise<HubOrganization> {
    return this.send('identityHub/organizations', 'POST', input);
  }

  updateOrganization(
    organizationId: string,
    input: Partial<OrganizationBody>,
  ): Promise<HubOrganization> {
    return this.send(
      `identityHub/organizations/${segment(organizationId)}`,
      'PATCH',
      input,
    );
  }

  archiveOrganization(organizationId: string): Promise<HubOrganization> {
    return this.send(
      `identityHub/organizations/${segment(organizationId)}/archive`,
      'POST',
    );
  }

  listDepartments(
    input: PageQuery & { readonly organizationId?: string } = {},
  ): Promise<Page<HubDepartment>> {
    return this.list('identityHub/departments', input);
  }

  createDepartment(input: DepartmentBody): Promise<HubDepartment> {
    return this.send('identityHub/departments', 'POST', input);
  }

  updateDepartment(
    departmentId: string,
    input: Partial<DepartmentBody>,
  ): Promise<HubDepartment> {
    return this.send(
      `identityHub/departments/${segment(departmentId)}`,
      'PATCH',
      input,
    );
  }

  archiveDepartment(departmentId: string): Promise<HubDepartment> {
    return this.send(
      `identityHub/departments/${segment(departmentId)}/archive`,
      'POST',
    );
  }

  listAdmissionDecisions(
    input: PageQuery & { readonly deploymentId?: string } = {},
  ): Promise<Page<AdmissionDecision>> {
    return this.list('identityHub/admission/decisions', input);
  }

  getAdmissionDecision(decisionId: string): Promise<AdmissionDecision> {
    return this.getData(
      `identityHub/admission/decisions/${segment(decisionId)}`,
    );
  }

  evaluateAdmission(input: EvaluateAdmissionInput): Promise<AdmissionDecision> {
    return this.send('identityHub/admission/evaluate', 'POST', input);
  }

  listAudit(input: PageQuery = {}): Promise<Page<AuditEvent>> {
    return this.list('identityHub/audit-events', input);
  }

  listConflicts(
    input: PageQuery & { readonly status?: ConflictStatus } = {},
  ): Promise<Page<HubConflict>> {
    return this.list('identityHub/conflicts', input);
  }

  resolveConflict(
    conflictId: string,
    status: 'resolved' | 'rejected',
  ): Promise<HubConflict> {
    return this.send(
      `identityHub/conflicts/${segment(conflictId)}/resolve`,
      'POST',
      { status },
    );
  }

  getManifest(appId: string): Promise<HubManifest> {
    return this.getData(`identityHub/apps/${segment(appId)}/manifest`);
  }

  registerManifest(appId: string, input: ManifestBody): Promise<HubManifest> {
    return this.send(
      `identityHub/apps/${segment(appId)}/manifest`,
      'POST',
      input,
    );
  }

  listRoles(appId: string, input: PageQuery = {}): Promise<Page<HubRole>> {
    return this.list(`identityHub/apps/${segment(appId)}/roles`, input);
  }

  createRole(appId: string, input: RoleBody): Promise<HubRole> {
    return this.send(`identityHub/apps/${segment(appId)}/roles`, 'POST', input);
  }

  updateRole(
    appId: string,
    roleKey: string,
    input: Partial<Omit<RoleBody, 'roleKey'>>,
  ): Promise<HubRole> {
    return this.send(
      `identityHub/apps/${segment(appId)}/roles/${segment(roleKey)}`,
      'PATCH',
      input,
    );
  }

  listAssignments(
    appId: string,
    input: PageQuery & {
      readonly subjectId?: string;
      readonly roleKey?: string;
      readonly status?: AssignmentStatus;
    } = {},
  ): Promise<Page<HubAssignment>> {
    return this.list(`identityHub/apps/${segment(appId)}/assignments`, input);
  }

  assignRole(appId: string, input: AssignmentBody): Promise<HubAssignment> {
    return this.send(
      `identityHub/apps/${segment(appId)}/assignments`,
      'POST',
      input,
    );
  }

  revokeAssignment(
    appId: string,
    assignmentId: string,
  ): Promise<HubAssignment> {
    return this.send(
      `identityHub/apps/${segment(appId)}/assignments/${segment(assignmentId)}`,
      'DELETE',
    );
  }

  listPolicies(
    appId: string,
    input: PageQuery & { readonly deploymentId?: string } = {},
  ): Promise<Page<HubPolicy>> {
    return this.list(`identityHub/apps/${segment(appId)}/policies`, input);
  }

  publishPolicy(
    appId: string,
    input: {
      readonly deploymentId?: string;
      readonly reason?: string | null;
    } = {},
  ): Promise<{
    readonly policies: readonly HubPolicy[];
    readonly deliveries: readonly HubPolicyDelivery[];
  }> {
    return this.send(
      `identityHub/apps/${segment(appId)}/policies/publish`,
      'POST',
      input,
    );
  }

  private list<T>(path: string, input: object): Promise<Page<T>> {
    return this.api
      .request<ListResponse<T>>({ path, query: queryOf(input) })
      .then(({ data, meta }) => ({ items: data, ...meta }));
  }

  private getData<T>(path: string): Promise<T> {
    return this.api.request<DataResponse<T>>({ path }).then(({ data }) => data);
  }

  private send<T>(
    path: string,
    method: 'POST' | 'PATCH' | 'DELETE',
    json?: unknown,
  ): Promise<T> {
    return this.api
      .request<DataResponse<T>>({
        path,
        method,
        ...(json === undefined ? {} : { json }),
      })
      .then(({ data }) => data);
  }
}
