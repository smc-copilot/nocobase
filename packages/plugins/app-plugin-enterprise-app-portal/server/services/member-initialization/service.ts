import { randomUUID } from 'node:crypto';

import { isUniqueConstraintViolation, type DatabaseManager } from '@nocobase/db';

import type { EnterpriseAppPortalConfig } from '../../config.js';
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
  managementRoleInSpace,
  readManagementIdentity,
  resolveManagementServiceRole,
  verifyPersonalSpace,
} from '../weknora/member-account.js';
import { WeKnoraInitClient } from '../weknora/init-client.js';
import {
  asRecord,
  parseModelList,
  readNonEmptyString,
} from '../weknora/native-contracts.js';
import { tryResolveSystemAdmin } from '../weknora/credentials.js';
import {
  assertWeKnoraApiBaseUrl,
  parseWeKnoraManagementUrl,
} from '../weknora/url-guard.js';
import { weknoraGuardOptionsFrom } from '../weknora/runtime-config.js';
import type { WeKnoraInstanceRecord } from '../weknora/instance-store.js';
import type { WeKnoraInstanceService } from '../weknora/instance-service.js';
import type { WeKnoraOutboundRequest } from '../weknora/http-client.js';
import { configureEmployeeModels } from './models.js';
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
  authenticateModelCatalog,
  fetchIssuerGroups,
  issueEmployeeToken,
  normalizeSeal,
  type SealSecret,
  type UnsealSecret,
} from '../new-api/token-client.js';
import { redactUnknown } from '../weknora/redact.js';
import { positiveIntegerId } from '../weknora/tenant-id.js';

export interface MemberInitResourceView {
  readonly weknoraUser: {
    readonly userId: string | null;
    readonly homeTenantId: string | null;
    readonly state: string;
  };
  readonly weknoraSpace: {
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
        .where('kind', '=', 'apply')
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
              : space?.errorCode,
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
      ? await this.weknora.getInstanceById(binding.weknoraInstanceId)
      : undefined;
    const steps = [...parent.steps];
    if (instance && parent.resources) {
      const session = await this.openInitClient(instance);
      if (session.ok) {
        const reconciled = await this.reconcileRemote(
          session.client,
          parent.resources,
          instance.id,
        );
        for (let index = 0; index < steps.length; index += 1) {
          const current = steps[index];
          const next = reconciled[current.stepKey];
          if (!next) continue;
          steps[index] = {
            ...current,
            state: next.state,
            errorCode: next.errorCode,
          };
        }
      }
    }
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
      ? await this.weknora.getInstanceById(binding.weknoraInstanceId)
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
    const issuerGroups = input.write
      ? await fetchIssuerGroups(this.env(), this.fetchImpl)
      : (settings?.issuerGroups ?? []);
    const tokenName = tokenNameFromEmail(identity.email);
    const member = await this.upsertMember(user.owner, identity);
    const existingKey = await this.loadModelKey(member.id, binding?.gatewayId);
    let account: RemoteResult | undefined;
    let spaceHome: string | null = null;
    let session:
      | Awaited<ReturnType<MemberInitializationService['openInitClient']>>
      | undefined;
    let ownerConfirmed = false;
    let serviceRole: 'admin' | 'owner' | 'none' = 'none';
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
        provenKey = Boolean(employeeKeyPlain);
      } catch {
        provenKey = false;
      }
    }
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
              spaceHome = space.homeTenantId ?? space.targetTenantId ?? null;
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
                serviceRole = resolveManagementServiceRole(
                  role,
                  session.identity.canAccessAllTenants,
                );
              }
              return {
                ...space,
                managementIsOwner: ownerConfirmed,
                managementRole: serviceRole,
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
                if (issued.state === 'VERIFIED' && sealed && this.unsealSecret) {
                  try {
                    employeeKeyPlain = this.unsealSecret(sealed);
                  } catch {
                    employeeKeyPlain = undefined;
                  }
                }
                if (issued.state === 'VERIFIED' && employeeKeyPlain) {
                  const catalog = await authenticateModelCatalog(
                    this.env(),
                    employeeKeyPlain,
                    this.fetchImpl,
                  );
                  if (!catalog.ok) {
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
                      errorCode: catalog.errorCode,
                      remoteId: issued.remoteId,
                      reused: issued.reused,
                    };
                  }
                  await this.upsertModelKey({
                    memberId: member.id,
                    gatewayId: binding.gatewayId,
                    tokenName,
                    group: policy.group,
                    externalTokenId: issued.remoteId,
                    sealed,
                    keyVersion,
                    state: 'VERIFIED',
                    catalog: [...catalog.ids],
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
              !session ||
              !session.ok ||
              !spaceHome ||
              !names ||
              !employeeKeyPlain
            ) {
              lastModels = unavailableModels();
              return lastModels;
            }
            const modelBase =
              this.env().NEW_API_MODEL_BASE_URL?.trim().replace(/\/$/u, '') ??
              '';
            lastModels = await configureEmployeeModels(session.client, {
              tenantId: spaceHome,
              employeeKey: employeeKeyPlain,
              modelBaseUrl: modelBase,
              names,
              probeEnabled: settings?.allowModelProbe === true,
              env: this.env(),
              fetchImpl: this.fetchImpl,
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
        probeEnabled: settings?.allowModelProbe === true,
        hasProbeEvidence: false,
        tokenPolicy: policy,
        issuerGroups:
          issuerGroups.length > 0
            ? issuerGroups
            : (settings?.issuerGroups ?? []),
        keyPolicy:
          (settings?.keyPolicy as KeyPolicy | null) ??
          spaceKeyPolicy(this.env()),
        ownerConfirmed,
        serviceRole,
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
    if (!instance) return null;
    if (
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
    return {
      gatewayId: configured?.gatewayId || envGateway || 'new-api',
      weknoraInstanceId: instance.id,
      revision: String(instance.revision),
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
    const ref = instance.systemAdminCredentialRef;
    if (!ref) return { ok: false, errorCode: 'CONFIG_MISSING' };
    const resolved = tryResolveSystemAdmin(runtime, this.env(), ref);
    if (!resolved.ok) return { ok: false, errorCode: 'CONFIG_MISSING' };
    try {
      await assertWeKnoraApiBaseUrl(
        instance.apiBaseUrl,
        runtime.apiHostAllowlist,
        {
          ...weknoraGuardOptionsFrom(this.config()),
          lookup: this.lookup,
        },
      );
    } catch {
      return { ok: false, errorCode: 'WK_INSTANCE_UNBOUND' };
    }
    const client = new WeKnoraInitClient(
      instance.apiBaseUrl,
      resolved.principal,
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
            if (!current || current.revision !== instance.revision) {
              throw portalError(
                'FAILED_PRECONDITION',
                'WEKNORA_CHECK_CONTEXT_SUPERSEDED',
                'The instance configuration changed during initialization.',
              );
            }
            const expected = parseWeKnoraManagementUrl(current.apiBaseUrl);
            if (request.url.host !== expected.host) {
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
    const loggedIn = await client.loginSystemAdmin();
    if (!loggedIn) return { ok: false, errorCode: 'WK_LOGIN_FAILED' };
    const identity = await readManagementIdentity(client);
    if ('errorCode' in identity) {
      return { ok: false, errorCode: identity.errorCode };
    }
    return { ok: true, client, identity };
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
  } | null> {
    if (!gatewayId) return null;
    const row = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalMemberModelKeys')
      .select(['externalTokenId', 'sealed', 'keyVersion', 'tokenName', 'state'])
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
        ? (error).reason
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
    instanceId: string,
  ): Promise<Record<string, { state: string; errorCode?: string }>> {
    const out: Record<string, { state: string; errorCode?: string }> = {};
    if (resources.weknoraUser.userId) {
      const space = await verifyPersonalSpace(client, {
        weknoraUserId: resources.weknoraUser.userId,
        homeTenantId: resources.weknoraUser.homeTenantId,
        isNewAccount: false,
      });
      if (
        space.errorCode === 'USER_CONFLICT' ||
        space.errorCode === 'USER_DISABLED'
      ) {
        out.WK_USER = { state: 'BLOCKED', errorCode: space.errorCode };
      }
      out.WK_SPACE = {
        state: space.state,
        errorCode: space.errorCode,
      };
    }
    const tenantId = resources.weknoraSpace.targetTenantId;
    if (tenantId) {
      const models = await client.get('/models', undefined, tenantId);
      const parsed = parseModelList({
        status: models.status,
        headers: models.headers,
        body: models.body,
      });
      if (!parsed.ok) {
        for (const purpose of resources.models) {
          out[`MODEL_${purpose.purpose.toUpperCase()}`] = {
            state: 'UNKNOWN',
            errorCode: 'REMOTE_UNKNOWN',
          };
        }
        out.DEFAULTS = { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
      } else {
        const ids = new Set(
          parsed.value.items
            .map((item) => readNonEmptyString(asRecord(item)?.id))
            .filter((id): id is string => Boolean(id)),
        );
        for (const purpose of resources.models) {
          if (!purpose.modelId) continue;
          const key = `MODEL_${purpose.purpose.toUpperCase()}`;
          out[key] = ids.has(purpose.modelId)
            ? { state: purpose.state }
            : { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
        }
        const defaults = await client.get(
          '/tenants/kv/default-settings',
          undefined,
          tenantId,
        );
        if (defaults.status < 200 || defaults.status >= 300) {
          out.DEFAULTS = { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
        }
      }
      if (resources.spaceKey.remoteId) {
        const keys = await client.get(
          `/tenants/${encodeURIComponent(tenantId)}/api-keys`,
          undefined,
          tenantId,
        );
        if (keys.status === 403) {
          out.WK_KEY = { state: 'BLOCKED', errorCode: 'WAIT_OWNER' };
        } else if (keys.status < 200 || keys.status >= 300) {
          out.WK_KEY = { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
        } else {
          const listed = spaceKeyListedState(
            keys.body,
            resources.spaceKey.remoteId,
          );
          if (listed.state !== 'PRESENT') {
            out.WK_KEY = listed;
          } else {
            const spaceBindingId =
              resources.weknoraUser.userId == null
                ? null
                : await this.findSpaceBindingId({
                    instanceId,
                    weknoraUserId: resources.weknoraUser.userId,
                    targetTenantId: tenantId,
                  });
            const binding = spaceBindingId
              ? await this.loadSpaceKeyBinding(spaceBindingId)
              : null;
            const sealed =
              binding?.remoteId === resources.spaceKey.remoteId &&
              Boolean(binding.sealed);
            out.WK_KEY = sealed
              ? { state: 'VERIFIED' }
              : {
                  state: 'UNKNOWN',
                  errorCode: 'SECRET_UNAVAILABLE',
                };
          }
        }
      }
    }
    return out;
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

function spaceKeyBindingOf(row: {
  remoteId?: unknown;
  sealed?: unknown;
  keyVersion?: unknown;
} | undefined): {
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

function unavailableModels(): ModelPortResult {
  const blocked = {
    verified: false,
    configured: false,
    reused: false,
    errorCode: 'MODEL_EXECUTOR_UNAVAILABLE',
  };
  return {
    catalog: { state: 'BLOCKED', errorCode: 'MODEL_EXECUTOR_UNAVAILABLE' },
    chat: blocked,
    vision: blocked,
    embedding: blocked,
    rerank: blocked,
    defaults: {
      state: 'BLOCKED',
      errorCode: 'MODEL_EXECUTOR_UNAVAILABLE',
      matches: { chat: false, vision: false, embedding: false, rerank: false },
      configuredCount: 0,
      verifiedCount: 0,
      defaultWrites: 0,
    },
    createdModels: 0,
    modelWrites: 0,
    probeCalls: 0,
    sharedChatVision: false,
    chatVerified: false,
    visionVerified: false,
    embeddingVerified: false,
    rerankVerified: false,
  };
}

function buildResources(
  steps: ExecuteInitResult['steps'],
  facts: {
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
