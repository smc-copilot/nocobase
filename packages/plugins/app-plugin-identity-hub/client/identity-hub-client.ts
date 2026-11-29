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
export const MEMBERSHIP_STATUSES = [
  'invited',
  'active',
  'suspended',
  'revoked',
] as const;
export const CONFLICT_STATUSES = ['open', 'resolved', 'rejected'] as const;

export type PersonStatus = (typeof PERSON_STATUSES)[number];
export type ProviderType = (typeof PROVIDER_TYPES)[number];
export type RecordStatus = (typeof RECORD_STATUSES)[number];
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];
export type ConflictStatus = (typeof CONFLICT_STATUSES)[number];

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
  readonly status: RecordStatus;
  readonly owner: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AppBody {
  readonly appId: string;
  readonly displayName: string;
  readonly packageName?: string | null;
  readonly status?: RecordStatus;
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
  readonly status: RecordStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DeploymentBody {
  readonly deploymentId?: string;
  readonly environment: string;
  readonly publicOrigin?: string | null;
  readonly oidcClientId?: string | null;
  readonly issuer?: string | null;
  readonly status?: RecordStatus;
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
  readonly source?: string;
  readonly reason?: string | null;
  readonly validFrom?: string | null;
  readonly validTo?: string | null;
}

export interface HubOrganization {
  readonly organizationId: string;
  readonly displayName: string;
  readonly parentId: string | null;
  readonly status: RecordStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface OrganizationBody {
  readonly displayName: string;
  readonly parentId?: string | null;
  readonly status?: RecordStatus;
}

export interface HubDepartment {
  readonly departmentId: string;
  readonly organizationId: string;
  readonly displayName: string;
  readonly parentId: string | null;
  readonly status: RecordStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DepartmentBody {
  readonly organizationId: string;
  readonly displayName: string;
  readonly parentId?: string | null;
  readonly status?: RecordStatus;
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
