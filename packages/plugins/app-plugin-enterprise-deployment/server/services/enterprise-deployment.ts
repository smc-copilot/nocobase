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
  RETRYABLE_OPERATION_STATES,
  type AdoptDryRunView,
  type AdoptInput,
  type BindingStatus,
  type BindingView,
  type CreateBindingInput,
  type CreateOperationInput,
  type IdentityMode,
  type IdentityState,
  type OperationState,
  type OperationView,
  type Page,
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
  readonly ids?: () => string;
  readonly now?: () => Date;
  readonly serializer?: BindingWriteSerializer;
}

interface Actor {
  readonly actorId: string | null;
  readonly traceId?: string;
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
 * Confirmed adopt and lifecycle execution stay `needsReview` in this slice.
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
  }): Promise<Page<BindingView>> {
    const connection = this.connection();
    const [rows, total] = await Promise.all([
      connection.query
        .selectFrom(tables.bindings)
        .selectAll()
        .orderBy('createdAt', 'desc')
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize)
        .execute(),
      this.count(tables.bindings, connection),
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
      const validation = await this.validateLogicalApp(input.appId, traceId);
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
              hubDeploymentId: null,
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
              logicalAppValidation: validation,
              publicBaseUrl: input.publicBaseUrl,
              ...(input.configProfileId
                ? { configProfileId: input.configProfileId }
                : {}),
              ...(validation === HUB_VALIDATION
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

  public createOperation(
    actor: Actor,
    bindingId: string,
    input: CreateOperationInput,
    idempotencyKey: string,
  ): Promise<OperationView> {
    const hash = payloadHash({
      type: input.type,
      expectedRevision: input.expectedRevision,
      parameters: input.parameters,
    });
    return this.writeOperation(bindingId, input.type, idempotencyKey, hash, {
      actor,
      expectedRevision: input.expectedRevision,
      state: 'needsReview',
      step: 'recorded',
      reason: 'EXECUTION_DEFERRED',
      externalRefs: { type: input.type },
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
    const current = await this.findOperation(operationId);
    if (!current) {
      throw deploymentError(
        'NOT_FOUND',
        'OPERATION_NOT_FOUND',
        'The deployment operation was not found.',
      );
    }
    return this.serializer.exclusive(`binding:${current.bindingId}`, () =>
      this.options.database.transaction(async (connection) => {
        const current = await this.findOperation(operationId, connection);
        if (!current) {
          throw deploymentError(
            'NOT_FOUND',
            'OPERATION_NOT_FOUND',
            'The deployment operation was not found.',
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
            'Only a failed or needsReview operation can be retried.',
          );
        }
        const previousKey = textOrNull(
          current.externalRefs.retryIdempotencyKey,
        );
        const previousHash = textOrNull(current.externalRefs.retryPayloadHash);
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
        const binding = await this.requireBinding(
          current.bindingId,
          connection,
        );
        this.assertNoActive(
          await this.findActive(current.bindingId, connection, operationId),
        );
        this.assertRevision(binding.lifecycleRevision, input.expectedRevision);
        const now = this.now();
        const nextRevision = binding.lifecycleRevision + 1;
        await connection.query
          .updateTable(tables.bindings)
          .set({ lifecycleRevision: nextRevision, updatedAt: now })
          .where('bindingId', '=', current.bindingId)
          .where('lifecycleRevision', '=', binding.lifecycleRevision)
          .execute();
        const externalRefs = {
          ...current.externalRefs,
          retryIdempotencyKey: idempotencyKey,
          retryPayloadHash: hash,
          retryReason: input.reason,
        };
        await connection.query
          .updateTable(tables.operations)
          .set({
            attempt: current.attempt + 1,
            state: 'needsReview',
            step: 'retryRecorded',
            desiredRevision: input.expectedRevision,
            lastErrorReason: current.lastErrorReason ?? 'EXECUTION_DEFERRED',
            externalRefs: writeJson(externalRefs),
            actorId: actor.actorId,
            traceId: createTraceId(actor.traceId),
          })
          .where('operationId', '=', operationId)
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
      readonly reason: string;
      readonly externalRefs: Readonly<Record<string, unknown>>;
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

  private async validateLogicalApp(
    appId: string,
    traceId: string,
  ): Promise<typeof LOCAL_ONLY_VALIDATION | typeof HUB_VALIDATION> {
    if (!this.options.hub.configured) return LOCAL_ONLY_VALIDATION;
    const app = await this.options.hub.readApp(appId, traceId);
    if (!app) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'LOGICAL_APP_NOT_FOUND',
        'The Identity Hub has no application with this id.',
        { appId },
      );
    }
    rejectInactiveLogicalApp(appId, app.status);
    return HUB_VALIDATION;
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

function toBinding(row: Record<string, unknown>): BindingView {
  return {
    bindingId: text(row.bindingId),
    logicalAppId: text(row.logicalAppId),
    environmentId: text(row.environmentId),
    releaseAppId: textOrNull(row.releaseAppId),
    hostScopeId: text(row.hostScopeId),
    hubDeploymentId: textOrNull(row.hubDeploymentId),
    identityMode: text(row.identityMode) as IdentityMode,
    identityState: text(row.identityState) as IdentityState,
    configRevision: toInt(row.configRevision),
    lifecycleRevision: toInt(row.lifecycleRevision),
    status: text(row.status) as BindingStatus,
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
  const retryable = row.state === 'failed' || row.state === 'needsReview';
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
