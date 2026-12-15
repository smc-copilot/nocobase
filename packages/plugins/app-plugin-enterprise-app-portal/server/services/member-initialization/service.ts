import { randomUUID } from 'node:crypto';

import type { DatabaseManager } from '@nocobase/db';

import type { EnterpriseAppPortalConfig } from '../../config.js';
import { portalError } from '../../errors.js';
import type { AgentGrantsService } from '../agent-grants.js';
import type { AgentGrantsReadService } from '../agent-grants-read.js';
import type { CasdoorApplicationGrants } from '../casdoor-application-grants.js';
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
} from './execute.js';
import {
  createWeKnoraAccount,
  findPersonalSpace,
} from '../weknora/member-account.js';
import {
  fetchIssuerGroups,
  issueEmployeeToken,
} from '../new-api/token-client.js';

export interface MemberInitRunView {
  readonly runId: string;
  readonly kind: string;
  readonly appCode: string;
  readonly memberId: string | null;
  readonly status: string;
  readonly steps: ExecuteInitResult['steps'];
  readonly effects: ExecuteInitResult['effects'];
  readonly errorCode?: string;
}

interface StoredRun extends MemberInitRunView {
  readonly actorId: string;
  readonly idemKey: string | null;
  readonly requestHash: string;
}

export class MemberInitializationService {
  private readonly runs = new Map<string, StoredRun>();
  private readonly idem = new Map<string, string>();

  public constructor(
    private readonly database: () => DatabaseManager,
    private readonly config: () => EnterpriseAppPortalConfig,
    private readonly env: () => Readonly<Record<string, string | undefined>>,
    private readonly agentGrants: AgentGrantsService,
    private readonly read: AgentGrantsReadService,
    private readonly grants: CasdoorApplicationGrants,
    private readonly sealSecret?: (plaintext: string) => string,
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
  }): Promise<string> {
    const query = this.database().connection().query;
    const now = new Date();
    const existing = await query
      .selectFrom('enterprisePortalWeKnoraUserBindings')
      .select(['id'])
      .where('instanceId', '=', input.instanceId)
      .where('memberId', '=', input.memberId)
      .executeTakeFirst();
    if (existing) {
      await query
        .updateTable('enterprisePortalWeKnoraUserBindings')
        .set({
          locator: input.locator,
          emailAtBind: input.email,
          weknoraUserId: input.weknoraUserId,
          homeTenantId: input.homeTenantId,
          state: 'VERIFIED',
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
        homeTenantId: input.homeTenantId,
        state: 'VERIFIED',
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
  }): Promise<void> {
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
      state: 'VERIFIED',
      verifiedAt: now,
      updatedAt: now,
    };
    if (existing) {
      await query
        .updateTable('enterprisePortalWeKnoraSpaceBindings')
        .set(values)
        .where('id', '=', existing.id)
        .execute();
      return;
    }
    await query
      .insertInto('enterprisePortalWeKnoraSpaceBindings')
      .values({
        id: randomUUID(),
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
  }

  public async registrationSummary(
    appCode: string,
  ): Promise<
    Readonly<
      Record<string, { readonly weknora: string; readonly newApi: string }>
    >
  > {
    try {
      const rows = await this.database()
        .connection()
        .query.selectFrom('enterprisePortalMemberInitRuns')
        .select(['requestHash', 'plan', 'createdAt'])
        .where('appCode', '=', appCode)
        .where('kind', '=', 'apply')
        .orderBy('createdAt', 'desc')
        .execute();
      const summary: Record<string, { weknora: string; newApi: string }> = {};
      for (const row of rows) {
        const requestHash =
          typeof row.requestHash === 'string' ? row.requestHash : '';
        let casdoorUserId = '';
        try {
          casdoorUserId = String(
            (JSON.parse(requestHash) as { casdoorUserId?: string })
              .casdoorUserId ?? '',
          );
        } catch {
          casdoorUserId = '';
        }
        if (!casdoorUserId || summary[casdoorUserId]) continue;
        const planText = typeof row.plan === 'string' ? row.plan : '';
        let steps: Array<{
          stepKey?: string;
          state?: string;
          errorCode?: string;
        }> = [];
        try {
          const plan = JSON.parse(planText) as {
            steps?: Array<{
              stepKey?: string;
              state?: string;
              errorCode?: string;
            }>;
          };
          steps = plan.steps ?? [];
        } catch {
          steps = [];
        }
        const wk = steps.find((step) => step.stepKey === 'WK_USER');
        const key = steps.find((step) => step.stepKey === 'KEY');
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
    const hash = JSON.stringify({
      mode: input.mode,
      casdoorUserId: input.casdoorUserId,
      templates: input.grant?.expertTemplateIds ?? [],
    });
    const idemId = `${input.actorId}:${input.appCode}:${input.idemKey}`;
    const existingId = this.idem.get(idemId);
    if (existingId) {
      const existing = this.runs.get(existingId);
      if (existing && existing.requestHash !== hash) {
        throw portalError(
          'ABORTED',
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key was reused with a different request.',
          undefined,
          409,
        );
      }
      if (existing) return existing;
    }
    const view = await this.run({
      ...input,
      kind: 'apply',
      idemKey: input.idemKey,
      write: true,
    });
    this.idem.set(idemId, view.runId);
    return view;
  }

  public reconcile(runId: string, actorId: string): MemberInitRunView {
    const run = this.getRun(runId, actorId);
    return { ...run, kind: 'reconcile' };
  }

  public async retry(input: {
    readonly runId: string;
    readonly actorId: string;
    readonly appCode: string;
    readonly idemKey: string;
  }): Promise<MemberInitRunView> {
    const parent = this.getRun(input.runId, input.actorId);
    if (parent.steps.some((step) => step.state === 'UNKNOWN')) {
      throw portalError(
        'FAILED_PRECONDITION',
        'REMOTE_UNKNOWN',
        'Unknown writes must be reconciled before retry.',
        undefined,
        409,
      );
    }
    return parent;
  }

  public getRun(runId: string, actorId: string): MemberInitRunView {
    const run = this.runs.get(runId);
    if (!run || run.actorId !== actorId) {
      throw portalError(
        'NOT_FOUND',
        'RUN_NOT_FOUND',
        'Initialization run was not found.',
        undefined,
        404,
      );
    }
    return run;
  }

  private async run(input: {
    readonly actorId: string;
    readonly appCode: string;
    readonly casdoorUserId: string;
    readonly mode: 'resourcesOnly' | 'grantAndInitialize';
    readonly kind: string;
    readonly idemKey: string | null;
    readonly write: boolean;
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
    const configured = settings?.bindings?.[input.appCode] ?? null;
    const instanceId =
      configured?.weknoraInstanceId ||
      env.MEMBER_INIT_WEKNORA_INSTANCE_ID?.trim() ||
      '';
    const binding = instanceId
      ? {
          gatewayId:
            configured?.gatewayId ||
            env.MEMBER_INIT_GATEWAY_ID?.trim() ||
            'new-api',
          weknoraInstanceId: instanceId,
          revision: configured?.revision || 'local',
        }
      : null;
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
      ? await fetchIssuerGroups(this.env())
      : (settings?.issuerGroups ?? []);
    const tokenName = tokenNameFromEmail(identity.email);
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
              const result = await createWeKnoraAccount(this.env(), {
                employeeNo: identity.employeeNo!,
                email: identity.email!,
              });
              if (result.state === 'VERIFIED' && result.remoteId && binding) {
                const member = await this.upsertMember(user.owner, identity);
                await this.upsertWeKnoraBinding({
                  instanceId: binding.weknoraInstanceId,
                  memberId: member.id,
                  locator: identity.employeeNo!,
                  email: identity.email!,
                  weknoraUserId: result.remoteId,
                  homeTenantId: result.homeTenantId ?? null,
                });
              }
              return result;
            }
          : undefined,
      readSpace:
        input.write && identity.employeeNo
          ? async () => {
              const space = await findPersonalSpace(
                this.env(),
                identity.employeeNo!,
              );
              if (
                space.state === 'VERIFIED' &&
                space.remoteId &&
                space.employeeIsOwner &&
                binding &&
                identity.email
              ) {
                const member = await this.upsertMember(user.owner, identity);
                const userBindingId = await this.upsertWeKnoraBinding({
                  instanceId: binding.weknoraInstanceId,
                  memberId: member.id,
                  locator: identity.employeeNo!,
                  email: identity.email,
                  weknoraUserId: space.ownerUserId ?? identity.employeeNo!,
                  homeTenantId: space.remoteId,
                });
                await this.upsertWeKnoraSpace({
                  instanceId: binding.weknoraInstanceId,
                  userBindingId,
                  targetTenantId: space.remoteId,
                  employeeRole: 'owner',
                  ownerIds: space.ownerUserId ? [space.ownerUserId] : [],
                });
              }
              return space;
            }
          : undefined,
      issueModelKey:
        input.write && identity.identity === 'VERIFIED' && policy && tokenName
          ? () =>
              issueEmployeeToken(
                this.env(),
                {
                  name: tokenName,
                  policy,
                },
                fetch,
                this.sealSecret,
              )
          : undefined,
    };
    const planned = !input.write;
    const result = await executeInitialization(
      {
        mode: input.mode,
        identity,
        appAuthorized,
        bindingPresent: Boolean(binding?.weknoraInstanceId),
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
        ownerConfirmed: false,
        serviceRole: 'admin',
        modelNames: names,
        existingProvenKey: false,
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
    const view: StoredRun = {
      runId: randomUUID(),
      kind: input.kind,
      appCode: input.appCode,
      memberId: identity.subjectId,
      actorId: input.actorId,
      status: planned ? 'PLANNED' : result.status,
      steps: result.steps,
      effects: result.effects,
      idemKey: input.idemKey,
      requestHash: JSON.stringify({
        mode: input.mode,
        casdoorUserId: input.casdoorUserId,
        templates: input.grant?.expertTemplateIds ?? [],
      }),
      ...(result.status === 'BLOCKED'
        ? { errorCode: result.steps.find((item) => item.errorCode)?.errorCode }
        : {}),
    };
    this.runs.set(view.runId, view);
    await this.persist(view);
    return view;
  }

  private async persist(view: StoredRun): Promise<void> {
    const now = new Date();
    await this.database()
      .connection()
      .query.insertInto('enterprisePortalMemberInitRuns')
      .values({
        id: view.runId,
        kind: view.kind,
        actorId: view.actorId,
        appCode: view.appCode,
        memberId: view.memberId,
        parentRunId: null,
        planId: view.runId,
        plan: JSON.stringify({ steps: view.steps, effects: view.effects }),
        planHash: null,
        expiresAt: null,
        idemKey: view.idemKey,
        requestHash: view.requestHash,
        configRevision: this.config().memberInitialization?.revision ?? '0',
        operationId: null,
        status: view.status,
        errorCode: view.errorCode ?? null,
        leaseUntil: null,
        fence: 0,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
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
