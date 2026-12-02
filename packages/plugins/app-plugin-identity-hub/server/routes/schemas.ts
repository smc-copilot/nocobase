import { z } from 'zod';

import {
  APP_KINDS,
  ASSIGNMENT_SOURCES,
  ASSIGNMENT_STATUSES,
  ASSIGNMENT_SUBJECT_TYPES,
  CONFLICT_STATUSES,
  DEPLOYMENT_ENVIRONMENTS,
  MEMBERSHIP_SOURCES,
  MEMBERSHIP_STATUSES,
  ORGANIZATION_STATUSES,
  PERSON_STATUSES,
  POLICY_DELIVERY_STATUSES,
  PROVIDER_TYPES,
  REGISTRY_STATUSES,
  ROLE_STATUSES,
  RUNTIME_STATUSES,
} from '../model.js';

const page = z.coerce.number().int().min(1).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(20);

export const PageQuerySchema: z.ZodType = z
  .object({
    page,
    pageSize,
  })
  .meta({ ref: 'IdentityHubPageQuery' });

export const PersonListQuerySchema: z.ZodType = z
  .object({
    page,
    pageSize,
    status: z.enum(PERSON_STATUSES).optional(),
  })
  .meta({ ref: 'IdentityHubPersonListQuery' });

export const PersonParamsSchema: z.ZodType = z
  .object({ personId: z.string().min(1) })
  .meta({ ref: 'IdentityHubPersonParams' });

export const ProviderParamsSchema: z.ZodType = z
  .object({ providerId: z.string().min(1) })
  .meta({ ref: 'IdentityHubProviderParams' });

export const AppParamsSchema: z.ZodType = z
  .object({ appId: z.string().min(1) })
  .meta({ ref: 'IdentityHubAppParams' });

export const DeploymentParamsSchema: z.ZodType = z
  .object({ deploymentId: z.string().min(1) })
  .meta({ ref: 'IdentityHubDeploymentParams' });

export const MembershipParamsSchema: z.ZodType = z
  .object({
    deploymentId: z.string().min(1),
    personId: z.string().min(1),
  })
  .meta({ ref: 'IdentityHubMembershipParams' });

export const ConflictParamsSchema: z.ZodType = z
  .object({ conflictId: z.string().min(1) })
  .meta({ ref: 'IdentityHubConflictParams' });

export const ConflictListQuerySchema: z.ZodType = z
  .object({
    page,
    pageSize,
    status: z.enum(CONFLICT_STATUSES).optional(),
  })
  .meta({ ref: 'IdentityHubConflictListQuery' });

const jsonObject = z.record(z.string(), z.unknown()).nullable();

const manualIdentity = z
  .object({
    providerId: z.string().min(1),
    subject: z.string().min(1),
    externalId: z.string().nullable().optional(),
    externalUsername: z.string().nullable().optional(),
    issuer: z.string().nullable().optional(),
  })
  .meta({ ref: 'IdentityHubManualIdentityInput' });

export const CreatePersonSchema: z.ZodType = z
  .object({
    displayName: z.string().min(1),
    legalName: z.string().nullable().optional(),
    employeeNo: z.string().nullable().optional(),
    username: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
    mobile: z.string().nullable().optional(),
    organizationId: z.string().nullable().optional(),
    departmentId: z.string().nullable().optional(),
    concurrentDepartmentIds: z.array(z.string().min(1)).optional(),
    status: z.enum(PERSON_STATUSES).optional(),
    sourceAuthority: jsonObject.optional(),
    manualIdentity: manualIdentity.optional(),
  })
  .meta({ ref: 'IdentityHubCreatePerson' });

export const UpdatePersonSchema: z.ZodType = z
  .object({
    displayName: z.string().min(1).optional(),
    legalName: z.string().nullable().optional(),
    employeeNo: z.string().nullable().optional(),
    username: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
    mobile: z.string().nullable().optional(),
    organizationId: z.string().nullable().optional(),
    departmentId: z.string().nullable().optional(),
    concurrentDepartmentIds: z.array(z.string().min(1)).optional(),
    sourceAuthority: jsonObject.optional(),
  })
  .meta({ ref: 'IdentityHubUpdatePerson' });

export const MergePersonSchema: z.ZodType = z
  .strictObject({
    survivorPersonId: z.string().min(1).optional(),
    survivor: z.string().min(1).optional(),
    reason: z.string().max(512).nullable().optional(),
  })
  .meta({ ref: 'IdentityHubMergePerson' });

export const PersonAliasSchema: z.ZodType = z
  .object({
    aliasPersonId: z.string(),
    survivorPersonId: z.string(),
    mergedBy: z.string().nullable(),
    reason: z.string().nullable(),
    mergedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubPersonAlias' });

export const PersonSchema: z.ZodType = z
  .object({
    personId: z.string(),
    employeeNo: z.string().nullable(),
    username: z.string().nullable(),
    displayName: z.string(),
    legalName: z.string().nullable(),
    email: z.string().nullable(),
    mobile: z.string().nullable(),
    organizationId: z.string().nullable(),
    departmentId: z.string().nullable(),
    status: z.enum(PERSON_STATUSES),
    version: z.number().int(),
    sourceAuthority: jsonObject,
    disabledAt: z.iso.datetime().nullable(),
    manualIdentityId: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubPerson' });

export const ProviderBodySchema: z.ZodType = z
  .object({
    providerId: z.string().min(1),
    providerType: z.enum(PROVIDER_TYPES),
    displayName: z.string().min(1),
    enabled: z.boolean().optional(),
    capabilities: jsonObject.optional(),
    issuer: z.string().nullable().optional(),
    discoveryUrl: z.string().nullable().optional(),
    endpoints: jsonObject.optional(),
    secretRef: z.string().nullable().optional(),
    claimMapping: jsonObject.optional(),
    admissionPolicy: jsonObject.optional(),
    syncPolicy: jsonObject.optional(),
    attributeAuthority: jsonObject.optional(),
  })
  .meta({ ref: 'IdentityHubProviderBody' });

export const ProviderPatchSchema: z.ZodType = z
  .object({
    providerType: z.enum(PROVIDER_TYPES).optional(),
    displayName: z.string().min(1).optional(),
    enabled: z.boolean().optional(),
    capabilities: jsonObject.optional(),
    issuer: z.string().nullable().optional(),
    discoveryUrl: z.string().nullable().optional(),
    endpoints: jsonObject.optional(),
    secretRef: z.string().nullable().optional(),
    claimMapping: jsonObject.optional(),
    admissionPolicy: jsonObject.optional(),
    syncPolicy: jsonObject.optional(),
    attributeAuthority: jsonObject.optional(),
  })
  .meta({ ref: 'IdentityHubProviderPatch' });

export const ProviderSchema: z.ZodType = z
  .object({
    providerId: z.string(),
    providerType: z.enum(PROVIDER_TYPES),
    displayName: z.string(),
    enabled: z.boolean(),
    capabilities: jsonObject,
    issuer: z.string().nullable(),
    discoveryUrl: z.string().nullable(),
    endpoints: jsonObject,
    secretConfigured: z.boolean(),
    claimMapping: jsonObject,
    admissionPolicy: jsonObject,
    syncPolicy: jsonObject,
    attributeAuthority: jsonObject,
    lastHealthCheckAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubProvider' });

export const LinkPreviewSchema: z.ZodType = z
  .object({
    providerId: z.string().min(1),
    subject: z.string().min(1),
    issuer: z.string().nullable().optional(),
    externalId: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
  })
  .meta({ ref: 'IdentityHubLinkPreviewInput' });

export const LinkSchema: z.ZodType = z
  .object({
    personId: z.string().min(1),
    providerId: z.string().min(1),
    subject: z.string().min(1),
    issuer: z.string().nullable().optional(),
    externalId: z.string().nullable().optional(),
    externalUsername: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
  })
  .meta({ ref: 'IdentityHubLinkInput' });

export const UnlinkSchema: z.ZodType = z
  .object({
    providerId: z.string().min(1),
    identityId: z.string().min(1),
  })
  .meta({ ref: 'IdentityHubUnlinkInput' });

export const IdentitySchema: z.ZodType = z
  .object({
    identityId: z.string(),
    personId: z.string(),
    providerId: z.string(),
    providerType: z.string(),
    issuer: z.string().nullable(),
    subject: z.string(),
    externalId: z.string().nullable(),
    externalUsername: z.string().nullable(),
    identityKey: z.string(),
    liveIdentityKey: z.string().nullable(),
    status: z.enum(['active', 'disabled', 'pending', 'unlinked']),
    linkedAt: z.iso.datetime().nullable(),
    unlinkedAt: z.iso.datetime().nullable(),
    verifiedAt: z.iso.datetime().nullable(),
    lastAuthenticatedAt: z.iso.datetime().nullable(),
    lastSyncedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubPersonIdentity' });

export const LinkPreviewResultSchema: z.ZodType = z
  .object({
    identityKey: z.string(),
    existingIdentity: IdentitySchema.nullable(),
    suggestedPersonId: z.string().nullable(),
    emailMatchIgnored: z.boolean(),
  })
  .meta({ ref: 'IdentityHubLinkPreview' });

export const AppBodySchema: z.ZodType = z
  .object({
    appId: z.string().min(1),
    displayName: z.string().min(1),
    packageName: z.string().nullable().optional(),
    appKind: z.enum(APP_KINDS).nullable().optional(),
    repository: z.string().max(512).nullable().optional(),
    releaseEligible: z.boolean().optional(),
    status: z.enum([...REGISTRY_STATUSES, 'disabled']).optional(),
    owner: z.string().nullable().optional(),
    metadata: jsonObject.optional(),
  })
  .meta({ ref: 'IdentityHubAppBody' });

export const AppPatchSchema: z.ZodType = z
  .object({
    displayName: z.string().min(1).optional(),
    packageName: z.string().nullable().optional(),
    appKind: z.enum(APP_KINDS).nullable().optional(),
    repository: z.string().max(512).nullable().optional(),
    releaseEligible: z.boolean().optional(),
    status: z.enum([...REGISTRY_STATUSES, 'disabled']).optional(),
    owner: z.string().nullable().optional(),
    metadata: jsonObject.optional(),
  })
  .meta({ ref: 'IdentityHubAppPatch' });

export const AppSchema: z.ZodType = z
  .object({
    appId: z.string(),
    displayName: z.string(),
    packageName: z.string().nullable(),
    sourcePath: z.string().nullable(),
    sourceVersion: z.string().nullable(),
    sourceCommit: z.string().nullable(),
    appKind: z.enum(APP_KINDS).nullable(),
    repository: z.string().nullable(),
    releaseEligible: z.boolean(),
    status: z.enum(REGISTRY_STATUSES),
    owner: z.string().nullable(),
    metadata: jsonObject,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubApp' });

const catalogCommit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

export const AppCatalogSyncBodySchema: z.ZodType = z
  .object({
    schemaVersion: z.literal(1).optional(),
    sourceCommit: catalogCommit.nullable().optional(),
    exportedAt: z.iso.datetime().optional(),
    apps: z
      .array(
        z
          .object({
            appId: z.string().min(1).max(63),
            displayName: z.string().min(1).max(255).optional(),
            sourcePath: z.string().min(1).max(255),
            packageName: z.string().min(1).max(255),
            sourceVersion: z.string().min(1).max(128),
            sourceCommit: catalogCommit,
            appKind: z.enum(['system', 'business', 'demo']).optional(),
            releaseEligible: z.boolean().optional(),
            deploymentProfile: z.string().min(1).max(128).optional(),
          })
          .superRefine((app, context) => {
            const present = [
              app.appKind,
              app.releaseEligible,
              app.deploymentProfile,
            ].filter((value) => value !== undefined).length;
            if (present !== 0 && present !== 3) {
              context.addIssue({
                code: 'custom',
                message:
                  'appKind, releaseEligible, and deploymentProfile must all be set together.',
              });
            }
            if (
              typeof app.deploymentProfile === 'string' &&
              app.deploymentProfile !== app.deploymentProfile.trim()
            ) {
              context.addIssue({
                code: 'custom',
                message:
                  'deploymentProfile must not include surrounding whitespace.',
                path: ['deploymentProfile'],
              });
            }
          }),
      )
      .max(1000),
  })
  .meta({ ref: 'IdentityHubAppCatalogSyncBody' });

export const AppCatalogSyncResultSchema: z.ZodType = z
  .object({
    sourceCommit: catalogCommit.nullable(),
    created: z.array(z.string()),
    updated: z.array(z.string()),
    unchanged: z.array(z.string()),
    conflicts: z.array(
      z.object({
        appId: z.string(),
        packageName: z.string(),
        reason: z.enum(['PACKAGE_NAME_MISMATCH', 'PACKAGE_NAME_OWNED']),
        message: z.string(),
        existingAppId: z.string().nullable(),
        existingPackageName: z.string().nullable(),
      }),
    ),
  })
  .meta({ ref: 'IdentityHubAppCatalogSyncResult' });

const uriList = z.array(z.string()).nullable().optional();

const registryStatusInput = z.enum([...REGISTRY_STATUSES, 'disabled']);

export const DeploymentBodySchema: z.ZodType = z
  .object({
    deploymentId: z.string().min(1).optional(),
    environment: z.enum(DEPLOYMENT_ENVIRONMENTS),
    publicOrigin: z.string().nullable().optional(),
    oidcClientId: z.string().nullable().optional(),
    issuer: z.string().nullable().optional(),
    redirectUris: uriList,
    postLogoutRedirectUris: uriList,
    releaseId: z.string().nullable().optional(),
    currentReleaseId: z.string().nullable().optional(),
    releaseEligible: z.boolean().optional(),
    allowedHosts: z.array(z.string()).nullable().optional(),
    allowedArtifactSources: z.array(z.string()).nullable().optional(),
    identityMode: z.string().max(64).nullable().optional(),
    configProfile: z.string().max(128).nullable().optional(),
    status: registryStatusInput.optional(),
    metadata: jsonObject.optional(),
  })
  .meta({ ref: 'IdentityHubDeploymentBody' });

export const DeploymentPatchSchema: z.ZodType = z
  .object({
    environment: z.enum(DEPLOYMENT_ENVIRONMENTS).optional(),
    publicOrigin: z.string().nullable().optional(),
    oidcClientId: z.string().nullable().optional(),
    issuer: z.string().nullable().optional(),
    redirectUris: uriList,
    postLogoutRedirectUris: uriList,
    releaseId: z.string().nullable().optional(),
    currentReleaseId: z.string().nullable().optional(),
    releaseEligible: z.boolean().optional(),
    allowedHosts: z.array(z.string()).nullable().optional(),
    allowedArtifactSources: z.array(z.string()).nullable().optional(),
    identityMode: z.string().max(64).nullable().optional(),
    configProfile: z.string().max(128).nullable().optional(),
    status: registryStatusInput.optional(),
    metadata: jsonObject.optional(),
  })
  .meta({ ref: 'IdentityHubDeploymentPatch' });

export const DeploymentSchema: z.ZodType = z
  .object({
    deploymentId: z.string(),
    appId: z.string(),
    environment: z.enum(DEPLOYMENT_ENVIRONMENTS),
    publicOrigin: z.string().nullable(),
    oidcClientId: z.string().nullable(),
    issuer: z.string().nullable(),
    redirectUris: z.array(z.string()),
    postLogoutRedirectUris: z.array(z.string()),
    releaseId: z.string().nullable(),
    currentReleaseId: z.string().nullable(),
    releaseEligible: z.boolean(),
    allowedHosts: z.array(z.string()),
    allowedArtifactSources: z.array(z.string()),
    identityMode: z.string().nullable(),
    configProfile: z.string().nullable(),
    status: z.enum(REGISTRY_STATUSES),
    metadata: jsonObject,
    runtime: z
      .object({
        status: z.string().nullable(),
        deploymentId: z.string().nullable(),
        releaseId: z.string().nullable(),
        hostId: z.string().nullable(),
        version: z.string().nullable(),
        observedAt: z.iso.datetime().nullable(),
        operationId: z.string().nullable(),
        revision: z.number().int().nullable(),
        eventSequence: z.number().int().nullable(),
        errorCode: z.string().nullable(),
        errorMessage: z.string().nullable(),
      })
      .meta({ ref: 'IdentityHubDeploymentRuntime' }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubDeployment' });

export const RuntimeWritebackBodySchema: z.ZodType = z
  .object({
    appId: z.string().min(1),
    bindingId: z.string().min(1),
    operationId: z.string().min(1),
    operationRevision: z.number().int().positive(),
    eventSequence: z.number().int().positive(),
    runtimeStatus: z.enum(RUNTIME_STATUSES),
    releaseId: z.string().nullable(),
    releasesDeploymentId: z.string().nullable(),
    hostId: z.string().nullable(),
    version: z.string().nullable(),
    observedAt: z.iso.datetime(),
    operationOutcome: z.enum([
      'succeeded',
      'failed',
      'cancelled',
      'needsReview',
    ]),
    operationType: z.string().min(1).max(32),
    applyCurrentRelease: z.boolean(),
    errorCode: z.string().max(128).nullable(),
    errorMessage: z.string().max(1024).nullable(),
  })
  .meta({ ref: 'IdentityHubRuntimeWriteback' });

export const GrantMembershipSchema: z.ZodType = z
  .object({
    personId: z.string().min(1),
    status: z.enum(['invited', 'active']).optional(),
    source: z.enum(MEMBERSHIP_SOURCES).optional(),
    validFrom: z.iso.datetime().nullable().optional(),
    validTo: z.iso.datetime().nullable().optional(),
    reason: z.string().nullable().optional(),
  })
  .meta({ ref: 'IdentityHubGrantMembership' });

export const MembershipSchema: z.ZodType = z
  .object({
    membershipId: z.string(),
    personId: z.string(),
    deploymentId: z.string(),
    status: z.enum(MEMBERSHIP_STATUSES),
    source: z.enum(MEMBERSHIP_SOURCES),
    actorId: z.string().nullable(),
    validFrom: z.iso.datetime().nullable(),
    validTo: z.iso.datetime().nullable(),
    revision: z.number().int(),
    reason: z.string().nullable(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubMembership' });

export const AuditEventSchema: z.ZodType = z
  .object({
    eventId: z.string(),
    actorId: z.string().nullable(),
    personId: z.string().nullable(),
    providerId: z.string().nullable(),
    appId: z.string().nullable(),
    action: z.string(),
    result: z.string(),
    reason: z.string().nullable(),
    requestId: z.string().nullable(),
    details: z.record(z.string(), z.unknown()),
    createdAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubAuditEvent' });

export const ConflictSchema: z.ZodType = z
  .object({
    conflictId: z.string(),
    conflictType: z.string(),
    status: z.enum(CONFLICT_STATUSES),
    payload: z.record(z.string(), z.unknown()),
    personId: z.string().nullable(),
    providerId: z.string().nullable(),
    createdAt: z.iso.datetime(),
    resolvedAt: z.iso.datetime().nullable(),
  })
  .meta({ ref: 'IdentityHubConflict' });

export const ResolveConflictSchema: z.ZodType = z
  .object({ status: z.enum(['resolved', 'rejected']) })
  .meta({ ref: 'IdentityHubResolveConflict' });

export const ProviderHealthSchema: z.ZodType = z
  .object({
    ok: z.boolean(),
    checkedAt: z.iso.datetime(),
    detail: z.string().nullable(),
  })
  .meta({ ref: 'IdentityHubProviderHealth' });

const syncAction = z.enum(['create', 'link', 'update', 'conflict', 'skip']);

export const SyncProposalSchema: z.ZodType = z
  .object({
    externalId: z.string(),
    identityKey: z.string(),
    externalUsername: z.string().nullable(),
    displayName: z.string().nullable(),
    action: syncAction,
    personId: z.string().nullable(),
    reason: z.string().nullable(),
  })
  .meta({ ref: 'IdentityHubSyncProposal' });

export const SyncPreviewSchema: z.ZodType = z
  .object({
    providerId: z.string(),
    proposals: z.array(SyncProposalSchema),
  })
  .meta({ ref: 'IdentityHubSyncPreview' });

export const SyncFailureSchema: z.ZodType = z
  .object({
    externalId: z.string().nullable(),
    reason: z.string(),
  })
  .meta({ ref: 'IdentityHubSyncFailure' });

export const SyncStatsSchema: z.ZodType = z
  .object({
    created: z.number().int(),
    linked: z.number().int(),
    updated: z.number().int(),
    conflicts: z.number().int(),
    failed: z.number().int(),
    skipped: z.number().int(),
    failures: z.array(SyncFailureSchema),
  })
  .meta({ ref: 'IdentityHubSyncStats' });

export const SyncRunSchema: z.ZodType = z
  .object({
    batchId: z.string(),
    providerId: z.string(),
    status: z.enum(['running', 'succeeded', 'failed']),
    stats: SyncStatsSchema,
    startedAt: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
    error: z.string().nullable(),
  })
  .meta({ ref: 'IdentityHubSyncRun' });

export const PageMetaSchema: z.ZodType = z
  .object({
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  })
  .meta({ ref: 'IdentityHubPageMeta' });

export const StartOidcTestSchema: z.ZodType = z
  .strictObject({
    providerId: z.string().min(1).optional(),
  })
  .meta({ ref: 'IdentityHubStartOidcTest' });

export const OidcCallbackQuerySchema: z.ZodType = z
  .object({
    code: z.string().min(1),
    state: z.string().min(1),
  })
  .meta({ ref: 'IdentityHubOidcCallbackQuery' });

export const OidcCallbackParamsSchema: z.ZodType = z
  .object({ providerId: z.string().min(1) })
  .meta({ ref: 'IdentityHubOidcCallbackParams' });

export const OidcTestSessionParamsSchema: z.ZodType = z
  .object({ transactionId: z.string().min(1) })
  .meta({ ref: 'IdentityHubOidcTestSessionParams' });

export const OidcStartResultSchema: z.ZodType = z
  .object({
    authorizationUrl: z.string().url(),
    transactionId: z.string(),
  })
  .meta({ ref: 'IdentityHubOidcStartResult' });

export const OidcCallbackResultSchema: z.ZodType = z
  .object({
    providerId: z.string(),
    personId: z.string(),
    firstLogin: z.boolean(),
    repeatLogin: z.boolean(),
    issuerFingerprint: z.string(),
    subjectFingerprint: z.string(),
  })
  .meta({ ref: 'IdentityHubOidcCallbackResult' });

const oidcSessionOpen = z.object({
  status: z.enum(['pending', 'expired']),
  transactionId: z.string(),
  providerId: z.string(),
});

const oidcSessionConsumed = z.object({
  status: z.literal('consumed'),
  transactionId: z.string(),
  providerId: z.string(),
  personId: z.string().nullable(),
  firstLogin: z.boolean().nullable(),
  repeatLogin: z.boolean().nullable(),
  issuerFingerprint: z.string().nullable(),
  subjectFingerprint: z.string().nullable(),
});

export const OidcTestSessionSchema: z.ZodType = z
  .union([oidcSessionOpen, oidcSessionConsumed])
  .meta({ ref: 'IdentityHubOidcTestSession' });

export const OrganizationParamsSchema: z.ZodType = z
  .object({ organizationId: z.string().min(1) })
  .meta({ ref: 'IdentityHubOrganizationParams' });

export const DepartmentParamsSchema: z.ZodType = z
  .object({ departmentId: z.string().min(1) })
  .meta({ ref: 'IdentityHubDepartmentParams' });

export const DepartmentListQuerySchema: z.ZodType = z
  .object({
    page,
    pageSize,
    organizationId: z.string().min(1).optional(),
  })
  .meta({ ref: 'IdentityHubDepartmentListQuery' });

export const OrganizationBodySchema: z.ZodType = z
  .object({
    displayName: z.string().min(1),
    code: z.string().max(64).nullable().optional(),
    parentId: z.string().nullable().optional(),
    status: z.enum(ORGANIZATION_STATUSES).optional(),
  })
  .meta({ ref: 'IdentityHubOrganizationBody' });

export const OrganizationPatchSchema: z.ZodType = z
  .object({
    displayName: z.string().min(1).optional(),
    code: z.string().max(64).nullable().optional(),
    parentId: z.string().nullable().optional(),
    status: z.enum(ORGANIZATION_STATUSES).optional(),
  })
  .meta({ ref: 'IdentityHubOrganizationPatch' });

export const OrganizationSchema: z.ZodType = z
  .object({
    organizationId: z.string(),
    displayName: z.string(),
    code: z.string().nullable(),
    parentId: z.string().nullable(),
    status: z.enum(ORGANIZATION_STATUSES),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubOrganization' });

export const DepartmentBodySchema: z.ZodType = z
  .object({
    organizationId: z.string().min(1),
    displayName: z.string().min(1),
    code: z.string().max(64).nullable().optional(),
    ownerPersonId: z.string().nullable().optional(),
    parentId: z.string().nullable().optional(),
    status: z.enum(ORGANIZATION_STATUSES).optional(),
  })
  .meta({ ref: 'IdentityHubDepartmentBody' });

export const DepartmentPatchSchema: z.ZodType = z
  .object({
    organizationId: z.string().min(1).optional(),
    displayName: z.string().min(1).optional(),
    code: z.string().max(64).nullable().optional(),
    ownerPersonId: z.string().nullable().optional(),
    parentId: z.string().nullable().optional(),
    status: z.enum(ORGANIZATION_STATUSES).optional(),
  })
  .meta({ ref: 'IdentityHubDepartmentPatch' });

export const DepartmentSchema: z.ZodType = z
  .object({
    departmentId: z.string(),
    organizationId: z.string(),
    displayName: z.string(),
    code: z.string().nullable(),
    ownerPersonId: z.string().nullable(),
    parentId: z.string().nullable(),
    status: z.enum(ORGANIZATION_STATUSES),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubDepartment' });

export const PersonDetailSchema: z.ZodType = z
  .object({
    person: PersonSchema,
    identities: z.array(IdentitySchema),
    memberships: z.array(MembershipSchema),
    auditEvents: z.array(AuditEventSchema),
  })
  .meta({ ref: 'IdentityHubPersonDetail' });

export const PauseMembershipSchema: z.ZodType = z
  .object({
    reason: z.string().nullable().optional(),
  })
  .meta({ ref: 'IdentityHubPauseMembership' });

export const BatchMembershipSchema: z.ZodType = z
  .object({
    personIds: z.array(z.string().min(1)).min(1).max(100),
    status: z.enum(['invited', 'active']).optional(),
    source: z.enum(MEMBERSHIP_SOURCES).optional(),
    validFrom: z.iso.datetime().nullable().optional(),
    validTo: z.iso.datetime().nullable().optional(),
    reason: z.string().nullable().optional(),
  })
  .meta({ ref: 'IdentityHubBatchMembership' });

const membershipBatchError = z
  .object({
    status: z.string(),
    reason: z.string(),
    message: z.string(),
  })
  .meta({ ref: 'IdentityHubMembershipBatchError' });

export const MembershipBatchResultSchema: z.ZodType = z
  .object({
    results: z.array(
      z.union([
        z.object({
          personId: z.string(),
          ok: z.literal(true),
          membership: MembershipSchema,
        }),
        z.object({
          personId: z.string(),
          ok: z.literal(false),
          error: membershipBatchError,
        }),
      ]),
    ),
  })
  .meta({ ref: 'IdentityHubMembershipBatchResult' });

export const DeploymentApiKeySchema: z.ZodType = z
  .object({
    deploymentId: z.string(),
    apiKey: z.string(),
  })
  .meta({ ref: 'IdentityHubDeploymentApiKey' });

export const ResolveIdentitySchema: z.ZodType = z
  .object({
    issuer: z.string().min(1),
    subject: z.string().min(1),
  })
  .meta({ ref: 'IdentityHubResolveIdentity' });

export const BrokerAccountBodySchema: z.ZodType = z
  .object({
    brokerId: z.string().min(1),
    email: z.string().nullable().optional(),
    username: z.string().nullable().optional(),
  })
  .meta({ ref: 'IdentityHubBrokerAccountBody' });

export const BrokerMappingParamsSchema: z.ZodType = z
  .object({ mappingId: z.string().min(1) })
  .meta({ ref: 'IdentityHubBrokerMappingParams' });

export const BrokerSubjectSchema: z.ZodType = z
  .object({
    mappingId: z.string(),
    brokerId: z.string(),
    brokerIssuer: z.string(),
    brokerSubject: z.string(),
    personId: z.string(),
    status: z.string(),
    revision: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubBrokerSubject' });

export const BrokerAccountSchema: z.ZodType = z
  .object({
    mappingId: z.string(),
    brokerId: z.string(),
    brokerIssuer: z.string(),
    brokerSubject: z.string(),
    personId: z.string(),
    status: z.string(),
    revision: z.number().int(),
    outcome: z.enum(['created', 'invited', 'linked']),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubBrokerAccount' });

export const RegisterClientBodySchema: z.ZodType = z
  .object({
    brokerId: z.string().min(1),
    redirectUris: z.array(z.string().url()).min(1),
    postLogoutRedirectUris: z.array(z.string().url()).optional(),
  })
  .meta({ ref: 'IdentityHubRegisterClientBody' });

export const RegisteredClientSchema: z.ZodType = z
  .object({
    deploymentId: z.string(),
    brokerId: z.string(),
    clientId: z.string(),
    clientSecret: z
      .string()
      .meta({ description: 'Returned once. Not stored in the hub.' }),
    clientSecretRef: z
      .string()
      .meta({ description: 'Placeholder reference. Not the secret.' }),
  })
  .meta({ ref: 'IdentityHubRegisteredClient' });

export const MembershipStatusBodySchema: z.ZodType = z
  .object({
    personIds: z.array(z.string().min(1).max(64)).min(1).max(200),
  })
  .meta({ ref: 'IdentityHubMembershipStatusBody' });

export const MembershipStatusItemSchema: z.ZodType = z
  .object({
    personId: z.string(),
    personStatus: z.string(),
    membershipStatus: z.string(),
    personVersion: z.number().int(),
    membershipRevision: z.number().int(),
  })
  .meta({ ref: 'IdentityHubMembershipStatusItem' });

export const MembershipStatusListSchema: z.ZodType = z
  .array(MembershipStatusItemSchema)
  .meta({ ref: 'IdentityHubMembershipStatusList' });

const admissionManifest = z.strictObject({
  packageName: z.string().optional(),
  version: z.string().optional(),
  digest: z.string().optional(),
});

const admissionAttestation = z.strictObject({
  /** Transitional. A structured attestation object is the evidence. */
  verified: z.boolean().optional(),
  source: z.string().optional(),
  repository: z.string().optional(),
  branch: z.string().optional(),
  commitSha: z.string().optional(),
  packageName: z.string().optional(),
  appId: z.string().optional(),
  buildVersion: z.string().optional(),
  artifactSha256: z.string().optional(),
  builder: z.string().optional(),
  workflowId: z.string().optional(),
  buildTimestamp: z.string().optional(),
  signature: z.string().optional(),
  keyId: z.string().optional(),
  /** Unsigned. The Hub rejects it when it disagrees with the signed builder. */
  issuer: z.string().optional(),
  /** Unsigned. The Hub rejects it when it disagrees with the signed branch. */
  ref: z.string().optional(),
});

/**
 * Control sends server-assembled evidence refs. Caller booleans remain so an
 * older body still validates. The Hub fails a check when both the ref and the
 * transitional boolean are missing.
 */
export const EvaluateReleaseAdmissionSchema: z.ZodType = z
  .strictObject({
    deploymentId: z.string().min(1),
    operationId: z.string().min(1).optional(),
    attemptId: z.string().min(1).optional(),
    leaseGeneration: z.number().int().nonnegative().optional(),
    bindingId: z.string().min(1).optional(),
    releaseId: z.string().min(1).optional(),
    policyHash: z.string().min(1).optional(),
    targetReleaseId: z.string().optional(),
    versionRelation: z
      .enum(['initial', 'upgrade', 'same', 'downgrade'])
      .optional(),
    policy: z
      .strictObject({
        repository: z.string().optional(),
        branch: z.string().optional(),
        commit: z.string().optional(),
      })
      .optional(),
    artifact: z
      .strictObject({
        repository: z.string().optional(),
        branch: z.string().optional(),
        commit: z.string().optional(),
        packageName: z.string().optional(),
        appId: z.string().optional(),
        artifactDigest: z.string().optional(),
        trustedSource: z.string().optional(),
        manifest: admissionManifest.optional(),
        buildAttestation: admissionAttestation.optional(),
      })
      .optional(),
    host: z
      .strictObject({
        hostId: z.string().optional(),
        healthy: z.boolean().optional(),
        capacityOk: z.boolean().optional(),
        evidence: z
          .strictObject({
            status: z.string().optional(),
            observedAt: z.string().optional(),
            capacity: z.string().optional(),
          })
          .optional(),
      })
      .optional(),
    publisher: z
      .strictObject({
        actorId: z.string().optional(),
        permitted: z.boolean().optional(),
        decisionRef: z
          .strictObject({
            assignmentId: z.string().optional(),
            bindingId: z.string().optional(),
          })
          .optional(),
      })
      .optional(),
    approval: z
      .strictObject({
        approvalId: z.string().optional(),
        approved: z.boolean().optional(),
        required: z.boolean().optional(),
        requestRef: z
          .strictObject({
            requestId: z.string().optional(),
            decision: z.enum(['approved', 'rejected', 'cancelled']).optional(),
            approverId: z.string().optional(),
            decidedAt: z.string().optional(),
          })
          .optional(),
      })
      .optional(),
    migration: z
      .strictObject({
        risk: z.string().optional(),
        backup: z.string().optional(),
        rollback: z.string().optional(),
      })
      .optional(),
  })
  .meta({ ref: 'IdentityHubEvaluateReleaseAdmission' });

export const AdmissionCheckSchema: z.ZodType = z
  .object({
    name: z.string(),
    pass: z.boolean(),
    detail: z.string(),
  })
  .meta({ ref: 'IdentityHubAdmissionCheck' });

export const AdmissionDecisionSchema: z.ZodType = z
  .object({
    decisionId: z.string(),
    deploymentId: z.string(),
    operationId: z.string().nullable(),
    bindingId: z.string().nullable(),
    releaseId: z.string().nullable(),
    artifactDigest: z.string().nullable(),
    policyHash: z.string().nullable(),
    leaseGeneration: z.number().int().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    input: z.record(z.string(), z.unknown()),
    checks: z.array(AdmissionCheckSchema),
    outcome: z.enum(['approved', 'rejected']),
    reason: z.string().nullable(),
    actorId: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubAdmissionDecision' });

export const AdmissionDecisionParamsSchema: z.ZodType = z
  .object({
    decisionId: z.string().min(1),
  })
  .meta({ ref: 'IdentityHubAdmissionDecisionParams' });

export const AdmissionDecisionListQuerySchema: z.ZodType = z
  .object({
    page,
    pageSize,
    deploymentId: z.string().min(1).optional(),
  })
  .meta({ ref: 'IdentityHubAdmissionDecisionListQuery' });

export const ResolveResultSchema: z.ZodType = z
  .object({
    personId: z.string(),
    personRevision: z.number().int(),
    version: z.number().int(),
    membershipRevision: z.number().int(),
    deploymentId: z.string(),
    appId: z.string(),
    displayName: z.string(),
    email: z.string().nullable(),
    username: z.string().nullable(),
    employeeNo: z.string().nullable(),
    mobile: z.string().nullable(),
    organizationId: z.string().nullable(),
    departmentId: z.string().nullable(),
    status: z.literal('active'),
  })
  .meta({ ref: 'IdentityHubResolveResult' });

export const PermissionActionInputSchema: z.ZodType = z
  .object({
    key: z.string().min(1).max(64),
    name: z.string().min(1).max(255),
  })
  .meta({ ref: 'IdentityHubPermissionActionInput' });

export const PermissionResourceInputSchema: z.ZodType = z
  .object({
    resource: z.string().min(1).max(64),
    name: z.string().min(1).max(255),
    actions: z.array(PermissionActionInputSchema).min(1),
    scopes: z.array(z.string().min(1)).optional(),
  })
  .meta({ ref: 'IdentityHubPermissionResourceInput' });

export const ManifestBodySchema: z.ZodType = z
  .object({
    packageName: z.string().min(1).max(255),
    appVersion: z.string().min(1).max(64).optional(),
    manifestVersion: z.number().int().min(1),
    permissions: z.array(PermissionResourceInputSchema).min(1),
  })
  .meta({ ref: 'IdentityHubManifestBody' });

export const ManifestSchema: z.ZodType = z
  .object({
    manifestId: z.string(),
    appId: z.string(),
    packageName: z.string(),
    appVersion: z.string(),
    manifestVersion: z.number().int(),
    digest: z.string(),
    payload: z.unknown(),
    status: z.string(),
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubManifest' });

export const RolePermissionInputSchema: z.ZodType = z
  .object({
    resourceKey: z.string().min(1).max(64),
    actionKey: z.string().min(1).max(64),
    dataScope: z.string().max(64).nullable().optional(),
    fieldScope: z.array(z.string().min(1)).nullable().optional(),
  })
  .meta({ ref: 'IdentityHubRolePermissionInput' });

export const RoleBodySchema: z.ZodType = z
  .object({
    roleKey: z.string().min(1).max(64),
    displayName: z.string().min(1).max(255),
    status: z.enum(ROLE_STATUSES).optional(),
    permissions: z.array(RolePermissionInputSchema).min(1),
  })
  .meta({ ref: 'IdentityHubRoleBody' });

export const RolePatchSchema: z.ZodType = z
  .object({
    displayName: z.string().min(1).max(255).optional(),
    status: z.enum(ROLE_STATUSES).optional(),
    permissions: z.array(RolePermissionInputSchema).min(1).optional(),
  })
  .meta({ ref: 'IdentityHubRolePatch' });

export const RoleParamsSchema: z.ZodType = z
  .object({
    appId: z.string().min(1),
    roleKey: z.string().min(1),
  })
  .meta({ ref: 'IdentityHubRoleParams' });

export const RolePermissionSchema: z.ZodType = z
  .object({
    bindingId: z.string(),
    resourceKey: z.string(),
    actionKey: z.string(),
    dataScope: z.string().nullable(),
    fieldScope: z.array(z.string()).nullable(),
    status: z.string(),
  })
  .meta({ ref: 'IdentityHubRolePermission' });

export const RoleSchema: z.ZodType = z
  .object({
    roleId: z.string(),
    appId: z.string(),
    roleKey: z.string(),
    displayName: z.string(),
    status: z.enum(ROLE_STATUSES),
    revision: z.number().int(),
    permissions: z.array(RolePermissionSchema),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubRole' });

export const AssignmentBodySchema: z.ZodType = z
  .object({
    roleKey: z.string().min(1),
    subjectType: z.enum(ASSIGNMENT_SUBJECT_TYPES),
    subjectId: z.string().min(1),
    source: z.enum(ASSIGNMENT_SOURCES).optional(),
    validFrom: z.iso.datetime().nullable().optional(),
    validTo: z.iso.datetime().nullable().optional(),
    reason: z.string().max(512).nullable().optional(),
  })
  .meta({ ref: 'IdentityHubAssignmentBody' });

export const AssignmentParamsSchema: z.ZodType = z
  .object({
    appId: z.string().min(1),
    assignmentId: z.string().min(1),
  })
  .meta({ ref: 'IdentityHubAssignmentParams' });

export const AssignmentListQuerySchema: z.ZodType = z
  .object({
    page,
    pageSize,
    subjectId: z.string().min(1).optional(),
    roleKey: z.string().min(1).optional(),
    status: z.enum(ASSIGNMENT_STATUSES).optional(),
  })
  .meta({ ref: 'IdentityHubAssignmentListQuery' });

export const AssignmentSchema: z.ZodType = z
  .object({
    assignmentId: z.string(),
    appId: z.string(),
    roleKey: z.string(),
    subjectType: z.enum(ASSIGNMENT_SUBJECT_TYPES),
    subjectId: z.string(),
    status: z.enum(ASSIGNMENT_STATUSES),
    source: z.enum(ASSIGNMENT_SOURCES),
    validFrom: z.iso.datetime().nullable(),
    validTo: z.iso.datetime().nullable(),
    revision: z.number().int(),
    reason: z.string().nullable(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubAssignment' });

export const PolicyPublishBodySchema: z.ZodType = z
  .object({
    deploymentId: z.string().min(1).optional(),
    reason: z.string().max(512).nullable().optional(),
  })
  .meta({ ref: 'IdentityHubPolicyPublishBody' });

export const PolicyListQuerySchema: z.ZodType = z
  .object({
    page,
    pageSize,
    deploymentId: z.string().min(1).optional(),
  })
  .meta({ ref: 'IdentityHubPolicyListQuery' });

export const PolicySchema: z.ZodType = z
  .object({
    policyId: z.string(),
    appId: z.string(),
    deploymentId: z.string(),
    policyRevision: z.number().int(),
    manifestVersion: z.number().int(),
    policyDigest: z.string(),
    payload: z.unknown(),
    publishedBy: z.string().nullable(),
    reason: z.string().nullable(),
    publishedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubPolicy' });

export const PolicyDeliverySchema: z.ZodType = z
  .object({
    deliveryId: z.string(),
    policyId: z.string(),
    deploymentId: z.string(),
    status: z.enum(POLICY_DELIVERY_STATUSES),
    attempts: z.number().int(),
    lastError: z.string().nullable(),
    acknowledgedRevision: z.number().int().nullable(),
    acknowledgedAt: z.iso.datetime().nullable(),
    lastAttemptAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubPolicyDelivery' });

export const PolicyPublishResultSchema: z.ZodType = z
  .object({
    policies: z.array(PolicySchema),
    deliveries: z.array(PolicyDeliverySchema),
  })
  .meta({ ref: 'IdentityHubPolicyPublishResult' });

export const PolicySyncSchema: z.ZodType = z
  .object({
    deploymentId: z.string(),
    latest: PolicySchema.nullable(),
    delivery: PolicyDeliverySchema.nullable(),
  })
  .meta({ ref: 'IdentityHubPolicySync' });

export const PolicyAckBodySchema: z.ZodType = z
  .object({
    deploymentId: z.string().min(1),
    policyRevision: z.number().int().min(1),
    policyDigest: z.string().min(1),
    status: z.enum(['acknowledged', 'failed']),
    error: z.string().max(2000).nullable().optional(),
  })
  .meta({ ref: 'IdentityHubPolicyAckBody' });

export const AuthorizedAppSchema: z.ZodType = z
  .object({
    appId: z.string(),
    deploymentId: z.string(),
    displayName: z.string(),
    publicOrigin: z.string().nullable(),
    membershipStatus: z.string(),
    personStatus: z.string(),
  })
  .meta({ ref: 'IdentityHubAuthorizedApp' });

export const PortalAuthorizedAppsBodySchema: z.ZodType = z
  .object({
    personId: z.string().min(1),
  })
  .meta({ ref: 'IdentityHubPortalAuthorizedAppsBody' });

export const AppIdAliasSchema: z.ZodType = z
  .object({
    aliasAppId: z.string(),
    canonicalAppId: z.string(),
    aliasPackageName: z.string().nullable(),
    canonicalPackageName: z.string().nullable(),
    batchId: z.string(),
    actorId: z.string().nullable(),
    reason: z.string().nullable(),
    effectiveAt: z.iso.datetime(),
  })
  .meta({ ref: 'IdentityHubAppIdAlias' });

export const AppIdMigrateBodySchema: z.ZodType = z
  .object({
    dryRun: z.boolean().optional(),
  })
  .meta({ ref: 'IdentityHubAppIdMigrateBody' });

export const AppIdMigrateResultSchema: z.ZodType = z
  .object({
    batchId: z.string(),
    action: z.enum([
      'create-canonical',
      'rename-alias',
      'already-canonical',
      'conflict',
    ]),
    aliasAppId: z.string(),
    canonicalAppId: z.string(),
    idempotent: z.boolean(),
  })
  .meta({ ref: 'IdentityHubAppIdMigrateResult' });

export const AppIdMigratePreviewSchema: z.ZodType = z
  .object({
    alias: z.object({
      aliasAppId: z.string(),
      canonicalAppId: z.string(),
      aliasPackageName: z.string(),
      canonicalPackageName: z.string(),
    }),
    currentAppId: z.string().nullable(),
    canonicalAppId: z.string().nullable(),
    action: z.enum([
      'create-canonical',
      'rename-alias',
      'already-canonical',
      'conflict',
    ]),
    message: z.string(),
  })
  .meta({ ref: 'IdentityHubAppIdMigratePreview' });
