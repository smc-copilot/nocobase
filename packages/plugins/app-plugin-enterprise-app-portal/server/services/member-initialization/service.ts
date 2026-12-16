import { randomUUID } from 'node:crypto';

import {
  isUniqueConstraintViolation,
  type DatabaseManager,
} from '@nocobase/db';

import {
  WEKNORA_API_PLATFORM_KEY_ENV,
  type EnterpriseAppPortalConfig,
} from '../../config.js';
import { portalError } from '../../errors.js';
import type { AgentGrantsService } from '../agent-grants.js';
import type { AgentGrantsReadService } from '../agent-grants-read.js';
import type { CasdoorApplicationGrants } from '../casdoor-application-grants.js';
import type { DnsLookup } from '../url-guard.js';
import {
  resolveMemberIdentity,
  tokenNameFromEmail,
  type DirectoryUser,
} from './identity.js';
import {
  modelNamesOf,
  tokenPolicyFromEnv,
  type KeyPolicy,
  type TokenPolicy,
} from './policy.js';
import {
  executeInitialization,
  type ExecuteInitResult,
  type MemberInitPorts,
  type ModelPortResult,
  type RemoteResult,
} from './execute.js';
import { aggregateStatus } from './aggregate.js';
import {
  createWeKnoraAccount,
  findDirectoryUser,
  listTenantModels,
  managementRoleInSpace,
  readManagementIdentity,
  setDirectoryUserActive,
  verifyPersonalSpace,
} from '../weknora/member-account.js';
import { WeKnoraInitClient } from '../weknora/init-client.js';
import { readNonEmptyString } from '../weknora/native-contracts.js';
import {
  effectiveMemberInitPlatformApiKeyRef,
  tryResolveSystemAdmin,
  tryResolvePlatformKey,
  type WeKnoraResolvedPrincipal,
} from '../weknora/credentials.js';
import {
  assertWeKnoraApiBaseUrl,
  parseWeKnoraManagementUrl,
} from '../weknora/url-guard.js';
import { weknoraGuardOptionsFrom } from '../weknora/runtime-config.js';
import type { WeKnoraInstanceRecord } from '../weknora/instance-store.js';
import type { WeKnoraInstanceService } from '../weknora/instance-service.js';
import type { WeKnoraOutboundRequest } from '../weknora/http-client.js';
import {
  configureEmployeeModels,
  reconcileEmployeeModels,
  unavailableModels,
  PURPOSES,
  type RecordedModel,
} from './models.js';
import {
  issueDedicatedSpaceKey,
  SPACE_API_KEY_SLOT,
  spaceKeyListedState,
} from './space-key.js';
import {
  locatorFromStoredHash,
  requestDigest,
  sameInitRequest,
  type InitRequestPayload,
} from './request-hash.js';
import {
  describeEmployeeToken,
  fetchIssuerGroups,
  issueEmployeeToken,
  normalizeSeal,
  type SealSecret,
  type UnsealSecret,
} from '../new-api/token-client.js';
import { groupModels, maskSecret } from './resource-view.js';
import { redactUnknown } from '../weknora/redact.js';
import { positiveIntegerId } from '../weknora/tenant-id.js';

export interface MemberInitResourceView {
  readonly weknoraUser: {
    readonly userId: string | null;
    readonly homeTenantId: string | null;
    readonly state: string;
  };
  readonly weknoraSpace: {
    readonly instanceId?: string;
    readonly targetTenantId: string | null;
    readonly employeeRole: string | null;
    readonly state: string;
    readonly verifiedAt?: string | null;
  };
  readonly modelKey: {
    readonly state: string;
    readonly group?: string | null;
    readonly verifiedAt?: string | null;
    readonly errorCode?: string;
  };
  readonly models: ReadonlyArray<{
    readonly purpose: string;
    readonly name: string | null;
    readonly modelId: string | null;
    readonly state: string;
    readonly configured: boolean;
    readonly verified: boolean;
    readonly errorCode?: string;
  }>;
  readonly defaults: {
    readonly state: string;
    readonly matches: {
      readonly chat: boolean;
      readonly vision: boolean;
      readonly embedding: boolean;
      readonly rerank: boolean;
    };
    readonly configuredCount: number;
    readonly verifiedCount: number;
  };
  readonly spaceKey: {
    readonly state: string;
    readonly errorCode?: string;
    readonly nextAction?: string;
    readonly remoteId?: string | null;
  };
}

export interface MemberInitRunView {
  readonly runId: string;
  readonly kind: string;
  readonly appCode: string;
  readonly memberId: string | null;
  readonly casdoorSubjectId: string | null;
  readonly locator: string | null;
  readonly status: string;
  readonly steps: ExecuteInitResult['steps'];
  readonly effects: ExecuteInitResult['effects'];
  readonly resources?: MemberInitResourceView;
  readonly errorCode?: string;
  readonly historicalMemberUnlinked?: boolean;
}

interface StoredRun extends MemberInitRunView {
  readonly actorId: string;
  readonly idemKey: string | null;
  readonly requestHash: string;
  readonly leaseUntil?: Date | null;
  readonly createdAt?: Date | null;
}

const RESERVE_LEASE_MS = 15 * 60 * 1000;
type ReconciledStep = {
  state: string;
  errorCode?: string;
  configured?: boolean;
  verified?: boolean;
};
const MODEL_STEP = {
  chat: 'MODEL_CHAT',
  vision: 'MODEL_VISION',
  embedding: 'MODEL_EMBEDDING',
  rerank: 'MODEL_RERANK',
} as const;
type ReconciledKey =
  | 'WK_USER'
  | 'WK_SPACE'
  | 'WK_KEY'
  | 'DEFAULTS'
  | (typeof MODEL_STEP)[keyof typeof MODEL_STEP];
interface ReconcileObservations {
  steps: Record<ReconciledKey, ReconciledStep>;
  matches: MemberInitResourceView['defaults']['matches'];
}

export class MemberInitializationService {
  public constructor(
    private readonly database: () => DatabaseManager,
    private readonly config: () => EnterpriseAppPortalConfig,
    private readonly env: () => Readonly<Record<string, string | undefined>>,
    private readonly agentGrants: AgentGrantsService,
    private readonly read: AgentGrantsReadService,
    private readonly grants: CasdoorApplicationGrants,
    private readonly weknora: WeKnoraInstanceService,
    private readonly fetchImpl: typeof fetch,
    private readonly lookup: DnsLookup | undefined,
    private readonly sealSecret: SealSecret | undefined,
    private readonly unsealSecret: UnsealSecret | undefined,
  ) {}

  public async sync(appCode: string): Promise<{
    scanned: number;
    inserted: number;
    refreshed: number;
    revoked: number;
    conflicted: number;
    complete: boolean;
  }> {
    const employees = await this.read.listAuthorizedEmployees(appCode);
    let inserted = 0;
    let refreshed = 0;
    for (const employee of employees) {
      const user = await this.grants.findUser(employee.casdoorUserId);
      if (!user) continue;
      const identity = resolveMemberIdentity(toDirectoryUser(user));
      const wrote = await this.upsertMember(user.owner, identity);
      if (wrote.action === 'inserted') inserted += 1;
      else refreshed += 1;
    }
    return {
      scanned: employees.length,
      inserted,
      refreshed,
      revoked: 0,
      conflicted: 0,
      complete: true,
    };
  }

  private async upsertMember(
    org: string,
    identity: ReturnType<typeof resolveMemberIdentity>,
  ): Promise<{
    readonly id: string;
    readonly action: 'inserted' | 'refreshed';
  }> {
    const query = this.database().connection().query;
    const now = new Date();
    const existing = await query
      .selectFrom('enterprisePortalMembers')
      .select(['id'])
      .where('org', '=', org)
      .where('locator', '=', identity.locator)
      .executeTakeFirst();
    if (existing) {
      await query
        .updateTable('enterprisePortalMembers')
        .set({
          subjectId: identity.subjectId,
          employeeNo: identity.employeeNo,
          email: identity.email,
          displayName: identity.displayName,
          identity: identity.identity,
          updatedAt: now,
        })
        .where('id', '=', existing.id)
        .execute();
      return { id: String(existing.id), action: 'refreshed' };
    }
    const id = randomUUID();
    await query
      .insertInto('enterprisePortalMembers')
      .values({
        id,
        issuer: 'casdoor',
        org,
        locator: identity.locator,
        subjectId: identity.subjectId,
        personId: null,
        employeeNo: identity.employeeNo,
        email: identity.email,
        displayName: identity.displayName,
        identity: identity.identity,
        leaseOwner: null,
        leaseUntil: null,
        fence: 0,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    return { id, action: 'inserted' };
  }

  private async upsertWeKnoraBinding(input: {
    readonly instanceId: string;
    readonly memberId: string;
    readonly locator: string;
    readonly email: string;
    readonly weknoraUserId: string;
    readonly homeTenantId: string | null;
    readonly state?: string;
  }): Promise<string> {
    const query = this.database().connection().query;
    const now = new Date();
    const existing = await query
      .selectFrom('enterprisePortalWeKnoraUserBindings')
      .select(['id', 'weknoraUserId', 'homeTenantId'])
      .where('instanceId', '=', input.instanceId)
      .where('memberId', '=', input.memberId)
      .executeTakeFirst();
    const homeTenantId = positiveIntegerId(input.homeTenantId);
    if (existing) {
      await query
        .updateTable('enterprisePortalWeKnoraUserBindings')
        .set({
          locator: input.locator,
          emailAtBind: input.email,
          weknoraUserId: input.weknoraUserId,
          homeTenantId,
          state: input.state ?? 'VERIFIED',
          verifiedAt: now,
          updatedAt: now,
        })
        .where('id', '=', existing.id)
        .execute();
      return String(existing.id);
    }
    const id = randomUUID();
    await query
      .insertInto('enterprisePortalWeKnoraUserBindings')
      .values({
        id,
        instanceId: input.instanceId,
        memberId: input.memberId,
        locator: input.locator,
        emailAtBind: input.email,
        weknoraUserId: input.weknoraUserId,
        homeTenantId,
        state: input.state ?? 'VERIFIED',
        verifiedAt: now,
        leaseOwner: null,
        leaseUntil: null,
        fence: 0,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    return id;
  }

  private async upsertWeKnoraSpace(input: {
    readonly instanceId: string;
    readonly userBindingId: string;
    readonly targetTenantId: string;
    readonly employeeRole: string;
    readonly ownerIds: readonly string[];
    readonly state?: string;
  }): Promise<string> {
    const query = this.database().connection().query;
    const now = new Date();
    const existing = await query
      .selectFrom('enterprisePortalWeKnoraSpaceBindings')
      .select(['id'])
      .where('userBindingId', '=', input.userBindingId)
      .executeTakeFirst();
    const values = {
      targetTenantId: input.targetTenantId,
      mode: 'personal',
      ownerIds: JSON.stringify(input.ownerIds),
      employeeRole: input.employeeRole,
      state: input.state ?? 'VERIFIED',
      verifiedAt: now,
      updatedAt: now,
    };
    if (existing) {
      await query
        .updateTable('enterprisePortalWeKnoraSpaceBindings')
        .set(values)
        .where('id', '=', existing.id)
        .execute();
      return String(existing.id);
    }
    const id = randomUUID();
    await query
      .insertInto('enterprisePortalWeKnoraSpaceBindings')
      .values({
        id,
        instanceId: input.instanceId,
        userBindingId: input.userBindingId,
        leaseOwner: null,
        leaseUntil: null,
        fence: 0,
        rev: 1,
        createdAt: now,
        ...values,
      })
      .execute();
    return id;
  }

  public async registrationSummary(appCode: string): Promise<
    Readonly<
      Record<
        string,
        {
          readonly weknora: string;
          readonly newApi: string;
          readonly memberId?: string;
          readonly homeTenantId?: string | null;
          readonly targetTenantId?: string | null;
          readonly spaceState?: string;
          readonly modelKeyState?: string;
          readonly spaceKeyState?: string;
          readonly configuredCount?: number;
          readonly verifiedCount?: number;
          readonly defaultsState?: string;
          readonly latestRunId?: string;
          readonly errorCode?: string;
        }
      >
    >
  > {
    try {
      const rows = await this.database()
        .connection()
        .query.selectFrom('enterprisePortalMemberInitRuns')
        .select([
          'id',
          'memberId',
          'requestHash',
          'plan',
          'createdAt',
          'status',
          'errorCode',
        ])
        .where('appCode', '=', appCode)
        .where('kind', 'in', ['apply', 'reconcile'])
        .orderBy('createdAt', 'desc')
        .execute();
      const summary: Record<
        string,
        {
          weknora: string;
          newApi: string;
          memberId?: string;
          homeTenantId?: string | null;
          targetTenantId?: string | null;
          spaceState?: string;
          modelKeyState?: string;
          spaceKeyState?: string;
          configuredCount?: number;
          verifiedCount?: number;
          defaultsState?: string;
          latestRunId?: string;
          errorCode?: string;
        }
      > = {};
      for (const row of rows) {
        const plan = parsePlan(typeof row.plan === 'string' ? row.plan : '');
        const casdoorUserId =
          plan.locator ||
          locatorFromStoredHash(
            typeof row.requestHash === 'string' ? row.requestHash : '',
          );
        if (!casdoorUserId || summary[casdoorUserId]) continue;
        const steps = plan.steps ?? [];
        if (String(row.status) === 'PENDING' || steps.length === 0) continue;
        const wk = steps.find((step) => step.stepKey === 'WK_USER');
        const key = steps.find((step) => step.stepKey === 'KEY');
        const space = steps.find((step) => step.stepKey === 'WK_SPACE');
        const spaceKey = steps.find((step) => step.stepKey === 'WK_KEY');
        const defaults = steps.find((step) => step.stepKey === 'DEFAULTS');
        summary[casdoorUserId] = {
          weknora:
            wk?.state === 'VERIFIED'
              ? 'registered'
              : wk?.errorCode === 'EMPLOYEE_NO_MISSING'
                ? 'missingEmployeeNo'
                : wk?.errorCode === 'WK_LOGIN_FAILED'
                  ? 'loginFailed'
                  : 'unregistered',
          newApi:
            key?.state === 'VERIFIED'
              ? 'issued'
              : key?.errorCode === 'ISSUE_POLICY_BLOCKED' ||
                  key?.errorCode === 'GROUP_MISSING'
                ? 'policyBlocked'
                : 'unregistered',
          memberId:
            plan.memberId ??
            (typeof row.memberId === 'string' ? row.memberId : undefined),
          homeTenantId: plan.resources?.weknoraUser?.homeTenantId ?? null,
          targetTenantId: plan.resources?.weknoraSpace?.targetTenantId ?? null,
          spaceState: space?.state,
          modelKeyState: key?.state,
          spaceKeyState: spaceKey?.state,
          configuredCount: plan.resources?.defaults?.configuredCount,
          verifiedCount: plan.resources?.defaults?.verifiedCount,
          defaultsState: defaults?.state,
          latestRunId: String(row.id),
          errorCode:
            typeof row.errorCode === 'string'
              ? row.errorCode
              : (space?.errorCode ??
                steps.find(
                  (item) => item.stepKey.startsWith('MODEL_') && item.errorCode,
                )?.errorCode ??
                defaults?.errorCode ??
                spaceKey?.errorCode),
        };
      }
      return summary;
    } catch {
      return {};
    }
  }

  public async preview(input: {
    readonly actorId: string;
    readonly appCode: string;
    readonly casdoorUserId: string;
    readonly mode: 'resourcesOnly' | 'grantAndInitialize';
  }): Promise<MemberInitRunView> {
    return this.run({ ...input, kind: 'preview', idemKey: null, write: false });
  }

  public async apply(input: {
    readonly actorId: string;
    readonly appCode: string;
    readonly casdoorUserId: string;
    readonly mode: 'resourcesOnly' | 'grantAndInitialize';
    readonly idemKey: string;
    readonly grant?: {
      readonly expertTemplateIds: readonly string[];
      readonly defaultExpertTemplateId?: string | null;
      readonly password?: string | null;
      readonly role?: string;
      readonly directory?: boolean;
    };
  }): Promise<MemberInitRunView> {
    const payload: InitRequestPayload = {
      mode: input.mode,
      casdoorUserId: input.casdoorUserId,
      templates: input.grant?.expertTemplateIds ?? [],
    };
    const existing = await this.findIdempotent(
      input.actorId,
      input.appCode,
      input.idemKey,
    );
    if (existing) {
      return this.replayIdempotent(existing, payload);
    }
    const reserved = await this.reserveApply(input, payload);
    if (!reserved.ok) {
      const raced = await this.findIdempotent(
        input.actorId,
        input.appCode,
        input.idemKey,
      );
      if (raced) return this.replayIdempotent(raced, payload);
      throw portalError(
        'ABORTED',
        'RESOURCE_BUSY',
        'Another initialization with this Idempotency-Key is already running.',
        undefined,
        409,
      );
    }
    try {
      return await this.run({
        ...input,
        kind: 'apply',
        idemKey: input.idemKey,
        write: true,
        reservedRunId: reserved.runId,
      });
    } catch (error) {
      await this.markReservedFailed(reserved.runId, error);
      throw error;
    }
  }

  public async reconcile(
    runId: string,
    actorId: string,
  ): Promise<MemberInitRunView> {
    const parent = await this.getRun(runId, actorId);
    const binding = await this.resolveBinding(parent.appCode);
    const instance = binding
      ? await this.instanceForBinding(binding.weknoraInstanceId)
      : undefined;
    let observed = unknownReconcileObservations();
    if (
      instance &&
      parent.resources?.weknoraSpace &&
      (!parent.resources.weknoraSpace.instanceId ||
        parent.resources.weknoraSpace.instanceId === instance.id)
    ) {
      const session = await this.openInitClient(instance);
      if (session.ok) {
        observed = await this.reconcileRemote(
          session.client,
          parent.resources,
          instance,
        );
      }
    }
    const steps = parent.steps.map((current) => {
      if (current.stepKey === 'CATALOG')
        return {
          ...current,
          action: 'SKIP' as const,
          state: 'SKIPPED',
          errorCode: undefined,
          retryable: false,
          nextAction: 'NONE',
        };
      if (!Object.hasOwn(observed.steps, current.stepKey)) return current;
      const next = observed.steps[current.stepKey as ReconciledKey];
      return {
        ...current,
        state: next.state,
        errorCode: next.errorCode,
        retryable: false,
        nextAction: reconcileNextAction(next),
      };
    });
    const view: StoredRun = {
      ...parent,
      runId: randomUUID(),
      kind: 'reconcile',
      actorId,
      idemKey: null,
      requestHash: requestDigest({
        mode: 'resourcesOnly',
        casdoorUserId: parent.locator ?? '',
        templates: [],
      }),
      status: aggregateStatus(steps),
      steps,
      effects: emptyEffects(),
      resources: parent.resources
        ? projectReconciledResources(parent.resources, observed)
        : undefined,
      errorCode: undefined,
    };
    await this.persist(view, parent.runId);
    return this.toPublicView(view);
  }

  public async retry(input: {
    readonly runId: string;
    readonly actorId: string;
    readonly appCode: string;
    readonly idemKey: string;
    readonly planId?: string;
  }): Promise<MemberInitRunView> {
    const parent = await this.getRun(input.runId, input.actorId);
    if (parent.steps.some((step) => step.state === 'UNKNOWN')) {
      throw portalError(
        'FAILED_PRECONDITION',
        'REMOTE_UNKNOWN',
        'Unknown writes must be reconciled before retry.',
        undefined,
        409,
      );
    }
    if (
      input.planId &&
      input.planId !== input.runId &&
      input.planId !== parent.runId
    ) {
      throw portalError(
        'FAILED_PRECONDITION',
        'PLAN_STALE',
        'Retry requires a recoverable plan. Use the initialization endpoint to fill remaining gaps.',
        undefined,
        422,
      );
    }
    throw portalError(
      'FAILED_PRECONDITION',
      'PLAN_STALE',
      'Retry requires a recoverable plan. Use the initialization endpoint to fill remaining gaps.',
      undefined,
      422,
    );
  }

  public async getRun(
    runId: string,
    actorId: string,
  ): Promise<MemberInitRunView> {
    const row = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalMemberInitRuns')
      .selectAll()
      .where('id', '=', runId)
      .executeTakeFirst();
    if (!row || String(row.actorId) !== actorId) {
      throw portalError(
        'NOT_FOUND',
        'RUN_NOT_FOUND',
        'Initialization run was not found.',
        undefined,
        404,
      );
    }
    return this.rowToView(row);
  }

  private async run(input: {
    readonly actorId: string;
    readonly appCode: string;
    readonly casdoorUserId: string;
    readonly mode: 'resourcesOnly' | 'grantAndInitialize';
    readonly kind: string;
    readonly idemKey: string | null;
    readonly write: boolean;
    readonly reservedRunId?: string;
    readonly grant?: {
      readonly expertTemplateIds: readonly string[];
      readonly defaultExpertTemplateId?: string | null;
      readonly password?: string | null;
      readonly role?: string;
      readonly directory?: boolean;
    };
  }): Promise<MemberInitRunView> {
    const env = this.env();
    const settings = this.config().memberInitialization;
    const enabled =
      settings?.enabled === true || env.MEMBER_INIT_ENABLED === 'true';
    if (!enabled) {
      throw portalError(
        'FAILED_PRECONDITION',
        'MEMBER_INIT_DISABLED',
        'Member initialization is disabled.',
        undefined,
        422,
      );
    }
    const binding = await this.resolveBinding(input.appCode);
    const instance = binding
      ? await this.instanceForBinding(binding.weknoraInstanceId)
      : undefined;
    const user = await this.grants.findUser(input.casdoorUserId);
    if (!user || user.isForbidden || user.isDeleted) {
      throw portalError(
        'PERMISSION_DENIED',
        'CASDOOR_USER_NOT_AUTHORIZED',
        'The Casdoor user is missing, forbidden, or deleted.',
      );
    }
    const identity = resolveMemberIdentity(toDirectoryUser(user));
    const employees = await this.read.listAuthorizedEmployees(input.appCode);
    const appAuthorized = employees.some(
      (employee) => employee.casdoorUserId === input.casdoorUserId,
    );
    if (!appAuthorized) {
      throw portalError(
        'PERMISSION_DENIED',
        'CASDOOR_USER_NOT_AUTHORIZED',
        'Casdoor does not allow this employee to use the application.',
      );
    }
    const names = modelNamesOf(this.env());
    const policy =
      (settings?.tokenPolicy as TokenPolicy | null) ??
      tokenPolicyFromEnv(this.env(), names);
    const tokenName = tokenNameFromEmail(identity.email);
    const member = await this.upsertMember(user.owner, identity);
    const existingKey = await this.loadModelKey(member.id, binding?.gatewayId);
    let account: RemoteResult | undefined;
    let spaceHome: string | null = null;
    let session:
      | Awaited<ReturnType<MemberInitializationService['openInitClient']>>
      | undefined;
    let ownerConfirmed = false;
    let spaceBindingId: string | undefined;
    let spaceKeyRemoteId: string | null = null;
    let employeeKeyPlain: string | undefined;
    let provenKey = false;
    if (
      existingKey?.sealed &&
      existingKey.state === 'VERIFIED' &&
      this.unsealSecret
    ) {
      try {
        employeeKeyPlain = this.unsealSecret(existingKey.sealed);
        provenKey = Boolean(employeeKeyPlain?.trim());
      } catch {
        provenKey = false;
      }
    }
    const issuerGroups =
      input.write && !provenKey
        ? await fetchIssuerGroups(this.env(), this.fetchImpl)
        : (settings?.issuerGroups ?? []);
    let lastModels: ModelPortResult | undefined;

    if (input.write && instance) {
      session = await this.openInitClient(instance);
    }

    const ports: MemberInitPorts = {
      runOctop:
        input.write && input.mode === 'grantAndInitialize'
          ? async () => {
              const operation = await this.agentGrants.createGrant(
                input.appCode,
                {
                  casdoorUserId: input.casdoorUserId,
                  expertTemplateIds: [
                    ...(input.grant?.expertTemplateIds ?? []),
                  ],
                  defaultExpertTemplateId:
                    input.grant?.defaultExpertTemplateId ?? null,
                  password: input.grant?.password ?? null,
                  role: input.grant?.role,
                  directory: input.grant?.directory,
                },
                input.actorId,
              );
              if (operation.status === 'OUTCOME_UNKNOWN') {
                return {
                  state: 'UNKNOWN',
                  errorCode:
                    operation.errorCode ?? 'OCTOP_USER_CREATE_OUTCOME_UNKNOWN',
                };
              }
              if (
                operation.status === 'FAILED_NO_MUTATION' ||
                operation.status === 'BLOCKED' ||
                operation.status === 'EXPERT_INSTALL_FAILED'
              ) {
                return {
                  state: 'FAILED',
                  errorCode: operation.errorCode ?? operation.status,
                };
              }
              return { state: 'VERIFIED' };
            }
          : undefined,
      createWeKnoraUser:
        input.write && identity.employeeNo && identity.email
          ? async () => {
              await this.recordStepIntent(input.reservedRunId, 'WK_USER');
              if (!session || !session.ok) {
                return {
                  state: 'BLOCKED',
                  errorCode: session?.errorCode ?? 'CONFIG_MISSING',
                };
              }
              if (!session.identity.isSystemAdmin) {
                return { state: 'BLOCKED', errorCode: 'WK_ACCESS_DENIED' };
              }
              const bound = await this.loadUserBinding(
                binding!.weknoraInstanceId,
                member.id,
              );
              const result = await createWeKnoraAccount(session.client, {
                employeeNo: identity.employeeNo!,
                email: identity.email!,
                boundUserId: bound?.weknoraUserId,
              });
              account = result;
              if (result.state === 'VERIFIED' && result.remoteId && binding) {
                await this.upsertWeKnoraBinding({
                  instanceId: binding.weknoraInstanceId,
                  memberId: member.id,
                  locator: identity.locator,
                  email: identity.email!,
                  weknoraUserId: result.remoteId,
                  homeTenantId: result.homeTenantId ?? null,
                  state: result.homeTenantId ? 'VERIFIED' : 'PENDING',
                });
              }
              return result;
            }
          : undefined,
      readSpace:
        input.write && identity.employeeNo
          ? async () => {
              if (!session || !session.ok) {
                return {
                  state: 'BLOCKED',
                  errorCode: session?.errorCode ?? 'CONFIG_MISSING',
                };
              }
              const nativeId = account?.remoteId;
              if (!nativeId) {
                return { state: 'BLOCKED', errorCode: 'WAIT_SPACE' };
              }
              const space = await verifyPersonalSpace(session.client, {
                weknoraUserId: nativeId,
                homeTenantId: account?.homeTenantId ?? null,
                isNewAccount: account?.reused === false,
              });
              spaceHome =
                space.state === 'VERIFIED' && space.employeeIsOwner
                  ? (space.targetTenantId ?? null)
                  : null;
              if (
                space.state === 'VERIFIED' &&
                space.targetTenantId &&
                space.employeeIsOwner &&
                binding &&
                identity.email
              ) {
                const userBindingId = await this.upsertWeKnoraBinding({
                  instanceId: binding.weknoraInstanceId,
                  memberId: member.id,
                  locator: identity.locator,
                  email: identity.email,
                  weknoraUserId: nativeId,
                  homeTenantId: account?.homeTenantId ?? null,
                });
                spaceBindingId = await this.upsertWeKnoraSpace({
                  instanceId: binding.weknoraInstanceId,
                  userBindingId,
                  targetTenantId: space.targetTenantId,
                  employeeRole: 'owner',
                  ownerIds: space.ownerIds ?? [],
                });
                const role = await managementRoleInSpace(
                  session.client,
                  space.targetTenantId,
                  session.identity.userId,
                );
                ownerConfirmed = role === 'owner';
              }
              return {
                ...space,
                managementIsOwner: ownerConfirmed,
              };
            }
          : undefined,
      issueSpaceKey: input.write
        ? async () => {
            await this.recordStepIntent(input.reservedRunId, 'WK_KEY');
            if (!session || !session.ok || !spaceHome) {
              return { state: 'BLOCKED', errorCode: 'WAIT_OWNER' };
            }
            const keyPolicy =
              (settings?.keyPolicy as KeyPolicy | null) ??
              spaceKeyPolicy(this.env());
            if (!keyPolicy) {
              return { state: 'BLOCKED', errorCode: 'KEY_SCOPE_REQUIRED' };
            }
            const existing = spaceBindingId
              ? await this.loadSpaceKeyBinding(spaceBindingId)
              : null;
            const issued = await issueDedicatedSpaceKey(session.client, {
              tenantId: spaceHome,
              policy: keyPolicy,
              existingRemoteId: existing?.remoteId,
            });
            spaceKeyRemoteId = issued.remoteId ?? existing?.remoteId ?? null;
            const { secret, ...publicResult } = issued;
            if (
              issued.state === 'VERIFIED' &&
              ((issued.reused &&
                !this.hasUsableSpaceKey(existing, issued.remoteId)) ||
                (!issued.reused &&
                  (!secret || !spaceBindingId || !this.sealSecret)))
            ) {
              return {
                ...publicResult,
                state: 'BLOCKED',
                errorCode: 'SECRET_UNAVAILABLE',
              };
            }
            if (secret && spaceBindingId && this.sealSecret) {
              try {
                const sealed = normalizeSeal(this.sealSecret(secret));
                await this.upsertSpaceKeyBinding({
                  spaceId: spaceBindingId,
                  remoteId: issued.remoteId ?? '',
                  sealed: sealed.sealed,
                  keyVersion: sealed.keyVersion,
                  state: 'VERIFIED',
                });
              } catch {
                await this.upsertSpaceKeyBinding({
                  spaceId: spaceBindingId,
                  remoteId: issued.remoteId ?? '',
                  sealed: null,
                  keyVersion: 1,
                  state: 'SECRET_UNAVAILABLE',
                });
                return {
                  ...publicResult,
                  state: 'BLOCKED',
                  errorCode: 'SECRET_UNAVAILABLE',
                };
              }
            } else if (
              issued.remoteId &&
              spaceBindingId &&
              issued.errorCode === 'SECRET_UNAVAILABLE'
            ) {
              await this.upsertSpaceKeyBinding({
                spaceId: spaceBindingId,
                remoteId: issued.remoteId,
                sealed: existing?.sealed ?? null,
                keyVersion: existing?.keyVersion ?? 1,
                state: 'SECRET_UNAVAILABLE',
              });
            }
            return publicResult;
          }
        : undefined,
      issueModelKey:
        input.write && identity.identity === 'VERIFIED' && policy && tokenName
          ? async () => {
              await this.recordStepIntent(input.reservedRunId, 'KEY');
              const issued = await issueEmployeeToken(
                this.env(),
                {
                  name: tokenName,
                  policy,
                  existing: existingKey?.externalTokenId
                    ? {
                        externalTokenId: existingKey.externalTokenId,
                        sealed: existingKey.sealed,
                        keyVersion: existingKey.keyVersion,
                        tokenName: existingKey.tokenName,
                      }
                    : null,
                },
                this.fetchImpl,
                this.sealSecret,
              );
              if (issued.remoteId && binding) {
                const sealed = issued.sealed ?? existingKey?.sealed ?? null;
                const keyVersion =
                  issued.keyVersion ?? existingKey?.keyVersion ?? 1;
                if (
                  issued.state === 'VERIFIED' &&
                  sealed &&
                  this.unsealSecret
                ) {
                  try {
                    employeeKeyPlain = this.unsealSecret(sealed);
                  } catch {
                    employeeKeyPlain = undefined;
                  }
                }
                if (issued.state === 'VERIFIED' && employeeKeyPlain) {
                  // The token is already issued and sealed. Model discovery
                  // and provider inference are outside initialization.
                  await this.upsertModelKey({
                    memberId: member.id,
                    gatewayId: binding.gatewayId,
                    tokenName,
                    group: policy.group,
                    externalTokenId: issued.remoteId,
                    sealed,
                    keyVersion,
                    state: 'VERIFIED',
                    catalog: issued.reused
                      ? (existingKey?.catalog ?? [])
                      : [...new Set(policy.allowedModels)],
                  });
                  return {
                    state: 'VERIFIED',
                    remoteId: issued.remoteId,
                    reused: issued.reused,
                  };
                }
                if (
                  issued.errorCode === 'SECRET_UNAVAILABLE' ||
                  issued.posted ||
                  issued.state === 'VERIFIED'
                ) {
                  await this.upsertModelKey({
                    memberId: member.id,
                    gatewayId: binding.gatewayId,
                    tokenName,
                    group: policy.group,
                    externalTokenId: issued.remoteId,
                    sealed,
                    keyVersion,
                    state: 'SECRET_UNAVAILABLE',
                    catalog: [],
                  });
                  return {
                    state: 'BLOCKED',
                    errorCode: 'SECRET_UNAVAILABLE',
                    remoteId: issued.remoteId,
                    reused: issued.reused,
                    posted: issued.posted,
                  };
                }
              }
              return {
                state: issued.state,
                errorCode: issued.errorCode,
                remoteId: issued.remoteId,
                reused: issued.reused,
                posted: issued.posted,
              };
            }
          : undefined,
      configureModels: input.write
        ? async () => {
            await this.recordStepIntent(input.reservedRunId, 'MODEL_CHAT');
            if (
              !instance ||
              !spaceHome ||
              !spaceBindingId ||
              !account?.remoteId ||
              !names ||
              !employeeKeyPlain
            ) {
              lastModels = unavailableModels();
              return lastModels;
            }
            const platform = this.modelClient(instance, spaceHome);
            if (!platform) {
              lastModels = unavailableModels('WK_PLATFORM_KEY_UNAVAILABLE');
              return lastModels;
            }
            const known = await this.loadRecordedModels(
              input.appCode,
              member.id,
              instance.id,
              account.remoteId,
              spaceHome,
            );
            lastModels = await configureEmployeeModels(platform, {
              tenantId: spaceHome,
              employeeKey: employeeKeyPlain,
              names,
              known,
              modelBaseUrl:
                env.NEW_API_MODEL_BASE_URL?.trim().replace(/\/+$/u, '') ?? '',
            });
            return lastModels;
          }
        : undefined,
    };

    const planned = !input.write;
    const result = await executeInitialization(
      {
        mode: input.mode,
        identity,
        appAuthorized,
        bindingPresent: Boolean(binding?.weknoraInstanceId && instance),
        tokenPolicy: policy,
        issuerGroups:
          issuerGroups.length > 0
            ? issuerGroups
            : (settings?.issuerGroups ?? []),
        keyPolicy:
          (settings?.keyPolicy as KeyPolicy | null) ??
          spaceKeyPolicy(this.env()),
        ownerConfirmed,
        modelNames: names,
        existingProvenKey: provenKey,
        boundUserName: null,
        boundEmail: null,
        duplicateEmployeeNo: false,
      },
      planned
        ? {
            runOctop: async () => ({ state: 'PENDING' }),
            createWeKnoraUser: async () => ({ state: 'PENDING' }),
            readSpace: async () => ({ state: 'PENDING' }),
            issueSpaceKey: async () => ({ state: 'PENDING' }),
            issueModelKey: async () => ({ state: 'PENDING' }),
          }
        : ports,
    );

    const resources = buildResources(result.steps, {
      instanceId: instance?.id,
      userId: account?.remoteId ?? null,
      homeTenantId: account?.homeTenantId ?? null,
      targetTenantId: spaceHome,
      group: policy?.group ?? null,
      models: lastModels,
      names,
      spaceKeyRemoteId,
    });
    const payload: InitRequestPayload = {
      mode: input.mode,
      casdoorUserId: input.casdoorUserId,
      templates: input.grant?.expertTemplateIds ?? [],
    };
    const view: StoredRun = {
      runId: input.reservedRunId ?? randomUUID(),
      kind: input.kind,
      appCode: input.appCode,
      memberId: member.id,
      casdoorSubjectId: identity.subjectId,
      locator: identity.locator,
      actorId: input.actorId,
      status: planned ? 'PLANNED' : result.status,
      steps: result.steps,
      effects: result.effects,
      resources,
      idemKey: input.idemKey,
      requestHash: requestDigest(payload),
      ...(result.status === 'BLOCKED'
        ? { errorCode: result.steps.find((item) => item.errorCode)?.errorCode }
        : {}),
    };
    await this.persist(view);
    return this.toPublicView(view);
  }

  private async resolveBinding(appCode: string): Promise<{
    gatewayId: string;
    weknoraInstanceId: string;
    revision: string;
  } | null> {
    const env = this.env();
    const settings = this.config().memberInitialization;
    const configured = settings?.bindings?.[appCode] ?? null;
    const envInstance = env.MEMBER_INIT_WEKNORA_INSTANCE_ID?.trim() || '';
    const envGateway = env.MEMBER_INIT_GATEWAY_ID?.trim() || '';
    if (
      configured?.weknoraInstanceId &&
      envInstance &&
      configured.weknoraInstanceId !== envInstance
    ) {
      throw portalError(
        'FAILED_PRECONDITION',
        'CONFIG_MISSING',
        'Member initialization instance binding conflicts with the environment override.',
        undefined,
        422,
      );
    }
    const instanceId = configured?.weknoraInstanceId || envInstance;
    if (!instanceId) return null;
    const instance = await this.weknora.getInstanceById(instanceId);
    if (
      instance &&
      configured?.revision &&
      String(instance.revision) !== String(configured.revision)
    ) {
      throw portalError(
        'FAILED_PRECONDITION',
        'CONFIG_MISSING',
        'The WeKnora instance revision does not match the initialization binding.',
        undefined,
        422,
      );
    }
    if (!instance && !this.envWeKnoraPrincipal()) return null;
    return {
      gatewayId: configured?.gatewayId || envGateway || 'new-api',
      weknoraInstanceId: instance?.id ?? instanceId,
      revision: instance ? String(instance.revision) : 'env',
    };
  }

  /** Catalog row when present; otherwise the operator's WEKNORA_API_* connection. */
  private async instanceForBinding(
    instanceId: string,
  ): Promise<WeKnoraInstanceRecord | undefined> {
    const stored = await this.weknora.getInstanceById(instanceId);
    if (stored) return stored;
    const principal = this.envWeKnoraPrincipal();
    const apiBaseUrl = this.env().WEKNORA_API_HOST?.trim().replace(/\/$/u, '');
    if (!principal || !apiBaseUrl) return undefined;
    const now = new Date();
    return {
      id: instanceId,
      appCode: 'member-init',
      deploymentKey: instanceId,
      apiBaseUrl,
      expectedVersion: 'env',
      managementEnabled: true,
      // Env-only connections have no stored selector. Read the Portal platform
      // key from WEKNORA_API_PLATFORM_KEY without requiring a copy under
      // WEKNORA_PORTAL_MODEL_KEY or an extra refs-list entry.
      platformApiKeyRef: WEKNORA_API_PLATFORM_KEY_ENV,
      systemAdminCredentialRef: principal.ref,
      tenantOperatorCredentialRefs: [],
      sourceTenantKeyRefs: [],
      accountControlMode: 'observe',
      probeTenantId: null,
      catalogAppTypeSnapshot: 'weknora',
      casdoorAppKeySnapshot: null,
      confirmedIdentity: null,
      confirmedNormalizedTarget: null,
      identityNeedsConfirmation: false,
      writeFrozen: false,
      freezeReason: null,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    };
  }

  private envWeKnoraPrincipal(): {
    kind: 'systemAdminSession';
    ref: string;
    email: string;
    password: string;
  } | null {
    const email = this.env().WEKNORA_API_USERNAME?.trim() ?? '';
    const password = this.env().WEKNORA_API_PASSWORD?.trim() ?? '';
    if (!email.includes('@') || !password) return null;
    return {
      kind: 'systemAdminSession',
      ref: 'env:WEKNORA_API_USERNAME',
      email,
      password,
    };
  }

  private async openInitClient(instance: WeKnoraInstanceRecord): Promise<
    | {
        ok: true;
        client: WeKnoraInitClient;
        identity: Awaited<ReturnType<typeof readManagementIdentity>> & {
          isSystemAdmin: boolean;
          canAccessAllTenants: boolean;
          userId?: string;
        };
      }
    | { ok: false; errorCode: string }
  > {
    const runtime = this.weknora.runtime();
    const envPrincipal = this.envWeKnoraPrincipal();
    const ref = instance.systemAdminCredentialRef;
    const resolved = ref
      ? tryResolveSystemAdmin(runtime, this.env(), ref)
      : { ok: false as const };
    const principal = resolved.ok
      ? resolved.principal
      : envPrincipal &&
          this.sameWeKnoraOrigin(
            instance.apiBaseUrl,
            this.env().WEKNORA_API_HOST,
          )
        ? envPrincipal
        : null;
    if (!principal) return { ok: false, errorCode: 'CONFIG_MISSING' };
    try {
      await this.assertInitApiBaseUrl(instance.apiBaseUrl);
    } catch {
      return { ok: false, errorCode: 'WK_INSTANCE_UNBOUND' };
    }
    const client = this.initClient(instance, principal);
    const loggedIn = await client.loginSystemAdmin();
    if (!loggedIn) return { ok: false, errorCode: 'WK_LOGIN_FAILED' };
    const identity = await readManagementIdentity(client);
    if ('errorCode' in identity) {
      return { ok: false, errorCode: identity.errorCode };
    }
    return { ok: true, client, identity };
  }

  private modelClient(instance: WeKnoraInstanceRecord, tenantId: string) {
    const ref = effectiveMemberInitPlatformApiKeyRef(
      instance.platformApiKeyRef,
    );
    if (positiveIntegerId(tenantId) !== tenantId) return undefined;
    const resolved = tryResolvePlatformKey(
      this.weknora.runtime(),
      this.env(),
      ref,
    );
    if (!resolved.ok || resolved.principal.kind !== 'platformKey')
      return undefined;
    return this.initClient(instance, resolved.principal, tenantId);
  }

  private initClient(
    instance: WeKnoraInstanceRecord,
    principal: WeKnoraResolvedPrincipal,
    targetTenantId?: string,
  ) {
    const runtime = this.weknora.runtime();
    return new WeKnoraInitClient(
      instance.apiBaseUrl,
      principal,
      this.fetchImpl,
      runtime.remoteTimeoutMs,
      {
        writeGuard: {
          beginRemoteWrite: () => this.weknora.beginRemoteWrite(instance),
        },
        instance,
        gate: {
          beforeRequest: async (request: WeKnoraOutboundRequest) => {
            const current = await this.weknora.getInstanceById(instance.id);
            const fromEnv =
              instance.systemAdminCredentialRef === 'env:WEKNORA_API_USERNAME';
            if (
              fromEnv
                ? current ||
                  !this.sameWeKnoraOrigin(
                    instance.apiBaseUrl,
                    this.env().WEKNORA_API_HOST,
                  )
                : !current || current.revision !== instance.revision
            ) {
              throw portalError(
                'FAILED_PRECONDITION',
                'WEKNORA_CHECK_CONTEXT_SUPERSEDED',
                'The instance configuration changed during initialization.',
              );
            }
            if (
              principal.kind === 'platformKey' &&
              (!targetTenantId ||
                request.tenantId !== targetTenantId ||
                effectiveMemberInitPlatformApiKeyRef(
                  (current ?? instance).platformApiKeyRef,
                ) !== principal.ref ||
                !isModelRequest(request))
            ) {
              throw portalError(
                'PERMISSION_DENIED',
                'WK_ACCESS_DENIED',
                'The platform credential is limited to model configuration for the verified space.',
              );
            }
            const expected = parseWeKnoraManagementUrl(
              current?.apiBaseUrl ?? instance.apiBaseUrl,
            );
            if (request.url.origin !== expected.origin) {
              throw portalError(
                'PERMISSION_DENIED',
                'WEKNORA_API_URL_NOT_ALLOWED',
                'WeKnora requests cannot leave the approved management host.',
              );
            }
          },
        },
      },
    );
  }

  // A matching model name alone cannot establish that Portal manages it.
  // Use only prior applies for the same member, native user and personal space.
  private async loadRecordedModels(
    appCode: string,
    memberId: string,
    instanceId: string,
    userId: string,
    tenantId: string,
  ): Promise<RecordedModel[]> {
    const rows = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalMemberInitRuns')
      .select(['plan'])
      .where('appCode', '=', appCode)
      .where('memberId', '=', memberId)
      .where('kind', '=', 'apply')
      .orderBy('createdAt', 'desc')
      .execute();
    const saved = new Map<string, RecordedModel>();
    for (const row of rows) {
      const resources = parsePlan(
        typeof row.plan === 'string' ? row.plan : '',
      ).resources;
      if (
        !resources?.weknoraSpace ||
        !resources.weknoraUser ||
        (resources.weknoraSpace.instanceId &&
          resources.weknoraSpace.instanceId !== instanceId) ||
        resources.weknoraUser.userId !== userId ||
        resources.weknoraSpace.targetTenantId !== tenantId
      )
        continue;
      for (const model of resources.models ?? []) {
        if (model.modelId && !saved.has(model.purpose)) {
          saved.set(model.purpose, {
            purpose: model.purpose,
            name: model.name,
            modelId: model.modelId,
          });
        }
      }
      if (saved.size === PURPOSES.length) break;
    }
    return [...saved.values()];
  }

  private async assertInitApiBaseUrl(apiBaseUrl: string): Promise<void> {
    const runtime = this.weknora.runtime();
    const options = {
      ...weknoraGuardOptionsFrom(this.config()),
      lookup: this.lookup,
    };
    try {
      await assertWeKnoraApiBaseUrl(
        apiBaseUrl,
        runtime.apiHostAllowlist,
        options,
      );
      return;
    } catch (error) {
      const configured = this.env().WEKNORA_API_HOST;
      if (!this.sameWeKnoraOrigin(apiBaseUrl, configured)) throw error;
      const host = parseWeKnoraManagementUrl(configured ?? '').hostname;
      await assertWeKnoraApiBaseUrl(apiBaseUrl, [host], {
        allowHttp: true,
        allowPrivateDns: true,
        lookup: this.lookup,
      });
    }
  }

  private sameWeKnoraOrigin(
    left: string | undefined,
    right: string | undefined,
  ): boolean {
    if (!left || !right) return false;
    try {
      return (
        parseWeKnoraManagementUrl(left).origin ===
        parseWeKnoraManagementUrl(right).origin
      );
    } catch {
      return false;
    }
  }

  private async loadUserBinding(
    instanceId: string,
    memberId: string,
  ): Promise<
    { weknoraUserId: string | null; homeTenantId: string | null } | undefined
  > {
    const row = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalWeKnoraUserBindings')
      .select(['weknoraUserId', 'homeTenantId'])
      .where('instanceId', '=', instanceId)
      .where('memberId', '=', memberId)
      .executeTakeFirst();
    if (!row) return undefined;
    return {
      weknoraUserId:
        typeof row.weknoraUserId === 'string' ? row.weknoraUserId : null,
      homeTenantId:
        typeof row.homeTenantId === 'string' ? row.homeTenantId : null,
    };
  }

  private async loadModelKey(
    memberId: string,
    gatewayId: string | undefined,
  ): Promise<{
    externalTokenId: string | null;
    sealed: string | null;
    keyVersion: number | null;
    tokenName: string;
    state: string;
    catalog: readonly string[];
  } | null> {
    if (!gatewayId) return null;
    const row = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalMemberModelKeys')
      .select([
        'externalTokenId',
        'sealed',
        'keyVersion',
        'tokenName',
        'state',
        'catalog',
      ])
      .where('memberId', '=', memberId)
      .where('gatewayId', '=', gatewayId)
      .executeTakeFirst();
    if (!row) return null;
    return {
      externalTokenId:
        typeof row.externalTokenId === 'string' ? row.externalTokenId : null,
      sealed: typeof row.sealed === 'string' ? row.sealed : null,
      keyVersion: typeof row.keyVersion === 'number' ? row.keyVersion : null,
      tokenName: String(row.tokenName),
      state: String(row.state),
      catalog: parseCatalog(row.catalog),
    };
  }

  private async upsertModelKey(input: {
    readonly memberId: string;
    readonly gatewayId: string;
    readonly tokenName: string;
    readonly group: string;
    readonly externalTokenId: string;
    readonly sealed: string | null;
    readonly keyVersion: number;
    readonly state: string;
    readonly catalog: readonly string[];
  }): Promise<void> {
    const query = this.database().connection().query;
    const now = new Date();
    const existing = await query
      .selectFrom('enterprisePortalMemberModelKeys')
      .select(['id'])
      .where('memberId', '=', input.memberId)
      .where('gatewayId', '=', input.gatewayId)
      .executeTakeFirst();
    const values = {
      tokenName: input.tokenName,
      group: input.group,
      externalTokenId: input.externalTokenId,
      sealed: input.sealed,
      keyVersion: input.keyVersion,
      state: input.state,
      catalog: JSON.stringify(input.catalog),
      checkedAt: now,
      updatedAt: now,
    };
    if (existing) {
      await query
        .updateTable('enterprisePortalMemberModelKeys')
        .set(values)
        .where('id', '=', existing.id)
        .execute();
      return;
    }
    await query
      .insertInto('enterprisePortalMemberModelKeys')
      .values({
        id: randomUUID(),
        memberId: input.memberId,
        gatewayId: input.gatewayId,
        issuanceId: randomUUID(),
        leaseOwner: null,
        leaseUntil: null,
        fence: 0,
        rev: 1,
        createdAt: now,
        ...values,
      })
      .execute();
  }

  private async findIdempotent(
    actorId: string,
    appCode: string,
    idemKey: string,
  ): Promise<StoredRun | undefined> {
    const row = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalMemberInitRuns')
      .selectAll()
      .where('actorId', '=', actorId)
      .where('appCode', '=', appCode)
      .where('idemKey', '=', idemKey)
      .executeTakeFirst();
    if (!row) return undefined;
    const view = this.rowToView(row);
    return {
      ...view,
      actorId: String(row.actorId),
      idemKey: typeof row.idemKey === 'string' ? row.idemKey : null,
      requestHash: typeof row.requestHash === 'string' ? row.requestHash : '',
      leaseUntil: dateOrNull(row.leaseUntil),
      createdAt: dateOrNull(row.createdAt),
    };
  }

  private rowToView(row: Record<string, unknown>): StoredRun {
    const plan = parsePlan(typeof row.plan === 'string' ? row.plan : '');
    const storedMemberId =
      typeof row.memberId === 'string' ? row.memberId : null;
    const memberId = plan.memberId ?? storedMemberId;
    const historical =
      Boolean(storedMemberId) &&
      plan.memberId == null &&
      plan.casdoorSubjectId === storedMemberId;
    return {
      runId: String(row.id),
      kind: String(row.kind),
      appCode: String(row.appCode),
      memberId: historical ? null : memberId,
      casdoorSubjectId: plan.casdoorSubjectId ?? null,
      locator:
        plan.locator ??
        locatorFromStoredHash(
          typeof row.requestHash === 'string' ? row.requestHash : '',
        ),
      actorId: String(row.actorId),
      status: String(row.status),
      steps: plan.steps ?? [],
      effects: plan.effects ?? emptyEffects(),
      resources: plan.resources,
      idemKey: typeof row.idemKey === 'string' ? row.idemKey : null,
      requestHash: typeof row.requestHash === 'string' ? row.requestHash : '',
      historicalMemberUnlinked: historical || undefined,
      ...(typeof row.errorCode === 'string'
        ? { errorCode: row.errorCode }
        : {}),
      leaseUntil: dateOrNull(row.leaseUntil),
      createdAt: dateOrNull(row.createdAt),
    };
  }

  private toPublicView(view: StoredRun): MemberInitRunView {
    const {
      actorId: _actor,
      idemKey: _idem,
      requestHash: _hash,
      leaseUntil: _lease,
      createdAt: _created,
      ...publicView
    } = view;
    return redactUnknown(publicView) as MemberInitRunView;
  }

  private async replayIdempotent(
    existing: StoredRun,
    payload: InitRequestPayload,
  ): Promise<MemberInitRunView> {
    if (!sameInitRequest(existing.requestHash, payload)) {
      throw portalError(
        'ABORTED',
        'IDEMPOTENCY_CONFLICT',
        'Idempotency-Key was reused with a different request.',
        undefined,
        409,
      );
    }
    if (existing.status === 'PENDING') {
      if (reservationBusy(existing)) {
        throw portalError(
          'ABORTED',
          'RESOURCE_BUSY',
          'Another initialization with this Idempotency-Key is already running.',
          undefined,
          409,
        );
      }
      await this.markReservedFailed(existing.runId, {
        reason: 'REMOTE_UNKNOWN',
      });
      const latest = await this.findIdempotent(
        existing.actorId,
        existing.appCode,
        existing.idemKey ?? '',
      );
      if (latest) return this.toPublicView(latest);
      return this.toPublicView({
        ...existing,
        status: 'FAILED',
        errorCode: 'REMOTE_UNKNOWN',
        leaseUntil: null,
      });
    }
    return this.toPublicView(existing);
  }

  private async reserveApply(
    input: {
      readonly actorId: string;
      readonly appCode: string;
      readonly idemKey: string;
    },
    payload: InitRequestPayload,
  ): Promise<{ ok: true; runId: string } | { ok: false }> {
    const runId = randomUUID();
    const now = new Date();
    try {
      await this.database()
        .connection()
        .query.insertInto('enterprisePortalMemberInitRuns')
        .values({
          id: runId,
          kind: 'apply',
          actorId: input.actorId,
          appCode: input.appCode,
          memberId: null,
          parentRunId: null,
          planId: runId,
          plan: JSON.stringify({
            locator: payload.casdoorUserId,
            steps: [],
            effects: emptyEffects(),
          }),
          planHash: null,
          expiresAt: null,
          idemKey: input.idemKey,
          requestHash: requestDigest(payload),
          configRevision: this.config().memberInitialization?.revision ?? '0',
          operationId: null,
          status: 'PENDING',
          errorCode: null,
          leaseUntil: new Date(now.getTime() + RESERVE_LEASE_MS),
          fence: 0,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
      return { ok: true, runId };
    } catch (error) {
      if (isUniqueConstraintViolation(error)) return { ok: false };
      throw error;
    }
  }

  private async markReservedFailed(
    runId: string,
    error: unknown,
  ): Promise<void> {
    const raw =
      error && typeof error === 'object' && 'reason' in error
        ? error.reason
        : undefined;
    const reason =
      typeof raw === 'string' && raw.length > 0 ? raw : 'REMOTE_UNKNOWN';
    await this.database()
      .connection()
      .query.updateTable('enterprisePortalMemberInitRuns')
      .set({
        status: 'FAILED',
        errorCode: reason.slice(0, 64),
        leaseUntil: null,
        updatedAt: new Date(),
      })
      .where('id', '=', runId)
      .where('status', '=', 'PENDING')
      .execute();
  }

  private async recordStepIntent(
    runId: string | undefined,
    stepKey: string,
  ): Promise<void> {
    if (!runId) return;
    const query = this.database().connection().query;
    const existing = await query
      .selectFrom('enterprisePortalMemberInitSteps')
      .select(['id'])
      .where('runId', '=', runId)
      .where('stepKey', '=', stepKey)
      .where('resourceKey', '=', stepKey)
      .where('attempt', '=', 0)
      .executeTakeFirst();
    if (existing) return;
    const now = new Date();
    await query
      .insertInto('enterprisePortalMemberInitSteps')
      .values({
        id: randomUUID(),
        runId,
        stepKey,
        resourceKey: stepKey,
        attempt: 0,
        state: 'PENDING',
        beforeHash: null,
        afterHash: null,
        remoteId: null,
        submittedAt: now,
        verifiedAt: null,
        errorCode: null,
        result: JSON.stringify({ action: 'CREATE', nextAction: 'NONE' }),
        retryable: false,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
  }

  private async loadSpaceKeyBinding(spaceId: string): Promise<{
    remoteId: string | null;
    sealed: string | null;
    keyVersion: number | null;
  } | null> {
    const row = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalWeKnoraResourceBindings')
      .select(['remoteId', 'sealed', 'keyVersion'])
      .where('spaceId', '=', spaceId)
      .where('slot', '=', SPACE_API_KEY_SLOT)
      .executeTakeFirst();
    return spaceKeyBindingOf(row);
  }

  private async findSpaceBindingId(input: {
    readonly instanceId: string;
    readonly weknoraUserId: string;
    readonly targetTenantId: string;
  }): Promise<string | null> {
    const query = this.database().connection().query;
    const user = await query
      .selectFrom('enterprisePortalWeKnoraUserBindings')
      .select(['id'])
      .where('instanceId', '=', input.instanceId)
      .where('weknoraUserId', '=', input.weknoraUserId)
      .executeTakeFirst();
    if (!user) return null;
    const space = await query
      .selectFrom('enterprisePortalWeKnoraSpaceBindings')
      .select(['id'])
      .where('userBindingId', '=', String(user.id))
      .where('targetTenantId', '=', input.targetTenantId)
      .executeTakeFirst();
    return space ? String(space.id) : null;
  }

  private async upsertSpaceKeyBinding(input: {
    readonly spaceId: string;
    readonly remoteId: string;
    readonly sealed: string | null;
    readonly keyVersion: number;
    readonly state: string;
  }): Promise<void> {
    const query = this.database().connection().query;
    const now = new Date();
    const existing = await query
      .selectFrom('enterprisePortalWeKnoraResourceBindings')
      .select(['id'])
      .where('spaceId', '=', input.spaceId)
      .where('slot', '=', SPACE_API_KEY_SLOT)
      .executeTakeFirst();
    const values = {
      remoteId: input.remoteId,
      sealed: input.sealed,
      keyVersion: input.keyVersion,
      state: input.state,
      verifiedAt: input.state === 'VERIFIED' ? now : null,
      updatedAt: now,
    };
    if (existing) {
      await query
        .updateTable('enterprisePortalWeKnoraResourceBindings')
        .set(values)
        .where('id', '=', existing.id)
        .execute();
      return;
    }
    await query
      .insertInto('enterprisePortalWeKnoraResourceBindings')
      .values({
        id: randomUUID(),
        spaceId: input.spaceId,
        slot: SPACE_API_KEY_SLOT,
        type: 'space-api-key',
        purposes: JSON.stringify(['retrieve']),
        managedFields: JSON.stringify(['full_access', 'capabilities']),
        lastApplied: null,
        observedHash: null,
        scope: JSON.stringify({
          name: 'portal-retrieve',
          full_access: false,
          capabilities: ['retrieve'],
        }),
        leaseOwner: null,
        leaseUntil: null,
        fence: 0,
        rev: 1,
        createdAt: now,
        ...values,
      })
      .execute();
  }

  private async reconcileRemote(
    client: WeKnoraInitClient,
    resources: MemberInitResourceView,
    instance: WeKnoraInstanceRecord,
  ): Promise<ReconcileObservations> {
    const observed = unknownReconcileObservations();
    const out = observed.steps;
    const userId = readNonEmptyString(resources.weknoraUser?.userId);
    const tenantId = positiveIntegerId(resources.weknoraSpace?.targetTenantId);
    if (!userId || !tenantId) return observed;

    const space = await verifyPersonalSpace(client, {
      weknoraUserId: userId,
      homeTenantId: resources.weknoraUser.homeTenantId,
      isNewAccount: false,
    });
    out.WK_SPACE = { state: space.state, errorCode: space.errorCode };
    if (
      space.errorCode === 'USER_CONFLICT' ||
      space.errorCode === 'USER_DISABLED'
    ) {
      out.WK_USER = { state: 'BLOCKED', errorCode: space.errorCode };
    }
    if (space.state !== 'VERIFIED') return observed;
    if (space.targetTenantId !== tenantId) {
      out.WK_SPACE = { state: 'BLOCKED', errorCode: 'TARGET_MISMATCH' };
      return observed;
    }
    out.WK_USER = { state: 'VERIFIED' };

    const instanceId = instance.id;
    const platform = this.modelClient(instance, tenantId);
    const models = platform
      ? await reconcileEmployeeModels(platform, {
          tenantId,
          known: resources.models ?? [],
          modelBaseUrl: this.env().NEW_API_MODEL_BASE_URL?.trim() ?? '',
        })
      : unavailableModels('WK_PLATFORM_KEY_UNAVAILABLE');
    for (const purpose of PURPOSES) {
      const model = models[purpose];
      out[MODEL_STEP[purpose]] = {
        state: model.verified
          ? 'VERIFIED'
          : model.errorCode === 'REMOTE_UNKNOWN'
            ? 'UNKNOWN'
            : 'BLOCKED',
        errorCode: model.errorCode,
        verified: model.verified,
        configured: model.configured,
      };
    }
    observed.matches = models.defaults.matches;
    out.DEFAULTS = {
      state: models.defaults.state,
      errorCode: models.defaults.errorCode,
    };

    const remoteId = readNonEmptyString(resources.spaceKey?.remoteId);
    if (!remoteId?.trim()) {
      // A pending Owner action is distinct from a previously verified key
      // whose ID has gone missing. Never preserve an old successful state.
      if (
        resources.spaceKey?.state === 'BLOCKED' &&
        resources.spaceKey.errorCode === 'WAIT_OWNER'
      ) {
        out.WK_KEY = { state: 'BLOCKED', errorCode: 'WAIT_OWNER' };
      }
      return observed;
    }
    const keys = await client.get(
      `/tenants/${encodeURIComponent(tenantId)}/api-keys`,
      undefined,
      tenantId,
    );
    if (keys.status === 403) {
      out.WK_KEY = { state: 'BLOCKED', errorCode: 'WAIT_OWNER' };
    } else if (keys.status >= 200 && keys.status < 300) {
      const listed = spaceKeyListedState(keys.body, remoteId);
      if (listed.state !== 'PRESENT') {
        out.WK_KEY = listed;
      } else {
        const spaceBindingId = await this.findSpaceBindingId({
          instanceId,
          weknoraUserId: userId,
          targetTenantId: tenantId,
        });
        const binding = spaceBindingId
          ? await this.loadSpaceKeyBinding(spaceBindingId)
          : null;
        out.WK_KEY = this.hasUsableSpaceKey(binding, remoteId)
          ? { state: 'VERIFIED' }
          : { state: 'UNKNOWN', errorCode: 'SECRET_UNAVAILABLE' };
      }
    }
    return observed;
  }

  private hasUsableSpaceKey(
    binding: ReturnType<typeof spaceKeyBindingOf>,
    remoteId: string | undefined,
  ): boolean {
    if (
      !remoteId ||
      !binding ||
      binding.remoteId !== remoteId ||
      !binding.sealed ||
      !this.unsealSecret
    )
      return false;
    try {
      return Boolean(this.unsealSecret(binding.sealed).trim());
    } catch {
      return false;
    }
  }

  private async persist(view: StoredRun, parentRunId?: string): Promise<void> {
    const now = new Date();
    const plan = JSON.stringify({
      locator: view.locator,
      casdoorSubjectId: view.casdoorSubjectId,
      memberId: view.memberId,
      steps: view.steps,
      effects: view.effects,
      resources: view.resources,
    });
    const query = this.database().connection().query;
    const existing = await query
      .selectFrom('enterprisePortalMemberInitRuns')
      .select(['id'])
      .where('id', '=', view.runId)
      .executeTakeFirst();
    const values = {
      kind: view.kind,
      actorId: view.actorId,
      appCode: view.appCode,
      memberId: view.memberId,
      parentRunId: parentRunId ?? null,
      planId: view.runId,
      plan,
      planHash: null,
      expiresAt: null,
      idemKey: view.idemKey,
      requestHash: view.requestHash,
      configRevision: this.config().memberInitialization?.revision ?? '0',
      operationId: null,
      status: view.status,
      errorCode: view.errorCode ?? null,
      leaseUntil: null,
      updatedAt: now,
    };
    if (existing) {
      await query
        .updateTable('enterprisePortalMemberInitRuns')
        .set(values)
        .where('id', '=', view.runId)
        .execute();
      await query
        .deleteFrom('enterprisePortalMemberInitSteps')
        .where('runId', '=', view.runId)
        .where('attempt', '!=', 0)
        .execute();
    } else {
      await query
        .insertInto('enterprisePortalMemberInitRuns')
        .values({
          id: view.runId,
          fence: 0,
          createdAt: now,
          ...values,
        })
        .execute();
    }
    for (const item of view.steps) {
      await query
        .insertInto('enterprisePortalMemberInitSteps')
        .values({
          id: randomUUID(),
          runId: view.runId,
          stepKey: item.stepKey,
          resourceKey: item.stepKey,
          attempt: item.attempt,
          state: item.state,
          beforeHash: null,
          afterHash: null,
          remoteId: null,
          submittedAt: now,
          verifiedAt: item.state === 'VERIFIED' ? now : null,
          errorCode: item.errorCode ?? null,
          result: JSON.stringify({
            action: item.action,
            nextAction: item.nextAction,
          }),
          retryable: item.retryable,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    }
  }

  public async listUserResourceFlags(): Promise<
    Record<
      string,
      {
        weknora: 'registered' | 'unregistered';
        newApi: 'issued' | 'unregistered';
      }
    >
  > {
    const query = this.database().connection().query;
    const members = await query
      .selectFrom('enterprisePortalMembers')
      .select(['id', 'locator'])
      .execute();
    const userBindings = await query
      .selectFrom('enterprisePortalWeKnoraUserBindings')
      .select(['memberId', 'state'])
      .execute();
    const keys = await query
      .selectFrom('enterprisePortalMemberModelKeys')
      .select(['memberId', 'state'])
      .where(
        'gatewayId',
        '=',
        this.env().MEMBER_INIT_GATEWAY_ID?.trim() || 'new-api',
      )
      .execute();
    const weknora = new Set(
      userBindings
        .filter((row) => String(row.state) === 'VERIFIED')
        .map((row) => String(row.memberId)),
    );
    const issued = new Set(
      keys
        .filter((row) => String(row.state) === 'VERIFIED')
        .map((row) => String(row.memberId)),
    );
    const summary: Record<
      string,
      {
        weknora: 'registered' | 'unregistered';
        newApi: 'issued' | 'unregistered';
      }
    > = {};
    for (const member of members) {
      const locator = String(member.locator);
      if (!locator) continue;
      summary[locator] = {
        weknora: weknora.has(String(member.id)) ? 'registered' : 'unregistered',
        newApi: issued.has(String(member.id)) ? 'issued' : 'unregistered',
      };
    }
    return summary;
  }

  public async weknoraResource(locator: string): Promise<{
    spaceId: string | null;
    email: string | null;
    active: boolean | null;
    models: ReturnType<typeof groupModels>;
    errorCode?: string;
  }> {
    const loaded = await this.loadWeKnoraBinding(locator);
    const empty = groupModels([]);
    if (!loaded) {
      throw portalError(
        'NOT_FOUND',
        'MEMBER_NOT_FOUND',
        'The employee has no resource record.',
      );
    }
    const email = loaded.email;
    const spaceId = loaded.spaceId;
    const instance = await this.instanceForBinding(loaded.instanceId);
    if (!instance || !loaded.weknoraUserId) {
      return {
        spaceId,
        email,
        active: null,
        models: empty,
        errorCode: 'WK_INSTANCE_UNBOUND',
      };
    }
    const session = await this.openInitClient(instance);
    if (!session.ok) {
      return {
        spaceId,
        email,
        active: null,
        models: empty,
        errorCode: session.errorCode,
      };
    }
    const account = await findDirectoryUser(
      session.client,
      loaded.weknoraUserId,
    );
    const active =
      account.state === 'ok' ? account.user.disabled !== true : null;
    if (!spaceId) {
      return {
        spaceId,
        email:
          account.state === 'ok' && account.user.email
            ? account.user.email
            : email,
        active,
        models: empty,
        errorCode: directoryError(account),
      };
    }
    const info = {
      spaceId,
      email:
        account.state === 'ok' && account.user.email
          ? account.user.email
          : email,
      active,
      models: empty,
    };
    if (account.state !== 'ok')
      return { ...info, errorCode: directoryError(account) };
    if (positiveIntegerId(account.user.homeTenantId) !== spaceId)
      return { ...info, errorCode: 'TARGET_MISMATCH' };
    const space = await verifyPersonalSpace(session.client, {
      weknoraUserId: loaded.weknoraUserId,
      homeTenantId: account.user.homeTenantId,
      isNewAccount: false,
    });
    if (space.state !== 'VERIFIED' || space.targetTenantId !== spaceId)
      return { ...info, errorCode: space.errorCode ?? 'SPACE_UNVERIFIED' };
    const platform = this.modelClient(instance, spaceId);
    if (!platform) return { ...info, errorCode: 'WK_PLATFORM_KEY_UNAVAILABLE' };
    const listed = await listTenantModels(platform, spaceId).catch(() => ({
      ok: false as const,
      errorCode: 'REMOTE_UNKNOWN',
    }));
    return listed.ok
      ? { ...info, models: groupModels(listed.models) }
      : { ...info, errorCode: listed.errorCode };
  }

  public async setWeKnoraActive(
    locator: string,
    active: boolean,
  ): Promise<{ active: boolean }> {
    const loaded = await this.loadWeKnoraBinding(locator);
    if (!loaded?.weknoraUserId) {
      throw portalError(
        'NOT_FOUND',
        'MEMBER_NOT_FOUND',
        'The employee has no WeKnora user.',
      );
    }
    const instance = await this.instanceForBinding(loaded.instanceId);
    if (!instance) {
      throw portalError(
        'FAILED_PRECONDITION',
        'WK_INSTANCE_UNBOUND',
        'The WeKnora instance is not available.',
        undefined,
        422,
      );
    }
    const session = await this.openInitClient(instance);
    if (!session.ok) {
      throw portalError(
        'FAILED_PRECONDITION',
        session.errorCode,
        'WeKnora login failed.',
        undefined,
        422,
      );
    }
    const updated = await setDirectoryUserActive(
      session.client,
      loaded.weknoraUserId,
      active,
    );
    if (!updated.ok) {
      throw portalError(
        'FAILED_PRECONDITION',
        updated.errorCode,
        'WeKnora did not change the account status.',
        undefined,
        422,
      );
    }
    return { active };
  }

  public async newApiResource(locator: string): Promise<{
    tokenName: string | null;
    maskedKey: string | null;
    group: string | null;
    models: readonly string[];
    errorCode?: string;
  }> {
    const member = await this.memberByLocator(locator);
    if (!member) {
      throw portalError(
        'NOT_FOUND',
        'MEMBER_NOT_FOUND',
        'The employee has no resource record.',
      );
    }
    const gatewayId = this.env().MEMBER_INIT_GATEWAY_ID?.trim() || 'new-api';
    const row = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalMemberModelKeys')
      .select([
        'tokenName',
        'externalTokenId',
        'group',
        'sealed',
        'state',
        'catalog',
      ])
      .where('memberId', '=', member.id)
      .where('gatewayId', '=', gatewayId)
      .executeTakeFirst();
    if (!row || String(row.state) !== 'VERIFIED') {
      throw portalError(
        'NOT_FOUND',
        'MODEL_KEY_MISSING',
        'This employee has no NEW-API token.',
      );
    }
    const tokenName = String(row.tokenName);
    let maskedKey: string | null = null;
    if (typeof row.sealed === 'string' && row.sealed && this.unsealSecret) {
      try {
        maskedKey = maskSecret(this.unsealSecret(row.sealed));
      } catch {
        maskedKey = null;
      }
    }
    const remote = await describeEmployeeToken(
      this.env(),
      tokenName,
      this.fetchImpl,
      stringOrNull(row.externalTokenId),
    ).catch(() => ({ ok: false as const, errorCode: 'REMOTE_UNKNOWN' }));
    const storedModels = parseCatalog(row.catalog);
    return {
      tokenName,
      maskedKey,
      group: remote.ok && remote.group ? remote.group : stringOrNull(row.group),
      models: remote.ok ? remote.models : storedModels,
      errorCode: remote.ok ? undefined : remote.errorCode,
    };
  }

  private async memberByLocator(
    locator: string,
  ): Promise<{ id: string; email: string | null } | undefined> {
    const row = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalMembers')
      .select(['id', 'email'])
      .where('locator', '=', locator)
      .executeTakeFirst();
    if (!row) return undefined;
    return {
      id: String(row.id),
      email: typeof row.email === 'string' ? row.email : null,
    };
  }

  private async loadWeKnoraBinding(locator: string): Promise<
    | {
        email: string | null;
        instanceId: string;
        weknoraUserId: string | null;
        spaceId: string | null;
      }
    | undefined
  > {
    const member = await this.memberByLocator(locator);
    if (!member) return undefined;
    const binding = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalWeKnoraUserBindings')
      .select(['id', 'instanceId', 'weknoraUserId', 'homeTenantId'])
      .where('memberId', '=', member.id)
      .orderBy('updatedAt', 'desc')
      .executeTakeFirst();
    if (!binding) {
      return {
        email: member.email,
        instanceId: this.env().MEMBER_INIT_WEKNORA_INSTANCE_ID?.trim() || '',
        weknoraUserId: null,
        spaceId: null,
      };
    }
    const space = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalWeKnoraSpaceBindings')
      .select(['targetTenantId'])
      .where('userBindingId', '=', String(binding.id))
      .executeTakeFirst();
    return {
      email: member.email,
      instanceId: String(binding.instanceId),
      weknoraUserId:
        typeof binding.weknoraUserId === 'string'
          ? binding.weknoraUserId
          : null,
      spaceId:
        typeof space?.targetTenantId === 'string'
          ? space.targetTenantId
          : typeof binding.homeTenantId === 'string'
            ? binding.homeTenantId
            : null,
    };
  }
}

function directoryError(
  account: Awaited<ReturnType<typeof findDirectoryUser>>,
): string | undefined {
  if (account.state === 'ok') return undefined;
  if (account.state === 'absent') return 'USER_CONFLICT';
  return account.errorCode;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function parseCatalog(value: unknown): string[] {
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function isModelRequest({ method, path }: WeKnoraOutboundRequest): boolean {
  if (path === '/models') return method === 'GET' || method === 'POST';
  if (path === '/tenants/kv/default-settings')
    return method === 'GET' || method === 'PUT';
  return (
    /^\/models\/[A-Za-z0-9_-]+$/u.test(path) &&
    (method === 'GET' || method === 'PUT')
  );
}

function spaceKeyPolicy(
  env: Readonly<Record<string, string | undefined>>,
): KeyPolicy | null {
  const ttlDays = Number(env.WEKNORA_SPACE_KEY_TTL_DAYS);
  if (!Number.isInteger(ttlDays) || ttlDays <= 0) return null;
  return { coverage: 'dedicated', knowledgeBaseIds: [], ttlDays };
}

function toDirectoryUser(user: {
  id: string;
  owner: string;
  name: string;
  email: string;
  displayName: string;
  employeeNo?: string | null;
  isForbidden: boolean;
  isDeleted: boolean;
}): DirectoryUser {
  return user;
}

function dateOrNull(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function leaseIsActive(leaseUntil: Date | null | undefined): boolean {
  return Boolean(leaseUntil && leaseUntil.getTime() > Date.now());
}

function reservationBusy(existing: StoredRun): boolean {
  if (leaseIsActive(existing.leaseUntil)) return true;
  if (existing.leaseUntil != null) return false;
  const created = existing.createdAt?.getTime() ?? 0;
  return created + RESERVE_LEASE_MS > Date.now();
}

function spaceKeyBindingOf(
  row:
    | {
        remoteId?: unknown;
        sealed?: unknown;
        keyVersion?: unknown;
      }
    | undefined,
): {
  remoteId: string | null;
  sealed: string | null;
  keyVersion: number | null;
} | null {
  if (!row) return null;
  return {
    remoteId: typeof row.remoteId === 'string' ? row.remoteId : null,
    sealed: typeof row.sealed === 'string' ? row.sealed : null,
    keyVersion: typeof row.keyVersion === 'number' ? row.keyVersion : null,
  };
}

function parsePlan(text: string): {
  locator?: string;
  casdoorSubjectId?: string;
  memberId?: string;
  steps?: ExecuteInitResult['steps'];
  effects?: ExecuteInitResult['effects'];
  resources?: MemberInitResourceView;
} {
  try {
    return JSON.parse(text) as {
      locator?: string;
      casdoorSubjectId?: string;
      memberId?: string;
      steps?: ExecuteInitResult['steps'];
      effects?: ExecuteInitResult['effects'];
      resources?: MemberInitResourceView;
    };
  } catch {
    return {};
  }
}

function emptyEffects(): ExecuteInitResult['effects'] {
  return {
    octopWrites: 0,
    issuedTokens: 0,
    userPosts: 0,
    spaceWrites: 0,
    keyWrites: 0,
    modelWrites: 0,
    defaultWrites: 0,
    probeCalls: 0,
    replayedOctopCreates: 0,
  };
}

function unknownReconcileObservations(): ReconcileObservations {
  const unknown = (): ReconciledStep => ({
    state: 'UNKNOWN',
    errorCode: 'REMOTE_UNKNOWN',
  });
  return {
    steps: {
      WK_USER: unknown(),
      WK_SPACE: unknown(),
      WK_KEY: unknown(),
      MODEL_CHAT: unknown(),
      MODEL_VISION: unknown(),
      MODEL_EMBEDDING: unknown(),
      MODEL_RERANK: unknown(),
      DEFAULTS: unknown(),
    },
    matches: { chat: false, vision: false, embedding: false, rerank: false },
  };
}

function reconcileNextAction(step: ReconciledStep): string {
  if (step.state === 'VERIFIED') return 'NONE';
  if (step.errorCode === 'WAIT_OWNER') return 'ASK_OWNER';
  return step.state === 'UNKNOWN' ? 'RECHECK' : 'FIX_CONFIG';
}

function projectReconciledResources(
  resources: MemberInitResourceView,
  observed: ReconcileObservations,
): MemberInitResourceView {
  const { steps, matches } = observed;
  const models = PURPOSES.map((purpose) => {
    const original = resources.models?.find(
      (model) => model.purpose === purpose,
    );
    const step = steps[MODEL_STEP[purpose]];
    return {
      purpose,
      name: original?.name ?? null,
      modelId: original?.modelId ?? null,
      state: step.state,
      configured: step.configured === true,
      verified: step.state === 'VERIFIED' && step.verified === true,
      errorCode: step.errorCode,
    };
  });
  return {
    ...resources,
    weknoraUser: { ...resources.weknoraUser, state: steps.WK_USER.state },
    weknoraSpace: {
      ...resources.weknoraSpace,
      state: steps.WK_SPACE.state,
      verifiedAt:
        steps.WK_SPACE.state === 'VERIFIED' ? new Date().toISOString() : null,
    },
    models,
    defaults: {
      state: steps.DEFAULTS.state,
      matches,
      configuredCount: models.filter(
        (model) => matches[model.purpose] && model.configured,
      ).length,
      verifiedCount: models.filter(
        (model) => matches[model.purpose] && model.verified,
      ).length,
    },
    spaceKey: {
      ...resources.spaceKey,
      state: steps.WK_KEY.state,
      errorCode: steps.WK_KEY.errorCode,
      nextAction: reconcileNextAction(steps.WK_KEY),
    },
  };
}

function buildResources(
  steps: ExecuteInitResult['steps'],
  facts: {
    instanceId?: string;
    userId: string | null;
    homeTenantId: string | null;
    targetTenantId: string | null;
    group: string | null;
    models?: ModelPortResult;
    names: ReturnType<typeof modelNamesOf>;
    spaceKeyRemoteId?: string | null;
  },
): MemberInitResourceView {
  const of = (key: string) => steps.find((step) => step.stepKey === key);
  const purpose = (
    key: string,
    name: string | null | undefined,
    model:
      | { modelId?: string; configured?: boolean; verified?: boolean }
      | undefined,
  ) => {
    const step = of(key);
    return {
      purpose: key.replace('MODEL_', '').toLowerCase(),
      name: name ?? null,
      modelId: model?.modelId ?? null,
      state: step?.state ?? 'BLOCKED',
      configured: Boolean(model?.configured),
      verified: Boolean(model?.verified),
      errorCode: step?.errorCode,
    };
  };
  return {
    weknoraUser: {
      userId: of('WK_USER')?.state === 'VERIFIED' ? facts.userId : null,
      homeTenantId:
        of('WK_USER')?.state === 'VERIFIED' ? facts.homeTenantId : null,
      state: of('WK_USER')?.state ?? 'BLOCKED',
    },
    weknoraSpace: {
      instanceId: facts.instanceId,
      targetTenantId:
        of('WK_SPACE')?.state === 'VERIFIED' ? facts.targetTenantId : null,
      employeeRole: of('WK_SPACE')?.state === 'VERIFIED' ? 'owner' : null,
      state: of('WK_SPACE')?.state ?? 'BLOCKED',
    },
    modelKey: {
      state: of('KEY')?.state ?? 'BLOCKED',
      group: facts.group,
      errorCode: of('KEY')?.errorCode,
    },
    models: [
      purpose('MODEL_CHAT', facts.names?.chat, facts.models?.chat),
      purpose('MODEL_VISION', facts.names?.vision, facts.models?.vision),
      purpose(
        'MODEL_EMBEDDING',
        facts.names?.embedding,
        facts.models?.embedding,
      ),
      purpose('MODEL_RERANK', facts.names?.rerank, facts.models?.rerank),
    ],
    defaults: {
      state: of('DEFAULTS')?.state ?? 'BLOCKED',
      matches: facts.models?.defaults?.matches ?? {
        chat: false,
        vision: false,
        embedding: false,
        rerank: false,
      },
      configuredCount: facts.models?.defaults?.configuredCount ?? 0,
      verifiedCount: facts.models?.defaults?.verifiedCount ?? 0,
    },
    spaceKey: {
      state: of('WK_KEY')?.state ?? 'BLOCKED',
      errorCode: of('WK_KEY')?.errorCode,
      nextAction: of('WK_KEY')?.nextAction,
      remoteId: facts.spaceKeyRemoteId ?? null,
    },
  };
}
