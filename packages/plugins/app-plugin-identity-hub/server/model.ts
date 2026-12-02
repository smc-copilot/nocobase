export const PROVIDER_TYPES = [
  'manual',
  'ldap',
  'oidc',
  'oauth2',
  'casdoor',
  'oa-ltpa',
] as const;

export type ProviderType = (typeof PROVIDER_TYPES)[number];

export const PERSON_STATUSES = [
  'pending',
  'active',
  'disabled',
  'archived',
] as const;

export type PersonStatus = (typeof PERSON_STATUSES)[number];

export const IDENTITY_STATUSES = [
  'active',
  'disabled',
  'pending',
  'unlinked',
] as const;

export type IdentityStatus = (typeof IDENTITY_STATUSES)[number];

export const MEMBERSHIP_STATUSES = [
  'invited',
  'active',
  'suspended',
  'revoked',
] as const;

export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const RECORD_STATUSES = ['active', 'disabled'] as const;

export type RecordStatus = (typeof RECORD_STATUSES)[number];

/** Organization and department lifecycle. Archived rows stay; nothing is deleted. */
export const ORGANIZATION_STATUSES = [
  'active',
  'disabled',
  'archived',
] as const;

export type OrganizationStatus = (typeof ORGANIZATION_STATUSES)[number];

export const ORGANIZATION_TRANSITIONS: Record<
  OrganizationStatus,
  readonly OrganizationStatus[]
> = {
  active: ['disabled', 'archived'],
  disabled: ['active', 'archived'],
  archived: [],
};

/** Registry lifecycle for applications and deployments. */
export const REGISTRY_STATUSES = [
  'draft',
  'validating',
  'active',
  'rejected',
  'suspended',
  'retiring',
  'retired',
] as const;

export type RegistryStatus = (typeof REGISTRY_STATUSES)[number];

/** Host runtime. Distinct from the registry status on the same deployment. */
export const RUNTIME_STATUSES = [
  'unknown',
  'queued',
  'starting',
  'running',
  'stopped',
  'failed',
  'waiting',
  'degraded',
] as const;

export type RuntimeStatus = (typeof RUNTIME_STATUSES)[number];

export const REGISTRY_TRANSITIONS: Record<
  RegistryStatus,
  readonly RegistryStatus[]
> = {
  draft: ['validating', 'rejected'],
  validating: ['active', 'rejected', 'draft'],
  active: ['suspended', 'retiring'],
  rejected: ['draft'],
  suspended: ['active', 'retiring'],
  retiring: ['retired'],
  retired: [],
};

export const DEPLOYMENT_ENVIRONMENTS = [
  'dev',
  'test',
  'staging',
  'prod',
] as const;

export type DeploymentEnvironment = (typeof DEPLOYMENT_ENVIRONMENTS)[number];

export const MEMBERSHIP_SOURCES = [
  'manual',
  'group-rule',
  'migration',
] as const;

export type MembershipSource = (typeof MEMBERSHIP_SOURCES)[number];

export const DEPARTMENT_KINDS = ['primary', 'concurrent'] as const;

export type DepartmentKind = (typeof DEPARTMENT_KINDS)[number];

export const APP_KINDS = ['system', 'business', 'demo'] as const;

export type AppKind = (typeof APP_KINDS)[number];

export const CONFLICT_STATUSES = ['open', 'resolved', 'rejected'] as const;

export type ConflictStatus = (typeof CONFLICT_STATUSES)[number];

export const ROLE_STATUSES = ['active', 'disabled'] as const;
export type RoleStatus = (typeof ROLE_STATUSES)[number];

export const ASSIGNMENT_SUBJECT_TYPES = ['person', 'department'] as const;
export type AssignmentSubjectType = (typeof ASSIGNMENT_SUBJECT_TYPES)[number];

export const ASSIGNMENT_STATUSES = ['active', 'revoked', 'expired'] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export const ASSIGNMENT_SOURCES = ['iam', 'migration', 'emergency'] as const;
export type AssignmentSource = (typeof ASSIGNMENT_SOURCES)[number];

export const POLICY_DELIVERY_STATUSES = [
  'pending',
  'delivered',
  'acknowledged',
  'failed',
  'stale',
] as const;
export type PolicyDeliveryStatus = (typeof POLICY_DELIVERY_STATUSES)[number];

export const MANIFEST_STATUSES = ['active', 'superseded', 'rejected'] as const;
export type ManifestStatus = (typeof MANIFEST_STATUSES)[number];

export function isRoleStatus(value: string): value is RoleStatus {
  return (ROLE_STATUSES as readonly string[]).includes(value);
}

export function isAssignmentSubjectType(
  value: string,
): value is AssignmentSubjectType {
  return (ASSIGNMENT_SUBJECT_TYPES as readonly string[]).includes(value);
}

export function isAssignmentStatus(value: string): value is AssignmentStatus {
  return (ASSIGNMENT_STATUSES as readonly string[]).includes(value);
}

export function isAssignmentSource(value: string): value is AssignmentSource {
  return (ASSIGNMENT_SOURCES as readonly string[]).includes(value);
}

export interface ActorContext {
  readonly actorId?: string | null;
  readonly requestId?: string | null;
}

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

export function isProviderType(value: string): value is ProviderType {
  return (PROVIDER_TYPES as readonly string[]).includes(value);
}

export function isPersonStatus(value: string): value is PersonStatus {
  return (PERSON_STATUSES as readonly string[]).includes(value);
}

export function isMembershipStatus(value: string): value is MembershipStatus {
  return (MEMBERSHIP_STATUSES as readonly string[]).includes(value);
}

export function isRecordStatus(value: string): value is RecordStatus {
  return (RECORD_STATUSES as readonly string[]).includes(value);
}

export function isOrganizationStatus(
  value: string,
): value is OrganizationStatus {
  return (ORGANIZATION_STATUSES as readonly string[]).includes(value);
}

export function isRegistryStatus(value: string): value is RegistryStatus {
  return (REGISTRY_STATUSES as readonly string[]).includes(value);
}

/** `disabled` is the pre-registry word for `suspended`. */
export function normalizeRegistryStatus(
  value: string,
): RegistryStatus | undefined {
  if (value === 'disabled') return 'suspended';
  return isRegistryStatus(value) ? value : undefined;
}

export function canTransitionOrganization(
  from: OrganizationStatus,
  to: OrganizationStatus,
): boolean {
  return from === to || ORGANIZATION_TRANSITIONS[from].includes(to);
}

export function canTransitionRegistry(
  from: RegistryStatus,
  to: RegistryStatus,
): boolean {
  return from === to || REGISTRY_TRANSITIONS[from].includes(to);
}

export function isDeploymentEnvironment(
  value: string,
): value is DeploymentEnvironment {
  return (DEPLOYMENT_ENVIRONMENTS as readonly string[]).includes(value);
}

/** Stored `production` rows are read as `prod`. Writes do not accept the legacy word. */
export function readDeploymentEnvironment(value: string): string {
  return value === 'production' ? 'prod' : value;
}

export function isMembershipSource(value: string): value is MembershipSource {
  return (MEMBERSHIP_SOURCES as readonly string[]).includes(value);
}

export function isAppKind(value: string): value is AppKind {
  return (APP_KINDS as readonly string[]).includes(value);
}

/** Unique within one organization. Null when either side is missing, and nulls do not conflict. */
export function employeeNoScopeKey(
  organizationId: string | null,
  employeeNo: string | null,
): string | null {
  if (!organizationId || !employeeNo) return null;
  return `${organizationId}|${employeeNo}`;
}

export function isConflictStatus(value: string): value is ConflictStatus {
  return (CONFLICT_STATUSES as readonly string[]).includes(value);
}

/**
 * Normalized unique key for one external identity. An immutable external id wins;
 * otherwise the key is the issuer plus subject. Email is never part of the key.
 */
export function buildIdentityKey(input: {
  readonly issuer?: string | null;
  readonly subject: string;
  readonly externalId?: string | null;
}): string {
  const externalId = input.externalId?.trim().toLowerCase();
  if (externalId) return `ext:${externalId}`;
  const subject = input.subject.trim().toLowerCase();
  const issuer = input.issuer?.trim().toLowerCase();
  if (issuer) return `iss:${issuer}|sub:${subject}`;
  return `sub:${subject}`;
}

export function pageWindow(query: PageQuery = {}): {
  page: number;
  pageSize: number;
  offset: number;
} {
  const page = query.page && query.page > 0 ? query.page : 1;
  const pageSize =
    query.pageSize && query.pageSize > 0 ? Math.min(query.pageSize, 100) : 20;
  return { page, pageSize, offset: (page - 1) * pageSize };
}
