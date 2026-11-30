import { randomUUID } from 'node:crypto';

import {
  isUniqueConstraintViolation,
  type DatabaseConnection,
  type DatabaseManager,
} from '@nocobase/db';

import { deploymentError } from '../errors.js';
import { createTraceId, payloadHash } from '../hash.js';
import {
  ACTIVE_OPERATION_STATES,
  CREATE_OPERATION_TYPE,
  PUBLISHER_ASSIGNMENT_ROLES,
  RETRYABLE_OPERATION_STATES,
  isExecutableOperationType,
  isOrdinaryRetryable,
  isSafeSideEffectState,
  type AdoptDryRunView,
  type AdoptInput,
  type BindingStatus,
  type BindingView,
  type CreateBindingInput,
  type CreateOperationInput,
  type GrantPublisherInput,
  type HubPolicySnapshot,
  type IdentityMode,
  type IdentityState,
  type OperationState,
  type OperationView,
  type Page,
  type PublisherAssignmentRole,
  type PublisherAssignmentView,
  type ReconcileOperationInput,
  type RetryOperationInput,
} from '../model.js';
import {
  iso,
  isoOrNull,
  readJson,
  text,
  textOrNull,
  toDate,
  toDateOrNull,
  toInt,
  writeJson,
} from '../rows.js';
import { BindingWriteSerializer } from '../serializer.js';
import { tables } from '../tables.js';
import {
  CONTROL_BRIDGE_SERVICE_ID,
  HUB_VALIDATION,
  LOCAL_ONLY_VALIDATION,
  type HubRegistryPort,
  type ReleaseAppSnapshot,
  type ReleasesPort,
} from './ports.js';

export interface EnterpriseDeploymentServiceOptions {
  readonly database: DatabaseManager;
  readonly releases: ReleasesPort;
  readonly hub: HubRegistryPort;
  /** Release environment id → Hub environment. Missing entries fail closed. */
  readonly environmentMap?: Readonly<Record<string, string>>;
  /** When true, local mode also fails if the Hub client is not configured. */
  readonly hubRequired?: boolean;
  readonly ids?: () => string;
  readonly now?: () => Date;
  readonly serializer?: BindingWriteSerializer;
}

interface HubLink {
  readonly validation: typeof LOCAL_ONLY_VALIDATION | typeof HUB_VALIDATION;
  readonly hubDeploymentId: string | null;
  readonly hubEnvironment: string | null;
  readonly hubPolicySnapshot: HubPolicySnapshot | null;
}

interface Actor {
  readonly actorId: string | null;
  readonly traceId?: string;
}

interface PublisherRow {
  readonly assignmentId: string;
  readonly bindingId: string;
  readonly userId: string;
  readonly role: PublisherAssignmentRole;
  readonly grantedBy: string | null;
  readonly grantedAt: Date;
  readonly revokedAt: Date | null;
  readonly revision: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

interface OperationRow {
  readonly operationId: string;
  readonly bindingId: string;
  readonly type: string;
  readonly idempotencyKey: string;
  readonly payloadHash: string;
  readonly desiredRevision: number;
  readonly state: OperationState;
  readonly step: string;
  readonly attempt: number;
  readonly externalRefs: Readonly<Record<string, unknown>>;
  readonly lastErrorReason: string | null;
  readonly actorId: string | null;
  readonly traceId: string;
  readonly nextAttemptAt: Date | null;
  readonly createdAt: Date;
  readonly finishedAt: Date | null;
}

/**
 * Bindings and operations. Writes are idempotent, compare-and-swap on
 * `lifecycleRevision`, and serialized to one active write per binding.
 * Confirmed adopt stays `needsReview`. Lifecycle operations are queued
 * `pending` for the executor. A safe retry inserts a new attempt and leaves
 * the failed row unchanged. Unsupported types are rejected.
 */
export class EnterpriseDeploymentService {
  private readonly ids: () => string;
  private readonly now: () => Date;
  private readonly serializer: BindingWriteSerializer;

  public constructor(
    private readonly options: EnterpriseDeploymentServiceOptions,
  ) {
    this.ids = options.ids ?? randomUUID;
    this.now = options.now ?? (() => new Date());
    this.serializer = options.serializer ?? new BindingWriteSerializer();
  }

  public async listBindings(query: {
    page: number;
    pageSize: number;
    /** Omit or `'all'` to list every binding. An empty array lists nothing. */
    visibleBindingIds?: readonly string[] | 'all';
  }): Promise<Page<BindingView>> {
    const scope = query.visibleBindingIds;
    if (scope && scope !== 'all' && scope.length === 0) {
      return {
        items: [],
        total: 0,
        page: query.page,
        pageSize: query.pageSize,
      };
    }
    const connection = this.connection();
    let selected = connection.query
      .selectFrom(tables.bindings)
      .selectAll()
      .orderBy('createdAt', 'desc');
    if (scope && scope !== 'all') {
      selected = selected.where('bindingId', 'in', [...scope]);
    }
    const [rows, total] = await Promise.all([
      selected
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize)
        .execute(),
      this.countBindings(connection, scope),
    ]);
    return {
      items: rows.map((row) => toBinding(row as Record<string, unknown>)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  public async getBinding(bindingId: string): Promise<BindingView> {
    const row = await this.findBinding(bindingId);
    if (!row) {
      throw deploymentError(
        'NOT_FOUND',
        'BINDING_NOT_FOUND',
        'The deployment binding was not found.',
      );
    }
    return row;
  }

  /** Active assignments. A revoked row stays in the table and is omitted here. */
  public async listPublishers(
    bindingId: string,
  ): Promise<readonly PublisherAssignmentView[]> {
    await this.getBinding(bindingId);
    const rows = await this.connection()
      .query.selectFrom(tables.publishers)
      .selectAll()
      .where('bindingId', '=', bindingId)
      .where('revokedAt', 'is', null)
      .orderBy('grantedAt', 'desc')
      .execute();
    return rows.map((row) => toPublisher(decodePublisher(row)));
  }

  /**
   * Assigns or restores a publisher. The same user on the same binding updates
   * the existing row. Callers must already have `manage`.
   */
  public async grantPublisher(
    actor: Actor,
    bindingId: string,
    input: GrantPublisherInput,
  ): Promise<PublisherAssignmentView> {
    assertPublisherInput(input);
    return this.options.database.transaction(async (connection) => {
      await this.requireBinding(bindingId, connection);
      const existing = await this.findPublisher(
        bindingId,
        input.userId,
        connection,
      );
      if (
        existing &&
        existing.revokedAt == null &&
        existing.role === input.role
      ) {
        return toPublisher(existing);
      }
      const now = this.now();
      if (existing) {
        const revision = existing.revision + 1;
        await connection.query
          .updateTable(tables.publishers)
          .set({
            role: input.role,
            grantedBy: actor.actorId,
            grantedAt: now,
            revokedAt: null,
            revision,
            updatedAt: now,
          })
          .where('assignmentId', '=', existing.assignmentId)
          .execute();
        return toPublisher({
          ...existing,
          role: input.role,
          grantedBy: actor.actorId,
          grantedAt: now,
          revokedAt: null,
          revision,
          updatedAt: now,
        });
      }
      const row: PublisherRow = {
        assignmentId: this.ids(),
        bindingId,
        userId: input.userId,
        role: input.role,
        grantedBy: actor.actorId,
        grantedAt: now,
        revokedAt: null,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await connection.query
          .insertInto(tables.publishers)
          .values({ ...row })
          .execute();
      } catch (error) {
        if (!isUniqueConstraintViolation(error)) throw error;
        const raced = await this.findPublisher(
          bindingId,
          input.userId,
          connection,
        );
        if (!raced) throw error;
        return toPublisher(raced);
      }
      return toPublisher(row);
    });
  }

  /** Soft-revokes an assignment. A second revoke returns the same row. */
  public async revokePublisher(
    bindingId: string,
    userId: string,
  ): Promise<PublisherAssignmentView> {
    return this.options.database.transaction(async (connection) => {
      await this.requireBinding(bindingId, connection);
      const existing = await this.findPublisher(bindingId, userId, connection);
      if (!existing) {
        throw deploymentError(
          'NOT_FOUND',
          'PUBLISHER_ASSIGNMENT_NOT_FOUND',
          'This user is not assigned to the binding.',
        );
      }
      if (existing.revokedAt) return toPublisher(existing);
      const now = this.now();
      const revision = existing.revision + 1;
      await connection.query
        .updateTable(tables.publishers)
        .set({
          revokedAt: now,
          revision,
          updatedAt: now,
        })
        .where('assignmentId', '=', existing.assignmentId)
        .execute();
      return toPublisher({
        ...existing,
        revokedAt: now,
        revision,
        updatedAt: now,
      });
    });
  }

  public createBinding(
    actor: Actor,
    input: CreateBindingInput,
    idempotencyKey: string,
  ): Promise<OperationView> {
    const hash = payloadHash({
      appId: input.appId,
      environmentId: input.environmentId,
      identityMode: input.identityMode,
      publicBaseUrl: input.publicBaseUrl,
      releaseAppId: input.releaseAppId ?? null,
      configProfileId: input.configProfileId ?? null,
      hubDeploymentId: input.hubDeploymentId ?? null,
    });
    return this.serializer.exclusive(`create:${idempotencyKey}`, async () => {
      const existing = await this.findCreateOperation(idempotencyKey);
      if (existing) return this.replay(existing, hash);
      const traceId = createTraceId(actor.traceId);
      const environment = await this.options.releases.findEnvironment(
        input.environmentId,
      );
      if (!environment) {
        throw deploymentError(
          'FAILED_PRECONDITION',
          'ENVIRONMENT_NOT_FOUND',
          'The release environment was not found.',
          { environmentId: input.environmentId },
        );
      }
      const link = await this.resolveHubLink(
        input,
        environment.driver,
        traceId,
      );
      const releaseApp = input.releaseAppId
        ? await this.requireReleaseApp(input.releaseAppId, input.environmentId)
        : await this.options.releases.allocateReleaseApp({
            logicalAppId: input.appId,
            environmentId: input.environmentId,
            publicBaseUrl: input.publicBaseUrl,
          });
      try {
        return await this.options.database.transaction(async (connection) => {
          const again = await this.findCreateOperation(
            idempotencyKey,
            connection,
          );
          if (again) return this.replay(again, hash);
          const now = this.now();
          const bindingId = this.ids();
          const operationId = this.ids();
          await connection.query
            .insertInto(tables.bindings)
            .values({
              bindingId,
              logicalAppId: input.appId,
              environmentId: input.environmentId,
              releaseAppId: releaseApp.id,
              hostScopeId: environment.driver,
              hubDeploymentId: link.hubDeploymentId,
              hubEnvironment: link.hubEnvironment,
              hubPolicySnapshot: link.hubPolicySnapshot
                ? writeJson(link.hubPolicySnapshot)
                : null,
              identityMode: input.identityMode,
              identityState: 'pending',
              configRevision: 1,
              lifecycleRevision: 1,
              status: 'pending',
              createdAt: now,
              updatedAt: now,
            })
            .execute();
          await this.insertOperation(connection, {
            operationId,
            bindingId,
            type: CREATE_OPERATION_TYPE,
            idempotencyKey,
            payloadHash: hash,
            desiredRevision: 1,
            state: 'succeeded',
            step: 'bindingCreated',
            attempt: 1,
            externalRefs: {
              releaseAppId: releaseApp.id,
              logicalAppValidation: link.validation,
              publicBaseUrl: input.publicBaseUrl,
              ...(input.configProfileId
                ? { configProfileId: input.configProfileId }
                : {}),
              ...(link.hubDeploymentId
                ? {
                    hubDeploymentId: link.hubDeploymentId,
                    hubEnvironment: link.hubEnvironment,
                  }
                : {}),
              ...(link.validation === HUB_VALIDATION
                ? { hubServiceId: CONTROL_BRIDGE_SERVICE_ID }
                : {}),
            },
            lastErrorReason: null,
            actorId: actor.actorId,
            traceId,
            nextAttemptAt: null,
            createdAt: now,
            finishedAt: now,
          });
          const stored = await this.requireOperation(operationId, connection);
          return toOperation(stored);
        });
      } catch (error) {
        if (!isUniqueConstraintViolation(error)) throw error;
        const raced = await this.findCreateOperation(idempotencyKey);
        if (raced) return this.replay(raced, hash);
        throw await this.bindingConflict(
          input.appId,
          input.environmentId,
          releaseApp.id,
          link.hubDeploymentId,
        );
      }
    });
  }

  public async adopt(
    actor: Actor,
    bindingId: string,
    input: AdoptInput,
    idempotencyKey: string,
  ): Promise<AdoptDryRunView | OperationView> {
    if (input.dryRun) {
      return this.adoptDryRun(bindingId, input);
    }
    if (!input.confirmed) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'ADOPT_NOT_CONFIRMED',
        'Confirm the adopt or set dryRun to true.',
      );
    }
    const hash = payloadHash({
      releaseAppId: input.releaseAppId,
      hubDeploymentId: input.hubDeploymentId ?? null,
      expectedRevision: input.expectedRevision,
      dryRun: false,
      confirmed: true,
    });
    return this.serializer.exclusive(`binding:${bindingId}`, () =>
      this.options.database.transaction(async (connection) => {
        const binding = await this.requireBinding(bindingId, connection);
        const existing = await this.findIdempotent(
          bindingId,
          'adopt',
          idempotencyKey,
          connection,
        );
        if (existing) return this.replay(existing, hash);
        this.assertNoActive(await this.findActive(bindingId, connection));
        this.assertRevision(binding.lifecycleRevision, input.expectedRevision);
        const releaseApp = await this.options.releases.findReleaseApp(
          input.releaseAppId,
        );
        const reason = await this.adoptReason(
          binding,
          input,
          releaseApp,
          connection,
        );
        const now = this.now();
        const nextRevision = binding.lifecycleRevision + 1;
        await connection.query
          .updateTable(tables.bindings)
          .set({ lifecycleRevision: nextRevision, updatedAt: now })
          .where('bindingId', '=', bindingId)
          .where('lifecycleRevision', '=', binding.lifecycleRevision)
          .execute();
        const operationId = this.ids();
        await this.insertOperation(connection, {
          operationId,
          bindingId,
          type: 'adopt',
          idempotencyKey,
          payloadHash: hash,
          desiredRevision: input.expectedRevision,
          state: 'needsReview',
          step: 'adoptNeedsReview',
          attempt: 1,
          externalRefs: {
            releaseAppId: input.releaseAppId,
            hubDeploymentId: input.hubDeploymentId ?? null,
            managed: false,
          },
          lastErrorReason: reason,
          actorId: actor.actorId,
          traceId: createTraceId(actor.traceId),
          nextAttemptAt: null,
          createdAt: now,
          finishedAt: null,
        });
        return toOperation(
          await this.requireOperation(operationId, connection),
        );
      }),
    );
  }

  public async listOperations(
    bindingId: string,
    query: { page: number; pageSize: number },
  ): Promise<Page<OperationView>> {
    await this.getBinding(bindingId);
    const connection = this.connection();
    const [rows, total] = await Promise.all([
      connection.query
        .selectFrom(tables.operations)
        .selectAll()
        .where('bindingId', '=', bindingId)
        .orderBy('createdAt', 'desc')
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize)
        .execute(),
      this.count(tables.operations, connection, bindingId),
    ]);
    return {
      items: rows.map((row) =>
        toOperation(decodeOperation(row as Record<string, unknown>)),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  public async getOperation(operationId: string): Promise<OperationView> {
    const row = await this.findOperation(operationId);
    if (!row) {
      throw deploymentError(
        'NOT_FOUND',
        'OPERATION_NOT_FOUND',
        'The deployment operation was not found.',
      );
    }
    return toOperation(row);
  }

  public async createOperation(
    actor: Actor,
    bindingId: string,
    input: CreateOperationInput,
    idempotencyKey: string,
  ): Promise<OperationView> {
    if (!isExecutableOperationType(input.type)) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'OPERATION_TYPE_NOT_SUPPORTED',
        'This operation type is not executed in this release.',
        { type: input.type },
      );
    }
    const hash = payloadHash({
      type: input.type,
      expectedRevision: input.expectedRevision,
      parameters: input.parameters,
    });
    return this.writeOperation(bindingId, input.type, idempotencyKey, hash, {
      actor,
      expectedRevision: input.expectedRevision,
      state: 'pending',
      step: 'queued',
      reason: null,
      externalRefs: operationRefs(input),
      nextAttemptAt: this.now(),
    });
  }

  public async retryOperation(
    actor: Actor,
    operationId: string,
    input: RetryOperationInput,
    idempotencyKey: string,
  ): Promise<OperationView> {
    const hash = payloadHash({
      expectedRevision: input.expectedRevision,
      reason: input.reason,
    });
    const loaded = await this.findOperation(operationId);
    if (!loaded) {
      throw deploymentError(
        'NOT_FOUND',
        'OPERATION_NOT_FOUND',
        'The deployment operation was not found.',
      );
    }
    try {
      return await this.serializer.exclusive(
        `binding:${loaded.bindingId}`,
        () =>
          this.options.database.transaction(async (connection) => {
            const current = await this.findOperation(operationId, connection);
            if (!current) {
              throw deploymentError(
                'NOT_FOUND',
                'OPERATION_NOT_FOUND',
                'The deployment operation was not found.',
              );
            }
            this.assertRetryable(current);
            const existing = await this.findIdempotent(
              current.bindingId,
              current.type,
              idempotencyKey,
              connection,
            );
            if (existing) {
              if (existing.operationId === current.operationId) {
                throw deploymentError(
                  'ABORTED',
                  'IDEMPOTENCY_PAYLOAD_MISMATCH',
                  'Use a new Idempotency-Key for the retry attempt.',
                );
              }
              return this.replay(existing, hash);
            }
            const child = await this.findAttemptChild(
              current.bindingId,
              current.operationId,
              connection,
            );
            if (child) {
              if (child.idempotencyKey === idempotencyKey) {
                return this.replay(child, hash);
              }
              throw deploymentError(
                'FAILED_PRECONDITION',
                'OPERATION_NOT_RETRYABLE',
                'A newer attempt already exists. Retry that attempt.',
                { latestOperationId: child.operationId },
              );
            }
            const binding = await this.requireBinding(
              current.bindingId,
              connection,
            );
            this.assertNoActive(
              await this.findActive(current.bindingId, connection),
            );
            this.assertRevision(
              binding.lifecycleRevision,
              input.expectedRevision,
            );
            const now = this.now();
            const nextRevision = binding.lifecycleRevision + 1;
            await connection.query
              .updateTable(tables.bindings)
              .set({ lifecycleRevision: nextRevision, updatedAt: now })
              .where('bindingId', '=', current.bindingId)
              .where('lifecycleRevision', '=', binding.lifecycleRevision)
              .execute();
            const nextOperationId = this.ids();
            await connection.query
              .insertInto(tables.operations)
              .values({
                operationId: nextOperationId,
                bindingId: current.bindingId,
                type: current.type,
                idempotencyKey,
                payloadHash: hash,
                desiredRevision: input.expectedRevision,
                state: 'pending',
                step: 'retryQueued',
                attempt: current.attempt + 1,
                externalRefs: writeJson({
                  ...attemptIntentRefs(current.externalRefs),
                  previousAttemptId: current.operationId,
                  attemptNo: current.attempt + 1,
                  retryReason: input.reason,
                }),
                lastErrorReason: null,
                actorId: actor.actorId,
                traceId: createTraceId(actor.traceId),
                nextAttemptAt: now,
                createdAt: now,
                finishedAt: null,
                leasedBy: null,
                leaseExpiresAt: null,
                leaseGeneration: 0,
              })
              .execute();
            return toOperation(
              await this.requireOperation(nextOperationId, connection),
            );
          }),
      );
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) throw error;
      const raced = await this.findIdempotent(
        loaded.bindingId,
        loaded.type,
        idempotencyKey,
        this.connection(),
      );
      if (raced && raced.operationId !== loaded.operationId) {
        return this.replay(raced, hash);
      }
      throw error;
    }
  }

  /**
   * Queues a read-back of a needsReview operation. It does not insert an
   * attempt and it does not call the host to deploy again. Without an
   * execution id to read, the caller gets RESULT_UNKNOWN and the row stays.
   */
  public async reconcileOperation(
    actor: Actor,
    operationId: string,
    input: ReconcileOperationInput,
    idempotencyKey: string,
  ): Promise<OperationView> {
    rejectDesiredReconcileOutcome(input);
    const hash = payloadHash({ reason: input.reason });
    const loaded = await this.findOperation(operationId);
    if (!loaded) {
      throw deploymentError(
        'NOT_FOUND',
        'OPERATION_NOT_FOUND',
        'The deployment operation was not found.',
      );
    }
    return this.serializer.exclusive(`binding:${loaded.bindingId}`, () =>
      this.options.database.transaction(async (connection) => {
        const current = await this.findOperation(operationId, connection);
        if (!current) {
          throw deploymentError(
            'NOT_FOUND',
            'OPERATION_NOT_FOUND',
            'The deployment operation was not found.',
          );
        }
        const previousKey = textOrNull(
          current.externalRefs.reconcileIdempotencyKey,
        );
        const previousHash = textOrNull(
          current.externalRefs.reconcilePayloadHash,
        );
        if (previousKey === idempotencyKey) {
          if (previousHash !== hash) {
            throw deploymentError(
              'ABORTED',
              'IDEMPOTENCY_PAYLOAD_MISMATCH',
              'This Idempotency-Key was already used with a different payload.',
            );
          }
          return toOperation(current);
        }
        if (current.state !== 'needsReview') {
          throw deploymentError(
            'FAILED_PRECONDITION',
            'OPERATION_NOT_RECONCILABLE',
            'Only a needsReview operation can be reconciled. Reconcile does not redeploy.',
            { state: current.state },
          );
        }
        const deploymentId = textOrNull(
          current.externalRefs.releasesDeploymentId,
        );
        const requestId = textOrNull(current.externalRefs.releasesRequestId);
        if (!deploymentId && !requestId) {
          throw deploymentError(
            'FAILED_PRECONDITION',
            'RESULT_UNKNOWN',
            'The host result is unknown and there is no execution to read back. Reconcile will not redeploy.',
            { operationId: current.operationId, guidance: 'RESULT_UNKNOWN' },
          );
        }
        const now = this.now();
        const externalRefs = {
          ...current.externalRefs,
          reconcileIdempotencyKey: idempotencyKey,
          reconcilePayloadHash: hash,
          reconcileReason: input.reason,
        };
        await connection.query
          .updateTable(tables.operations)
          .set({
            step: 'reconcileQueued',
            nextAttemptAt: now,
            leasedBy: null,
            leaseExpiresAt: null,
            externalRefs: writeJson(externalRefs),
            actorId: actor.actorId,
            traceId: createTraceId(actor.traceId),
          })
          .where('operationId', '=', operationId)
          .where('state', '=', 'needsReview')
          .execute();
        return toOperation(
          await this.requireOperation(operationId, connection),
        );
      }),
    );
  }

  private async adoptDryRun(
    bindingId: string,
    input: AdoptInput,
  ): Promise<AdoptDryRunView> {
    const binding = await this.getBinding(bindingId);
    const releaseApp = await this.options.releases.findReleaseApp(
      input.releaseAppId,
    );
    const conflicts: AdoptDryRunView['conflicts'][number][] = [];
    if (binding.lifecycleRevision !== input.expectedRevision) {
      conflicts.push({
        code: 'REVISION_CONFLICT',
        message: 'expectedRevision does not match the binding.',
      });
    }
    if (!releaseApp) {
      conflicts.push({
        code: 'RELEASE_APP_NOT_FOUND',
        message: 'The release application was not found.',
      });
    } else if (releaseApp.environmentId !== binding.environmentId) {
      conflicts.push({
        code: 'RELEASE_APP_ENVIRONMENT_MISMATCH',
        message: 'The release application belongs to another environment.',
      });
    }
    if (binding.releaseAppId && binding.releaseAppId !== input.releaseAppId) {
      conflicts.push({
        code: 'RELEASE_APP_IMMUTABLE',
        message: 'This binding already names a different release application.',
      });
    }
    const releaseOwner = await this.bindingByReleaseApp(input.releaseAppId);
    if (releaseOwner && releaseOwner.bindingId !== bindingId) {
      conflicts.push({
        code: 'RELEASE_APP_ALREADY_BOUND',
        message: 'Another binding already uses this release application.',
      });
    }
    if (input.hubDeploymentId) {
      const hubOwner = await this.bindingByHubDeployment(input.hubDeploymentId);
      if (hubOwner && hubOwner.bindingId !== bindingId) {
        conflicts.push({
          code: 'HUB_DEPLOYMENT_ALREADY_BOUND',
          message: 'Another binding already uses this Hub deployment.',
        });
      }
    }
    return {
      dryRun: true,
      bindingId,
      conflicts,
      proposed: {
        releaseAppId: input.releaseAppId,
        hubDeploymentId: input.hubDeploymentId ?? binding.hubDeploymentId,
        hostScopeId: binding.hostScopeId,
        environmentId: binding.environmentId,
      },
      target: { binding, releaseApp },
    };
  }

  private async adoptReason(
    binding: BindingView,
    input: AdoptInput,
    releaseApp: ReleaseAppSnapshot | null,
    connection: DatabaseConnection,
  ): Promise<string> {
    if (!releaseApp) return 'RELEASE_APP_NOT_FOUND';
    if (releaseApp.environmentId !== binding.environmentId) {
      return 'RELEASE_APP_ENVIRONMENT_MISMATCH';
    }
    if (binding.releaseAppId && binding.releaseAppId !== input.releaseAppId) {
      return 'RELEASE_APP_IMMUTABLE';
    }
    const releaseOwner = await this.bindingByReleaseApp(
      input.releaseAppId,
      connection,
    );
    if (releaseOwner && releaseOwner.bindingId !== binding.bindingId) {
      return 'RELEASE_APP_ALREADY_BOUND';
    }
    if (input.hubDeploymentId) {
      const hubOwner = await this.bindingByHubDeployment(
        input.hubDeploymentId,
        connection,
      );
      if (hubOwner && hubOwner.bindingId !== binding.bindingId) {
        return 'HUB_DEPLOYMENT_ALREADY_BOUND';
      }
    }
    return 'ADOPT_INCOMPLETE';
  }

  private writeOperation(
    bindingId: string,
    type: string,
    idempotencyKey: string,
    hash: string,
    write: {
      readonly actor: Actor;
      readonly expectedRevision: number;
      readonly state: OperationState;
      readonly step: string;
      readonly reason: string | null;
      readonly externalRefs: Readonly<Record<string, unknown>>;
      readonly nextAttemptAt?: Date | null;
    },
  ): Promise<OperationView> {
    return this.serializer.exclusive(`binding:${bindingId}`, () =>
      this.options.database.transaction(async (connection) => {
        const binding = await this.requireBinding(bindingId, connection);
        const existing = await this.findIdempotent(
          bindingId,
          type,
          idempotencyKey,
          connection,
        );
        if (existing) return this.replay(existing, hash);
        this.assertNoActive(await this.findActive(bindingId, connection));
        this.assertRevision(binding.lifecycleRevision, write.expectedRevision);
        const now = this.now();
        const nextRevision = binding.lifecycleRevision + 1;
        await connection.query
          .updateTable(tables.bindings)
          .set({ lifecycleRevision: nextRevision, updatedAt: now })
          .where('bindingId', '=', bindingId)
          .where('lifecycleRevision', '=', binding.lifecycleRevision)
          .execute();
        const operationId = this.ids();
        await this.insertOperation(connection, {
          operationId,
          bindingId,
          type,
          idempotencyKey,
          payloadHash: hash,
          desiredRevision: write.expectedRevision,
          state: write.state,
          step: write.step,
          attempt: 1,
          externalRefs: write.externalRefs,
          lastErrorReason: write.reason,
          actorId: write.actor.actorId,
          traceId: createTraceId(write.actor.traceId),
          nextAttemptAt: write.nextAttemptAt ?? null,
          createdAt: now,
          finishedAt: null,
        });
        return toOperation(
          await this.requireOperation(operationId, connection),
        );
      }),
    );
  }

  private get hubRequired(): boolean {
    return this.options.hubRequired ?? false;
  }

  private get environmentMap(): Readonly<Record<string, string>> {
    return this.options.environmentMap ?? {};
  }

  /**
   * Enterprise mode always reads a Hub deployment and never records
   * local-only. Local mode skips the Hub only when it is unconfigured and
   * `hubRequired` is false, and it must not name a deployment.
   */
  private async resolveHubLink(
    input: CreateBindingInput,
    hostScopeId: string,
    traceId: string,
  ): Promise<HubLink> {
    const requestedDeploymentId = input.hubDeploymentId ?? null;
    if (input.identityMode === 'local' && requestedDeploymentId) {
      throw deploymentError(
        'INVALID_ARGUMENT',
        'HUB_DEPLOYMENT_NOT_ALLOWED',
        'A local binding cannot name a Hub deployment.',
        { hubDeploymentId: requestedDeploymentId },
      );
    }
    if (input.identityMode === 'enterprise' && !requestedDeploymentId) {
      throw deploymentError(
        'INVALID_ARGUMENT',
        'HUB_DEPLOYMENT_ID_REQUIRED',
        'Enterprise mode requires hubDeploymentId.',
        { appId: input.appId },
      );
    }
    if (!this.options.hub.configured) {
      if (input.identityMode === 'enterprise' || this.hubRequired) {
        throw deploymentError(
          'FAILED_PRECONDITION',
          'HUB_BRIDGE_NOT_CONFIGURED',
          'The Identity Hub ControlBridge is not configured.',
          { identityMode: input.identityMode, hubRequired: this.hubRequired },
        );
      }
      return {
        validation: LOCAL_ONLY_VALIDATION,
        hubDeploymentId: null,
        hubEnvironment: null,
        hubPolicySnapshot: null,
      };
    }
    const app = await this.options.hub.readApp(input.appId, traceId);
    if (!app) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'LOGICAL_APP_NOT_FOUND',
        'The Identity Hub has no application with this id.',
        { appId: input.appId },
      );
    }
    rejectInactiveLogicalApp(input.appId, app.status);
    if (app.releaseEligible !== true) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HUB_RELEASE_NOT_ELIGIBLE',
        'The logical application is not eligible for release.',
        { appId: input.appId, releaseEligible: false },
      );
    }
    if (input.identityMode !== 'enterprise' || !requestedDeploymentId) {
      return {
        validation: HUB_VALIDATION,
        hubDeploymentId: null,
        hubEnvironment: null,
        hubPolicySnapshot: null,
      };
    }
    const deployment = await this.options.hub.readDeployment(
      requestedDeploymentId,
      traceId,
    );
    if (!deployment) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HUB_DEPLOYMENT_NOT_FOUND',
        'The Identity Hub has no deployment with this id.',
        { hubDeploymentId: requestedDeploymentId, appId: input.appId },
      );
    }
    if (deployment.appId !== input.appId) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HUB_DEPLOYMENT_APP_MISMATCH',
        'The Hub deployment belongs to another application.',
        {
          hubDeploymentId: deployment.deploymentId,
          appId: input.appId,
          deploymentAppId: deployment.appId,
        },
      );
    }
    const mapped = this.environmentMap[input.environmentId];
    if (!mapped || mapped !== deployment.environment) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HUB_DEPLOYMENT_ENV_MISMATCH',
        'The release environment does not map to this Hub deployment environment.',
        {
          environmentId: input.environmentId,
          hubEnvironment: deployment.environment,
          mappedEnvironment: mapped ?? null,
        },
      );
    }
    if (deployment.status !== 'active') {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HUB_DEPLOYMENT_NOT_ACTIVE',
        'The Hub deployment is not active.',
        {
          hubDeploymentId: deployment.deploymentId,
          status: deployment.status,
        },
      );
    }
    if (deployment.releaseEligible !== true) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HUB_RELEASE_NOT_ELIGIBLE',
        'The Hub deployment is not eligible for release.',
        {
          hubDeploymentId: deployment.deploymentId,
          releaseEligible: false,
        },
      );
    }
    if (!deployment.allowedHosts.includes(hostScopeId)) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HOST_NOT_ALLOWED',
        `Host "${hostScopeId}" is not an allowed host for this Hub deployment.`,
        {
          hubDeploymentId: deployment.deploymentId,
          hostScopeId,
        },
      );
    }
    if (deployment.allowedArtifactSources.length === 0) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HUB_ARTIFACT_SOURCES_REQUIRED',
        'The Hub deployment has no allowed artifact sources.',
        { hubDeploymentId: deployment.deploymentId },
      );
    }
    return {
      validation: HUB_VALIDATION,
      hubDeploymentId: deployment.deploymentId,
      hubEnvironment: deployment.environment,
      hubPolicySnapshot: {
        deploymentId: deployment.deploymentId,
        appId: deployment.appId,
        environment: deployment.environment,
        status: deployment.status,
        releaseEligible: true,
        appReleaseEligible: true,
        allowedHosts: deployment.allowedHosts,
        allowedArtifactSources: deployment.allowedArtifactSources,
        identityMode: deployment.identityMode ?? null,
        configProfile: deployment.configProfile ?? null,
        hostScopeId,
      },
    };
  }

  private async requireReleaseApp(
    releaseAppId: string,
    environmentId: string,
  ): Promise<ReleaseAppSnapshot> {
    const app = await this.options.releases.findReleaseApp(releaseAppId);
    if (!app) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'RELEASE_APP_NOT_FOUND',
        'The release application was not found.',
        { releaseAppId },
      );
    }
    if (app.environmentId !== environmentId) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'RELEASE_APP_ENVIRONMENT_MISMATCH',
        'The release application belongs to another environment.',
        { releaseAppId, environmentId },
      );
    }
    return app;
  }

  private replay(existing: OperationRow, hash: string): OperationView {
    if (existing.payloadHash !== hash) {
      throw deploymentError(
        'ABORTED',
        'IDEMPOTENCY_PAYLOAD_MISMATCH',
        'This Idempotency-Key was already used with a different payload.',
      );
    }
    return toOperation(existing);
  }

  private assertRevision(current: number, expected: number): void {
    if (current !== expected) {
      throw deploymentError(
        'ABORTED',
        'REVISION_CONFLICT',
        'expectedRevision does not match the binding.',
        { expected, actual: current },
      );
    }
  }

  private assertRetryable(current: OperationRow): void {
    if (current.state === 'needsReview') {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'OPERATION_NOT_RETRYABLE',
        'A needsReview operation is reconciled, not retried.',
        { state: current.state },
      );
    }
    if (
      !RETRYABLE_OPERATION_STATES.includes(
        current.state as (typeof RETRYABLE_OPERATION_STATES)[number],
      )
    ) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'OPERATION_NOT_RETRYABLE',
        'Only a failed operation can be retried.',
        { state: current.state },
      );
    }
    if (!isSafeSideEffectState(current.externalRefs.sideEffectState)) {
      throw deploymentError(
        'ABORTED',
        'RETRY_NOT_SAFE',
        'This failure has no safe side-effect state, so it cannot be retried.',
        {
          sideEffectState: current.externalRefs.sideEffectState ?? null,
        },
      );
    }
  }

  private assertNoActive(active: { operationId: string } | undefined): void {
    if (!active) return;
    throw deploymentError(
      'ABORTED',
      'BINDING_OPERATION_ACTIVE',
      'This binding already has an active write.',
      { operationId: active.operationId },
    );
  }

  private connection(): DatabaseConnection {
    return this.options.database.connection();
  }

  private async findBinding(
    bindingId: string,
    connection = this.connection(),
  ): Promise<BindingView | undefined> {
    const row = await connection.query
      .selectFrom(tables.bindings)
      .selectAll()
      .where('bindingId', '=', bindingId)
      .executeTakeFirst();
    return row ? toBinding(row) : undefined;
  }

  private async requireBinding(
    bindingId: string,
    connection: DatabaseConnection,
  ): Promise<BindingView> {
    const binding = await this.findBinding(bindingId, connection);
    if (!binding) {
      throw deploymentError(
        'NOT_FOUND',
        'BINDING_NOT_FOUND',
        'The deployment binding was not found.',
      );
    }
    return binding;
  }

  private async bindingByReleaseApp(
    releaseAppId: string,
    connection = this.connection(),
  ): Promise<BindingView | undefined> {
    const row = await connection.query
      .selectFrom(tables.bindings)
      .selectAll()
      .where('releaseAppId', '=', releaseAppId)
      .executeTakeFirst();
    return row ? toBinding(row) : undefined;
  }

  private async bindingByHubDeployment(
    hubDeploymentId: string,
    connection = this.connection(),
  ): Promise<BindingView | undefined> {
    const row = await connection.query
      .selectFrom(tables.bindings)
      .selectAll()
      .where('hubDeploymentId', '=', hubDeploymentId)
      .executeTakeFirst();
    return row ? toBinding(row) : undefined;
  }

  private async bindingConflict(
    logicalAppId: string,
    environmentId: string,
    releaseAppId: string,
    hubDeploymentId: string | null,
  ): Promise<Error> {
    const connection = this.connection();
    const pair = await connection.query
      .selectFrom(tables.bindings)
      .select('bindingId')
      .where('logicalAppId', '=', logicalAppId)
      .where('environmentId', '=', environmentId)
      .executeTakeFirst();
    if (pair) {
      return deploymentError(
        'ALREADY_EXISTS',
        'BINDING_EXISTS',
        'A binding already exists for this application and environment.',
      );
    }
    const release = await connection.query
      .selectFrom(tables.bindings)
      .select('bindingId')
      .where('releaseAppId', '=', releaseAppId)
      .executeTakeFirst();
    if (release) {
      return deploymentError(
        'ALREADY_EXISTS',
        'RELEASE_APP_ALREADY_BOUND',
        'This release application is already bound.',
      );
    }
    if (hubDeploymentId) {
      const hub = await connection.query
        .selectFrom(tables.bindings)
        .select('bindingId')
        .where('hubDeploymentId', '=', hubDeploymentId)
        .executeTakeFirst();
      if (hub) {
        return deploymentError(
          'ALREADY_EXISTS',
          'HUB_DEPLOYMENT_ALREADY_BOUND',
          'This Hub deployment is already bound.',
        );
      }
    }
    return deploymentError(
      'ALREADY_EXISTS',
      'BINDING_EXISTS',
      'The binding conflicts with an existing row.',
    );
  }

  private async findCreateOperation(
    idempotencyKey: string,
    connection = this.connection(),
  ): Promise<OperationRow | undefined> {
    const row = await connection.query
      .selectFrom(tables.operations)
      .selectAll()
      .where('type', '=', CREATE_OPERATION_TYPE)
      .where('idempotencyKey', '=', idempotencyKey)
      .executeTakeFirst();
    return row ? decodeOperation(row) : undefined;
  }

  private async findIdempotent(
    bindingId: string,
    type: string,
    idempotencyKey: string,
    connection: DatabaseConnection,
  ): Promise<OperationRow | undefined> {
    const row = await connection.query
      .selectFrom(tables.operations)
      .selectAll()
      .where('bindingId', '=', bindingId)
      .where('type', '=', type)
      .where('idempotencyKey', '=', idempotencyKey)
      .executeTakeFirst();
    return row ? decodeOperation(row) : undefined;
  }

  private async findActive(
    bindingId: string,
    connection: DatabaseConnection,
    exceptOperationId?: string,
  ): Promise<{ operationId: string } | undefined> {
    let selected = connection.query
      .selectFrom(tables.operations)
      .select(['operationId'])
      .where('bindingId', '=', bindingId)
      .where('state', 'in', [...ACTIVE_OPERATION_STATES]);
    if (exceptOperationId) {
      selected = selected.where('operationId', '!=', exceptOperationId);
    }
    const row = await selected.executeTakeFirst();
    if (!row) return undefined;
    return { operationId: text((row as { operationId: unknown }).operationId) };
  }

  private async findAttemptChild(
    bindingId: string,
    previousAttemptId: string,
    connection: DatabaseConnection,
  ): Promise<OperationRow | undefined> {
    const rows = await connection.query
      .selectFrom(tables.operations)
      .selectAll()
      .where('bindingId', '=', bindingId)
      .execute();
    let child: OperationRow | undefined;
    for (const raw of rows) {
      const row = decodeOperation(raw);
      if (
        textOrNull(row.externalRefs.previousAttemptId) !== previousAttemptId
      ) {
        continue;
      }
      if (!child || row.attempt >= child.attempt) child = row;
    }
    return child;
  }

  private async findOperation(
    operationId: string,
    connection = this.connection(),
  ): Promise<OperationRow | undefined> {
    const row = await connection.query
      .selectFrom(tables.operations)
      .selectAll()
      .where('operationId', '=', operationId)
      .executeTakeFirst();
    return row ? decodeOperation(row) : undefined;
  }

  private async requireOperation(
    operationId: string,
    connection: DatabaseConnection,
  ): Promise<OperationRow> {
    const row = await this.findOperation(operationId, connection);
    if (!row) {
      throw deploymentError(
        'INTERNAL',
        'OPERATION_NOT_STORED',
        'The operation row was not stored.',
      );
    }
    return row;
  }

  private async insertOperation(
    connection: DatabaseConnection,
    row: OperationRow,
  ): Promise<void> {
    await connection.query
      .insertInto(tables.operations)
      .values({
        ...row,
        externalRefs: writeJson(row.externalRefs),
      })
      .execute();
  }

  private async findPublisher(
    bindingId: string,
    userId: string,
    connection: DatabaseConnection,
  ): Promise<PublisherRow | undefined> {
    const row = await connection.query
      .selectFrom(tables.publishers)
      .selectAll()
      .where('bindingId', '=', bindingId)
      .where('userId', '=', userId)
      .executeTakeFirst();
    return row ? decodePublisher(row) : undefined;
  }

  private async countBindings(
    connection: DatabaseConnection,
    scope?: readonly string[] | 'all',
  ): Promise<number> {
    let selected = connection.query
      .selectFrom(tables.bindings)
      .select(({ fn }) => [fn.countAll().as('total')]);
    if (scope && scope !== 'all') {
      selected = selected.where('bindingId', 'in', [...scope]);
    }
    const row = await selected.executeTakeFirst();
    return toInt((row as { total?: unknown } | undefined)?.total);
  }

  private async count(
    table: string,
    connection: DatabaseConnection,
    bindingId?: string,
  ): Promise<number> {
    let selected = connection.query
      .selectFrom(table)
      .select(({ fn }) => [fn.countAll().as('total')]);
    if (bindingId) selected = selected.where('bindingId', '=', bindingId);
    const row = await selected.executeTakeFirst();
    return toInt((row as { total?: unknown } | undefined)?.total);
  }
}

const INACTIVE_LOGICAL_APP_REASONS: Readonly<
  Record<string, { readonly reason: string; readonly message: string }>
> = {
  draft: {
    reason: 'LOGICAL_APP_DRAFT',
    message: 'The logical application is a draft and cannot be bound.',
  },
  validating: {
    reason: 'LOGICAL_APP_VALIDATING',
    message: 'The logical application is still validating and cannot be bound.',
  },
  rejected: {
    reason: 'LOGICAL_APP_REJECTED',
    message: 'The logical application was rejected and cannot be bound.',
  },
  suspended: {
    reason: 'LOGICAL_APP_SUSPENDED',
    message: 'The logical application is suspended and cannot be bound.',
  },
  retiring: {
    reason: 'LOGICAL_APP_RETIRING',
    message: 'The logical application is retiring and cannot be bound.',
  },
  retired: {
    reason: 'LOGICAL_APP_RETIRED',
    message: 'The logical application is retired and cannot be bound.',
  },
};

function rejectInactiveLogicalApp(appId: string, status: string): void {
  if (status === 'active') return;
  const known = INACTIVE_LOGICAL_APP_REASONS[status];
  if (known) {
    throw deploymentError('FAILED_PRECONDITION', known.reason, known.message, {
      appId,
      status,
    });
  }
  throw deploymentError(
    'FAILED_PRECONDITION',
    'LOGICAL_APP_NOT_ACTIVE',
    `The logical application is not active (status: ${status}).`,
    { appId, status },
  );
}

function assertPublisherInput(input: GrantPublisherInput): void {
  if (
    !PUBLISHER_ASSIGNMENT_ROLES.includes(input.role) ||
    input.userId.trim().length === 0 ||
    input.userId.length > 64
  ) {
    throw deploymentError(
      'INVALID_ARGUMENT',
      'PUBLISHER_ASSIGNMENT_INVALID',
      'A publisher assignment needs a user and the role publisher or observer.',
    );
  }
}

function decodePublisher(row: Record<string, unknown>): PublisherRow {
  return {
    assignmentId: text(row.assignmentId),
    bindingId: text(row.bindingId),
    userId: text(row.userId),
    role: text(row.role) as PublisherAssignmentRole,
    grantedBy: textOrNull(row.grantedBy),
    grantedAt: toDate(row.grantedAt),
    revokedAt: toDateOrNull(row.revokedAt),
    revision: toInt(row.revision),
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
  };
}

function toPublisher(row: PublisherRow): PublisherAssignmentView {
  return {
    assignmentId: row.assignmentId,
    bindingId: row.bindingId,
    userId: row.userId,
    role: row.role,
    grantedBy: row.grantedBy,
    grantedAt: iso(row.grantedAt),
    revokedAt: isoOrNull(row.revokedAt),
    revision: row.revision,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function toBinding(row: Record<string, unknown>): BindingView {
  return {
    bindingId: text(row.bindingId),
    logicalAppId: text(row.logicalAppId),
    environmentId: text(row.environmentId),
    releaseAppId: textOrNull(row.releaseAppId),
    hostScopeId: text(row.hostScopeId),
    hubDeploymentId: textOrNull(row.hubDeploymentId),
    hubEnvironment: textOrNull(row.hubEnvironment),
    hubPolicySnapshot: readJson<HubPolicySnapshot | null>(
      row.hubPolicySnapshot,
      null,
    ),
    identityMode: text(row.identityMode) as IdentityMode,
    identityState: text(row.identityState) as IdentityState,
    configRevision: toInt(row.configRevision),
    lifecycleRevision: toInt(row.lifecycleRevision),
    status: text(row.status) as BindingStatus,
    currentDeploymentId: textOrNull(row.currentDeploymentId),
    currentReleaseId: textOrNull(row.currentReleaseId),
    createdAt: iso(toDate(row.createdAt)),
    updatedAt: iso(toDate(row.updatedAt)),
  };
}

function decodeOperation(row: Record<string, unknown>): OperationRow {
  return {
    operationId: text(row.operationId),
    bindingId: text(row.bindingId),
    type: text(row.type),
    idempotencyKey: text(row.idempotencyKey),
    payloadHash: text(row.payloadHash),
    desiredRevision: toInt(row.desiredRevision),
    state: text(row.state) as OperationState,
    step: text(row.step),
    attempt: toInt(row.attempt),
    externalRefs: readJson<Record<string, unknown>>(row.externalRefs, {}),
    lastErrorReason: textOrNull(row.lastErrorReason),
    actorId: textOrNull(row.actorId),
    traceId: text(row.traceId),
    nextAttemptAt: toDateOrNull(row.nextAttemptAt),
    createdAt: toDate(row.createdAt),
    finishedAt: toDateOrNull(row.finishedAt),
  };
}

function toOperation(row: OperationRow): OperationView {
  const retryable = isOrdinaryRetryable(row.state, row.externalRefs);
  return {
    operationId: row.operationId,
    bindingId: row.bindingId,
    type: row.type,
    state: row.state,
    step: row.step,
    attempt: row.attempt,
    externalRefs: row.externalRefs,
    revision: row.desiredRevision,
    traceId: row.traceId,
    error: row.lastErrorReason
      ? { reason: row.lastErrorReason, retryable, step: row.step }
      : null,
    actorId: row.actorId,
    createdAt: iso(row.createdAt),
    finishedAt: isoOrNull(row.finishedAt),
    nextAttemptAt: isoOrNull(row.nextAttemptAt),
  };
}

const ATTEMPT_INTENT_KEYS = [
  'type',
  'releaseId',
  'deploymentId',
  'rollbackToDeploymentId',
  'fromDeploymentId',
  'checksum',
  'sourceCommit',
] as const;

/** Target facts copied onto a new attempt. Execution ids and leases stay behind. */
function attemptIntentRefs(
  refs: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const intent: Record<string, unknown> = {};
  for (const key of ATTEMPT_INTENT_KEYS) {
    if (refs[key] !== undefined) intent[key] = refs[key];
  }
  return intent;
}

/** Copies the release the operation names so the managed gate can match it. */
function operationRefs(
  input: CreateOperationInput,
): Readonly<Record<string, unknown>> {
  const releaseId = input.parameters.releaseId;
  const namedRollback = input.parameters.rollbackToDeploymentId;
  const rollbackTarget = input.parameters.targetReleaseExecutionId;
  const deploymentId = input.parameters.deploymentId;
  const target =
    typeof namedRollback === 'string' && namedRollback.trim()
      ? namedRollback.trim()
      : typeof rollbackTarget === 'string' && rollbackTarget.trim()
        ? rollbackTarget.trim()
        : typeof deploymentId === 'string' && deploymentId.trim()
          ? deploymentId.trim()
          : '';
  return {
    type: input.type,
    ...(typeof releaseId === 'string' && releaseId.trim()
      ? { releaseId: releaseId.trim() }
      : {}),
    ...(target
      ? {
          deploymentId: target,
          ...(input.type === 'rollback'
            ? { rollbackToDeploymentId: target }
            : {}),
        }
      : {}),
  };
}

const DESIRED_RECONCILE_FIELDS = [
  'status',
  'state',
  'operationOutcome',
  'hostId',
  'releaseId',
  'version',
  'artifactDigest',
  'runtimeStatus',
  'applyCurrentRelease',
] as const;

/** Reconcile accepts a reason. A desired host result is not an input. */
function rejectDesiredReconcileOutcome(input: ReconcileOperationInput): void {
  const record = input as ReconcileOperationInput & Record<string, unknown>;
  const present = DESIRED_RECONCILE_FIELDS.filter((key) => key in record);
  if (present.length === 0) return;
  throw deploymentError(
    'INVALID_ARGUMENT',
    'RECONCILE_DESIRED_OUTCOME',
    'Reconcile reads the host back. It does not accept a desired status or observation.',
    { fields: [...present] },
  );
}
