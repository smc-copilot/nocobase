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

export class WeKnoraGatewayMemberService {
  private readonly keys: MemberKeyStore;
  private readonly store: WeKnoraGatewayStore;
  private readonly client: WeKnoraGatewayClient;

  public constructor(
    private readonly database: () => DatabaseManager,
    private readonly config: () => EnterpriseAppPortalConfig,
    private readonly env: () => Readonly<Record<string, string | undefined>>,
    private readonly findUser: (
      locator: string,
    ) => Promise<CasdoorUserView | undefined>,
    fetchImpl: typeof fetch,
    private readonly sealSecret: SealSecret | undefined,
    _unsealBusinessKey: UnsealSecret | undefined,
    private readonly audit: AccessAuditLog,
    private readonly unsealModelKey: UnsealSecret | undefined,
  ) {
    this.keys = new MemberKeyStore(database);
    this.store = new WeKnoraGatewayStore(database);
    this.client = new WeKnoraGatewayClient(env, fetchImpl);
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
