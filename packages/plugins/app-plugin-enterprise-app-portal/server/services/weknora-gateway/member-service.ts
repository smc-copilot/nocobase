import { randomUUID } from 'node:crypto';

import type { DatabaseManager } from '@nocobase/db';

import type { EnterpriseAppPortalConfig } from '../../config.js';
import { portalError } from '../../errors.js';
import type { AccessAuditLog } from '../access-audit.js';
import type { CasdoorUserView } from '../casdoor-management-client.js';
import { resolveMemberIdentity } from '../member-initialization/identity.js';
import { MemberKeyStore } from '../new-api/member-key-store.js';
import {
  normalizeSeal,
  type SealSecret,
  type UnsealSecret,
} from '../new-api/token-client.js';
import { WeKnoraGatewayClient } from './client.js';
import {
  gatewayEmailOf,
  gatewayEmployeeNoOf,
  gatewayScopeOf,
} from './identity.js';
import {
  knowledgeBasesFailure,
  WeKnoraGatewayMcpClient,
  type KnowledgeBasesResult,
} from './mcp-client.js';
import {
  sourceKeyStamp,
  toSummary,
  WeKnoraGatewayStore,
  type GatewaySummary,
} from './store.js';

export interface GatewayActionInput {
  readonly actorId: string;
  readonly locator: string;
  readonly idemKey: string;
}

export interface GatewayActionOutcome {
  readonly result: GatewaySummary;
  readonly replayed: boolean;
}

const TOKEN_PLAIN = /^[\x21-\x7e]{1,4096}$/u;
const BUSINESS_KEY = /^wkg_[A-Za-z0-9_-]+$/u;

export class WeKnoraGatewayMemberService {
  private readonly keys: MemberKeyStore;
  private readonly store: WeKnoraGatewayStore;
  private readonly client: WeKnoraGatewayClient;
  private readonly mcp: WeKnoraGatewayMcpClient;

  public constructor(
    private readonly database: () => DatabaseManager,
    private readonly config: () => EnterpriseAppPortalConfig,
    private readonly env: () => Readonly<Record<string, string | undefined>>,
    private readonly findUser: (
      locator: string,
    ) => Promise<CasdoorUserView | undefined>,
    fetchImpl: typeof fetch,
    private readonly sealSecret: SealSecret | undefined,
    private readonly unsealBusinessKey: UnsealSecret | undefined,
    private readonly audit: AccessAuditLog,
    private readonly unsealModelKey: UnsealSecret | undefined,
  ) {
    this.keys = new MemberKeyStore(database);
    this.store = new WeKnoraGatewayStore(database);
    this.client = new WeKnoraGatewayClient(env, fetchImpl);
    this.mcp = new WeKnoraGatewayMcpClient(env, fetchImpl);
  }

  public configured(): boolean {
    return this.client.configured();
  }

  public async listSummaries(): Promise<Record<string, GatewaySummary>> {
    const scope = this.scope();
    if (!scope) return {};
    const members = await this.keysDatabaseMembers();
    const bindings = await this.store.listByScope(scope);
    const byMember = new Map(bindings.map((row) => [row.memberId, row]));
    const gatewayId = this.env().MEMBER_INIT_GATEWAY_ID?.trim() || 'new-api';
    const summary: Record<string, GatewaySummary> = {};
    for (const member of members) {
      const key = await this.keys.loadKey(member.id, gatewayId);
      const stamp =
        key?.sealed && key.id
          ? sourceKeyStamp({ id: key.id, sealed: key.sealed })
          : null;
      summary[member.locator] = toSummary(
        byMember.get(member.id) ?? null,
        stamp,
      );
    }
    return summary;
  }

  public async ensure(
    input: GatewayActionInput,
  ): Promise<GatewayActionOutcome> {
    return this.run(input, 'ensure');
  }

  public async models(
    input: GatewayActionInput,
  ): Promise<GatewayActionOutcome> {
    return this.run(input, 'models');
  }

  public async resolveOwnMcpConnection(locator: string): Promise<{
    readonly url: string;
    readonly businessKey: string;
    readonly memberId: string;
    readonly scope: string;
    readonly bindingRev: number;
    readonly bindingFence: number;
    readonly sealedBusinessKey: string;
  }> {
    const settings = this.config().memberInitialization;
    const env = this.env();
    if (settings?.enabled !== true && env.MEMBER_INIT_ENABLED !== 'true') {
      throw portalError(
        'FAILED_PRECONDITION',
        'MEMBER_INIT_DISABLED',
        'Member initialization is disabled.',
      );
    }
    const endpoint = this.mcp.endpoint();
    if (!endpoint) {
      throw portalError(
        'FAILED_PRECONDITION',
        'GATEWAY_UNCONFIGURED',
        'The WeKnora gateway MCP endpoint is not configured.',
      );
    }
    const user = await this.findUser(locator);
    if (
      !user ||
      user.isForbidden ||
      user.isDeleted ||
      `${user.owner}/${user.name}` !== locator
    ) {
      throw portalError(
        'PERMISSION_DENIED',
        'CASDOOR_USER_NOT_AUTHORIZED',
        'The Casdoor user is missing, forbidden, or deleted.',
      );
    }
    const identity = resolveMemberIdentity(user);
    if (identity.identity !== 'VERIFIED' || !identity.subjectId) {
      throw portalError(
        'FAILED_PRECONDITION',
        'IDENTITY_UNVERIFIED',
        'The directory user does not have a stable identity.',
      );
    }
    const employeeNo = gatewayEmployeeNoOf(user);
    const email = gatewayEmailOf(user.email);
    if (!employeeNo || !email) {
      throw portalError(
        'FAILED_PRECONDITION',
        'IDENTITY_UNVERIFIED',
        'The directory user is missing a usable employee number or email.',
      );
    }
    const scope = this.scope();
    if (!scope) {
      throw portalError(
        'FAILED_PRECONDITION',
        'GATEWAY_UNCONFIGURED',
        'The WeKnora gateway is not configured.',
      );
    }
    const member = await this.readMember(user.owner, locator);
    if (!member) {
      throw portalError(
        'FAILED_PRECONDITION',
        'MEMBER_MISSING',
        'This employee has no stored gateway member.',
      );
    }
    if (member.subjectId && member.subjectId !== identity.subjectId) {
      throw portalError(
        'ABORTED',
        'USER_CONFLICT',
        'The stored member identity does not match the directory user.',
      );
    }
    const binding = await this.store.load(member.id, scope);
    if (!binding) {
      throw portalError(
        'FAILED_PRECONDITION',
        'BINDING_MISSING',
        'This employee has no WeKnora gateway binding.',
      );
    }
    if (
      binding.subjectIdAtBind !== identity.subjectId ||
      binding.employeeNoAtBind !== employeeNo ||
      binding.emailAtBind !== email
    ) {
      throw portalError(
        'ABORTED',
        'BINDING_MISMATCH',
        'The stored gateway binding does not match the directory user.',
      );
    }
    if (binding.modelState !== 'MODELS_READY') {
      throw portalError(
        'FAILED_PRECONDITION',
        'MODELS_NOT_READY',
        'Space models are not confirmed for this employee.',
      );
    }
    if (!binding.sealedBusinessKey) {
      throw portalError(
        'FAILED_PRECONDITION',
        'BUSINESS_KEY_MISSING',
        'This employee has no stored business key.',
      );
    }
    if (!this.unsealBusinessKey) {
      throw portalError(
        'UNAVAILABLE',
        'SECRET_UNAVAILABLE',
        'The business key could not be opened.',
      );
    }
    let businessKey: string;
    try {
      businessKey = this.unsealBusinessKey(binding.sealedBusinessKey);
    } catch {
      throw portalError(
        'UNAVAILABLE',
        'SECRET_UNAVAILABLE',
        'The business key could not be opened.',
      );
    }
    if (!BUSINESS_KEY.test(businessKey)) {
      throw portalError(
        'FAILED_PRECONDITION',
        'SECRET_UNAVAILABLE',
        'The stored business key is not usable.',
      );
    }
    return {
      url: endpoint.toString(),
      businessKey,
      memberId: member.id,
      scope,
      bindingRev: binding.rev,
      bindingFence: binding.fence,
      sealedBusinessKey: binding.sealedBusinessKey,
    };
  }

  public async assertOwnMcpBindingUnchanged(input: {
    readonly locator: string;
    readonly memberId: string;
    readonly scope: string;
    readonly bindingRev: number;
    readonly bindingFence: number;
    readonly sealedBusinessKey: string;
  }): Promise<void> {
    const user = await this.findUser(input.locator);
    if (!user) {
      throw portalError(
        'ABORTED',
        'BINDING_CHANGED',
        'The employee gateway binding changed during the push.',
      );
    }
    const latestMember = await this.readMember(user.owner, input.locator);
    const latest = latestMember
      ? await this.store.load(latestMember.id, input.scope)
      : null;
    if (
      !latestMember ||
      latestMember.id !== input.memberId ||
      !latest ||
      latest.rev !== input.bindingRev ||
      latest.fence !== input.bindingFence ||
      latest.sealedBusinessKey !== input.sealedBusinessKey
    ) {
      throw portalError(
        'ABORTED',
        'BINDING_CHANGED',
        'The employee gateway binding changed during the push.',
      );
    }
  }

  public async listOwnKnowledgeBases(input: {
    readonly actorId: string;
    readonly locator: string;
    readonly verify: boolean;
  }): Promise<KnowledgeBasesResult> {
    const started = performance.now();
    const correlationId = randomUUID();
    const fail = (
      code: string,
      stage: 'PRECHECK' | 'LIST_BASES' = 'PRECHECK',
    ): KnowledgeBasesResult =>
      knowledgeBasesFailure({
        code,
        stage,
        verify: input.verify,
        started,
        requestId: correlationId,
      });
    try {
      const settings = this.config().memberInitialization;
      const env = this.env();
      if (settings?.enabled !== true && env.MEMBER_INIT_ENABLED !== 'true') {
        return await this.finishKnowledgeBases(
          input,
          fail('MEMBER_INIT_DISABLED'),
        );
      }
      if (!this.client.configured() || !this.mcp.endpoint()) {
        return await this.finishKnowledgeBases(
          input,
          fail('GATEWAY_UNCONFIGURED'),
        );
      }
      const user = await this.findUser(input.locator);
      if (
        !user ||
        user.isForbidden ||
        user.isDeleted ||
        `${user.owner}/${user.name}` !== input.locator
      ) {
        throw portalError(
          'PERMISSION_DENIED',
          'CASDOOR_USER_NOT_AUTHORIZED',
          'The Casdoor user is missing, forbidden, or deleted.',
        );
      }
      const identity = resolveMemberIdentity(user);
      if (identity.identity !== 'VERIFIED' || !identity.subjectId) {
        return await this.finishKnowledgeBases(
          input,
          fail('IDENTITY_UNVERIFIED'),
        );
      }
      const employeeNo = gatewayEmployeeNoOf(user);
      const email = gatewayEmailOf(user.email);
      if (!employeeNo || !email) {
        return await this.finishKnowledgeBases(
          input,
          fail('IDENTITY_UNVERIFIED'),
        );
      }
      const scope = this.scope();
      const baseUrl = this.client.baseUrl();
      if (!scope || !baseUrl) {
        return await this.finishKnowledgeBases(
          input,
          fail('GATEWAY_UNCONFIGURED'),
        );
      }
      const member = await this.readMember(user.owner, input.locator);
      if (!member) {
        return await this.finishKnowledgeBases(input, fail('MEMBER_MISSING'));
      }
      if (member.subjectId && member.subjectId !== identity.subjectId) {
        return await this.finishKnowledgeBases(input, fail('USER_CONFLICT'));
      }
      const binding = await this.store.load(member.id, scope);
      if (!binding) {
        return await this.finishKnowledgeBases(input, fail('BINDING_MISSING'));
      }
      if (
        binding.subjectIdAtBind !== identity.subjectId ||
        binding.employeeNoAtBind !== employeeNo ||
        binding.emailAtBind !== email
      ) {
        return await this.finishKnowledgeBases(input, fail('BINDING_MISMATCH'));
      }
      if (binding.modelState !== 'MODELS_READY') {
        return await this.finishKnowledgeBases(input, fail('MODELS_NOT_READY'));
      }
      if (!binding.sealedBusinessKey) {
        return await this.finishKnowledgeBases(
          input,
          fail('BUSINESS_KEY_MISSING'),
        );
      }
      if (!this.unsealBusinessKey) {
        return await this.finishKnowledgeBases(
          input,
          fail('SECRET_UNAVAILABLE'),
        );
      }
      let businessKey = '';
      try {
        businessKey = this.unsealBusinessKey(binding.sealedBusinessKey);
      } catch {
        return await this.finishKnowledgeBases(
          input,
          fail('SECRET_UNAVAILABLE'),
        );
      }
      if (!BUSINESS_KEY.test(businessKey)) {
        return await this.finishKnowledgeBases(
          input,
          fail('SECRET_UNAVAILABLE'),
        );
      }
      const remote = await this.mcp.listOwnKnowledgeBases({
        businessKey,
        verify: input.verify,
        correlationId,
      });
      businessKey = '';
      const latestMember = await this.readMember(user.owner, input.locator);
      const latest = latestMember
        ? await this.store.load(latestMember.id, scope)
        : null;
      if (
        !latestMember ||
        latestMember.id !== member.id ||
        !latest ||
        latest.subjectIdAtBind !== binding.subjectIdAtBind ||
        latest.employeeNoAtBind !== binding.employeeNoAtBind ||
        latest.emailAtBind !== binding.emailAtBind ||
        latest.modelState !== binding.modelState ||
        latest.sealedBusinessKey !== binding.sealedBusinessKey ||
        latest.rev !== binding.rev ||
        latest.fence !== binding.fence
      ) {
        return await this.finishKnowledgeBases(
          input,
          fail('BINDING_CHANGED', 'LIST_BASES'),
        );
      }
      return await this.finishKnowledgeBases(input, remote);
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'reason' in error &&
        error.reason === 'CASDOOR_USER_NOT_AUTHORIZED'
      ) {
        throw error;
      }
      return await this.finishKnowledgeBases(input, fail('REMOTE_UNKNOWN'));
    }
  }

  private async run(
    input: GatewayActionInput,
    action: 'ensure' | 'models',
  ): Promise<GatewayActionOutcome> {
    try {
      const outcome = await this.runOnce(input, action);
      await this.audit.record({
        actorUserId: input.actorId,
        appCode: null,
        action: `weknoraGateway.${action}`,
        result: 'success',
        metadata: {
          locator: input.locator,
          requestId: outcome.result.requestId,
          replayed: outcome.replayed,
        },
      });
      return outcome;
    } catch (error) {
      const reason =
        error && typeof error === 'object' && 'reason' in error
          ? String(error.reason)
          : 'REMOTE_UNKNOWN';
      await this.audit.record({
        actorUserId: input.actorId,
        appCode: null,
        action: `weknoraGateway.${action}`,
        result: 'unavailable',
        reason,
        metadata: { locator: input.locator },
      });
      throw error;
    }
  }

  private async runOnce(
    input: GatewayActionInput,
    action: 'ensure' | 'models',
  ): Promise<GatewayActionOutcome> {
    const settings = this.config().memberInitialization;
    const env = this.env();
    if (settings?.enabled !== true && env.MEMBER_INIT_ENABLED !== 'true') {
      throw portalError(
        'FAILED_PRECONDITION',
        'MEMBER_INIT_DISABLED',
        'Member initialization is disabled.',
      );
    }
    if (!this.client.configured()) {
      throw portalError(
        'FAILED_PRECONDITION',
        'GATEWAY_UNCONFIGURED',
        'The WeKnora gateway is not configured.',
      );
    }
    const user = await this.findUser(input.locator);
    if (
      !user ||
      user.isForbidden ||
      user.isDeleted ||
      `${user.owner}/${user.name}` !== input.locator
    ) {
      throw portalError(
        'PERMISSION_DENIED',
        'CASDOOR_USER_NOT_AUTHORIZED',
        'The Casdoor user is missing, forbidden, or deleted.',
      );
    }
    const identity = resolveMemberIdentity(user);
    if (identity.identity !== 'VERIFIED' || !identity.subjectId) {
      throw portalError(
        'FAILED_PRECONDITION',
        'IDENTITY_UNVERIFIED',
        'The directory user does not have a stable identity.',
      );
    }
    const employeeNo = gatewayEmployeeNoOf(user);
    const email = gatewayEmailOf(user.email);
    if (!employeeNo || !email) {
      throw portalError(
        'FAILED_PRECONDITION',
        'IDENTITY_UNVERIFIED',
        'The directory user is missing a usable employee number or email.',
      );
    }
    const scope = this.scope();
    if (!scope) {
      throw portalError(
        'FAILED_PRECONDITION',
        'GATEWAY_UNCONFIGURED',
        'The WeKnora gateway is not configured.',
      );
    }
    const member = await this.keys.locateMember(user.owner, {
      ...identity,
      employeeNo,
      email,
    });
    if (member.subjectId && member.subjectId !== identity.subjectId) {
      throw portalError(
        'ABORTED',
        'USER_CONFLICT',
        'The stored member identity does not match the directory user.',
      );
    }
    const gatewayId = env.MEMBER_INIT_GATEWAY_ID?.trim() || 'new-api';
    const token = await this.keys.loadKey(member.id, gatewayId);
    const stamp =
      token?.sealed && token.id
        ? sourceKeyStamp({ id: token.id, sealed: token.sealed })
        : null;
    const receiptId = this.store.receiptId(
      action,
      input.actorId,
      input.idemKey,
    );
    const digest = this.keys.requestDigest({
      locator: input.locator,
      subjectId: identity.subjectId,
      gatewayId: `${scope}:${action}:${employeeNo}:${email}:${stamp ?? ''}`,
    });
    const claimed = await this.store.claimReceipt({ id: receiptId, digest });
    if (claimed.replayed && claimed.result) {
      return { result: claimed.result, replayed: true };
    }
    let occupied:
      Awaited<ReturnType<WeKnoraGatewayStore['occupy']>> | undefined;
    try {
      occupied = await this.store.occupy({
        memberId: member.id,
        gatewayScope: scope,
        subjectId: identity.subjectId,
        employeeNo,
        email,
        owner: receiptId,
      });
      if (action === 'ensure') {
        const remote = await this.client.ensure({ employeeNo, email });
        if ('pending' in remote) {
          await this.store.markAttempt({
            row: occupied,
            owner: receiptId,
            action,
            result: 'CONFIRM_PENDING',
            reason: remote.code,
            requestId: remote.requestId,
          });
          const summary = toSummary(
            await this.store.load(member.id, scope),
            stamp,
          );
          await this.store.finishReceipt(receiptId, summary);
          return { result: summary, replayed: false };
        }
        if (!this.sealSecret) {
          throw portalError(
            'UNAVAILABLE',
            'SECRET_UNAVAILABLE',
            'The business key could not be sealed.',
          );
        }
        const sealed = normalizeSeal(this.sealSecret(remote.businessKey));
        const summary = toSummary(
          {
            ...occupied,
            userState: 'USER_READY',
            sealedBusinessKey: sealed.sealed,
            lastAction: 'ensure',
            lastResult: 'CONFIRMED',
            lastRequestId: remote.requestId,
            userConfirmedAt: new Date(),
          },
          stamp,
        );
        await this.store.saveEnsure({
          row: occupied,
          owner: receiptId,
          sealed: sealed.sealed,
          keyVersion: sealed.keyVersion,
          requestId: remote.requestId,
          receiptId,
          summary,
        });
        return { result: summary, replayed: false };
      }

      if (
        !token ||
        token.state !== 'VERIFIED' ||
        !token.sealed ||
        !this.unsealModelKey
      ) {
        throw portalError(
          'FAILED_PRECONDITION',
          token?.sealed ? 'SECRET_UNAVAILABLE' : 'MODEL_KEY_MISSING',
          'This employee has no usable NEW-API token.',
        );
      }
      let plaintext = '';
      try {
        plaintext = this.unsealModelKey(token.sealed);
      } catch {
        throw portalError(
          'UNAVAILABLE',
          'SECRET_UNAVAILABLE',
          'The employee NEW-API token could not be opened.',
        );
      }
      if (!TOKEN_PLAIN.test(plaintext) || plaintext.includes('*')) {
        throw portalError(
          'FAILED_PRECONDITION',
          'SECRET_UNAVAILABLE',
          'The employee NEW-API token is not usable.',
        );
      }
      const remote = await this.client.models({
        employeeNo,
        email,
        modelApiKey: plaintext,
      });
      if ('pending' in remote) {
        await this.store.markAttempt({
          row: occupied,
          owner: receiptId,
          action,
          result: 'CONFIRM_PENDING',
          reason: remote.code,
          requestId: remote.requestId,
        });
        const summary = toSummary(
          await this.store.load(member.id, scope),
          stamp,
        );
        await this.store.finishReceipt(receiptId, summary);
        return { result: summary, replayed: false };
      }
      const latest = await this.keys.loadKey(member.id, gatewayId);
      const latestStamp =
        latest?.sealed && latest.id
          ? sourceKeyStamp({ id: latest.id, sealed: latest.sealed })
          : null;
      if (!latest || !latestStamp || latestStamp !== stamp) {
        throw portalError(
          'ABORTED',
          'TOKEN_CONFLICT',
          'The employee NEW-API token changed during configuration.',
        );
      }
      const summary = toSummary(
        {
          ...occupied,
          modelState: 'MODELS_READY',
          confirmedDefaults: 4,
          libraryReady: true,
          sourceKeyStamp: latestStamp,
          lastAction: 'models',
          lastResult: 'CONFIRMED',
          lastRequestId: remote.requestId,
          modelsConfirmedAt: new Date(),
        },
        latestStamp,
      );
      await this.store.saveModels({
        row: occupied,
        owner: receiptId,
        requestId: remote.requestId,
        sourceKeyId: latest.id,
        sourceKeyStamp: latestStamp,
        receiptId,
        summary,
      });
      return { result: summary, replayed: false };
    } catch (error) {
      if (occupied) {
        const reason =
          error && typeof error === 'object' && 'reason' in error
            ? String(error.reason)
            : 'REMOTE_UNKNOWN';
        await this.store.markAttempt({
          row: occupied,
          owner: receiptId,
          action,
          result: reason,
          reason,
          requestId: null,
        });
      }
      await this.store.failReceipt(receiptId);
      throw error;
    }
  }

  private scope(): string | null {
    const base = this.client.baseUrl();
    return base ? gatewayScopeOf(base) : null;
  }

  private async readMember(
    org: string,
    locator: string,
  ): Promise<{ id: string; subjectId: string | null } | null> {
    const row = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalMembers')
      .select(['id', 'subjectId'])
      .where('issuer', '=', 'casdoor')
      .where('org', '=', org)
      .where('locator', '=', locator)
      .executeTakeFirst();
    if (!row) return null;
    return {
      id: String(row.id),
      subjectId: typeof row.subjectId === 'string' ? row.subjectId : null,
    };
  }

  private async finishKnowledgeBases(
    input: {
      readonly actorId: string;
      readonly locator: string;
      readonly verify: boolean;
    },
    result: KnowledgeBasesResult,
  ): Promise<KnowledgeBasesResult> {
    const failed = result.verification
      ? result.verification.status === 'FAILED'
      : result.complete !== true;
    await this.audit.record({
      actorUserId: input.actorId,
      appCode: null,
      action: input.verify
        ? 'weknoraGateway.verifyMcp'
        : 'weknoraGateway.knowledgeBases',
      result: failed ? 'unavailable' : 'success',
      reason: failed ? result.code : null,
      metadata: {
        locator: input.locator,
        code: result.code,
        requestId: result.requestId,
        ...(result.verification
          ? {
              status: result.verification.status,
              stage: result.verification.stage,
            }
          : {}),
      },
    });
    return result;
  }

  private async keysDatabaseMembers(): Promise<
    Array<{ id: string; locator: string }>
  > {
    const rows = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalMembers')
      .select(['id', 'locator'])
      .execute();
    return rows
      .map((row) => ({
        id: String(row.id),
        locator: String(row.locator),
      }))
      .filter((row) => row.locator);
  }
}

// The member service needs the database for listing members. Re-bind after class.
