import { z } from 'zod';

import {
  IDENTITY_MODES,
  PUBLISHER_ASSIGNMENT_ROLES,
  type AdoptDryRunView,
  type BindingView,
  type CreateBindingInput,
  type CreateOperationInput,
  type GrantPublisherInput,
  type HubPolicySnapshot,
  type OperationView,
  type PublisherAssignmentView,
  type ReconcileOperationInput,
  type RetryOperationInput,
} from '../model.js';

const id = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,128}$/u)
  .describe('A stable identifier.');

const pageQuery = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const ListQuerySchema: z.ZodType = pageQuery.meta({
  ref: 'EnterpriseDeploymentListQuery',
});

export const BindingParamsSchema: z.ZodType = z
  .object({
    bindingId: id,
  })
  .meta({ ref: 'EnterpriseDeploymentBindingParams' });

export const OperationParamsSchema: z.ZodType = z
  .object({
    operationId: id,
  })
  .meta({ ref: 'EnterpriseDeploymentOperationParams' });

const publisherUserId = z.string().min(1).max(64).describe('Control user id.');

export const PublisherParamsSchema: z.ZodType = z
  .object({
    bindingId: id,
    userId: publisherUserId,
  })
  .meta({ ref: 'EnterpriseDeploymentPublisherParams' });

export const GrantPublisherBodySchema: z.ZodType<GrantPublisherInput> = z
  .strictObject({
    userId: publisherUserId,
    role: z.enum(PUBLISHER_ASSIGNMENT_ROLES),
  })
  .meta({ ref: 'EnterpriseDeploymentGrantPublisherBody' });

export const IdempotencyHeaderSchema: z.ZodType = z.object({
  'idempotency-key': z
    .string()
    .min(1)
    .max(128)
    .describe('Idempotency key, 1 to 128 characters.'),
});

export const CreateBindingBodySchema: z.ZodType<CreateBindingInput> =
  z.strictObject({
    appId: id.describe('Logical application id.'),
    environmentId: id.describe('Release environment id.'),
    identityMode: z.enum(IDENTITY_MODES),
    publicBaseUrl: z.string().url().max(512),
    releaseAppId: id.optional().describe('Existing release application id.'),
    configProfileId: z.string().min(1).max(128).optional(),
    hubDeploymentId: id
      .optional()
      .describe(
        'Identity Hub deployment id. Required for enterprise mode and rejected for local mode.',
      ),
  });

export const AdoptBodySchema: z.ZodType = z
  .strictObject({
    releaseAppId: id,
    hubDeploymentId: id.optional(),
    expectedRevision: z.number().int().positive(),
    dryRun: z.boolean(),
    confirmed: z.boolean(),
  })
  .meta({ ref: 'EnterpriseDeploymentAdoptBody' });

const reasonBody = z.strictObject({
  reason: z.string().min(1).max(500),
});

const artifactBody = z.strictObject({
  releaseId: z.string().min(1).max(128),
  checksum: z.string().min(1).max(128),
  sourceCommit: z.string().min(1).max(128),
});

const revision = z.number().int().positive();

function operationBody(
  type: CreateOperationInput['type'],
  parameters: z.ZodType,
) {
  return z.strictObject({
    type: z.literal(type),
    expectedRevision: revision,
    parameters,
  });
}

export const CreateOperationBodySchema: z.ZodType = z.discriminatedUnion(
  'type',
  [
    operationBody('deploy', artifactBody),
    operationBody('upgrade', artifactBody),
    operationBody(
      'rollback',
      z.strictObject({
        targetReleaseExecutionId: z.string().min(1).max(128),
      }),
    ),
    operationBody(
      'start',
      z.strictObject({
        reason: z.string().min(1).max(500),
        runtimeRevision: z.number().int().positive().optional(),
      }),
    ),
    operationBody(
      'stop',
      z.strictObject({
        reason: z.string().min(1).max(500),
        runtimeRevision: z.number().int().positive().optional(),
      }),
    ),
    operationBody(
      'restart',
      z.strictObject({
        reason: z.string().min(1).max(500),
        runtimeRevision: z.number().int().positive().optional(),
      }),
    ),
    operationBody(
      'disable',
      z.strictObject({
        reason: z.string().min(1).max(500),
        confirmed: z.literal(true),
      }),
    ),
    operationBody(
      'enable',
      z.strictObject({
        reason: z.string().min(1).max(500),
        confirmed: z.literal(true),
      }),
    ),
    operationBody(
      'updateConfig',
      z.strictObject({
        configProfileId: z.string().min(1).max(128),
        expectedConfigRevision: z.number().int().positive(),
        summary: z.string().min(1).max(500),
      }),
    ),
    operationBody('rotateIdentity', reasonBody),
  ],
);

export const RetryBodySchema: z.ZodType<RetryOperationInput> = z.strictObject({
  expectedRevision: z.number().int().positive(),
  reason: z.string().min(1).max(500),
});

export const ReconcileBodySchema: z.ZodType<ReconcileOperationInput> =
  z.strictObject({
    reason: z.string().min(1).max(500),
  });

export const HubPolicySnapshotSchema: z.ZodType<HubPolicySnapshot> = z
  .object({
    deploymentId: z.string(),
    appId: z.string(),
    environment: z.string(),
    status: z.string(),
    releaseEligible: z.boolean(),
    appReleaseEligible: z.boolean(),
    allowedHosts: z.array(z.string()),
    allowedArtifactSources: z.array(z.string()),
    identityMode: z.string().nullable(),
    configProfile: z.string().nullable(),
    hostScopeId: z.string(),
  })
  .meta({ ref: 'EnterpriseDeploymentHubPolicySnapshot' });

export const BindingSchema: z.ZodType<BindingView> = z
  .object({
    bindingId: z.string(),
    logicalAppId: z.string(),
    environmentId: z.string(),
    releaseAppId: z.string().nullable(),
    hostScopeId: z.string(),
    hubDeploymentId: z.string().nullable(),
    hubEnvironment: z.string().nullable(),
    hubPolicySnapshot: HubPolicySnapshotSchema.nullable(),
    identityMode: z.enum(IDENTITY_MODES),
    identityState: z.enum(['pending', 'active', 'disabled']),
    configRevision: z.number().int(),
    lifecycleRevision: z.number().int(),
    status: z.enum(['pending', 'active', 'disabled', 'needsReview']),
    currentDeploymentId: z.string().nullable(),
    currentReleaseId: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'EnterpriseDeploymentBinding' });

export const OperationSchema: z.ZodType<OperationView> = z
  .object({
    operationId: z.string(),
    bindingId: z.string(),
    type: z.string(),
    state: z.enum([
      'pending',
      'running',
      'waitingApproval',
      'succeeded',
      'failed',
      'needsReview',
      'cancelled',
    ]),
    step: z.string(),
    attempt: z.number().int(),
    externalRefs: z.record(z.string(), z.unknown()),
    revision: z.number().int(),
    traceId: z.string(),
    error: z
      .object({
        reason: z.string(),
        retryable: z.boolean(),
        step: z.string(),
      })
      .nullable(),
    actorId: z.string().nullable(),
    createdAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
    nextAttemptAt: z.iso.datetime().nullable(),
  })
  .meta({ ref: 'EnterpriseDeploymentOperation' });

export const AdoptDryRunSchema: z.ZodType<AdoptDryRunView> = z
  .object({
    dryRun: z.literal(true),
    bindingId: z.string(),
    conflicts: z.array(
      z.object({
        code: z.string(),
        message: z.string(),
      }),
    ),
    proposed: z.object({
      releaseAppId: z.string(),
      hubDeploymentId: z.string().nullable(),
      hostScopeId: z.string(),
      environmentId: z.string(),
    }),
    target: z.object({
      binding: BindingSchema,
      releaseApp: z
        .object({
          id: z.string(),
          environmentId: z.string(),
          name: z.string(),
        })
        .nullable(),
    }),
  })
  .meta({ ref: 'EnterpriseDeploymentAdoptDryRun' });

export const PublisherAssignmentSchema: z.ZodType<PublisherAssignmentView> = z
  .object({
    assignmentId: z.string(),
    bindingId: z.string(),
    userId: z.string(),
    role: z.enum(PUBLISHER_ASSIGNMENT_ROLES),
    grantedBy: z.string().nullable(),
    grantedAt: z.iso.datetime(),
    revokedAt: z.iso.datetime().nullable(),
    revision: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ ref: 'EnterpriseDeploymentPublisherAssignment' });

export const ListMetaSchema: z.ZodType = z
  .object({
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  })
  .meta({ ref: 'EnterpriseDeploymentListMeta' });
