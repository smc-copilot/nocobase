import type { DatabaseManager } from '@nocobase/db';

import type { EnterpriseAppPortalConfig } from '../../config.js';
import { portalError } from '../../errors.js';
import type { AccessAuditLog } from '../access-audit.js';
import type { CasdoorUserView } from '../casdoor-management-client.js';
import {
  resolveMemberIdentity,
  tokenNameFromEmail,
} from '../member-initialization/identity.js';
import {
  modelNamesOf,
  tokenPolicyBlock,
  tokenPolicyFromEnv,
} from '../member-initialization/policy.js';
import {
  MemberKeyStore,
  type IssueMemberKeyResult,
} from './member-key-store.js';
import {
  fetchIssuerGroups,
  issueEmployeeToken,
  type SealSecret,
  type UnsealSecret,
} from './token-client.js';

export interface IssueMemberKeyInput {
  readonly actorId: string;
  readonly locator: string;
  readonly idemKey: string;
}

export interface IssueMemberKeyOutcome {
  readonly result: IssueMemberKeyResult;
  readonly replayed: boolean;
}

export class MemberKeyIssueService {
  private readonly store: MemberKeyStore;

  public constructor(
    database: () => DatabaseManager,
    private readonly config: () => EnterpriseAppPortalConfig,
    private readonly env: () => Readonly<Record<string, string | undefined>>,
    private readonly findUser: (
      locator: string,
    ) => Promise<CasdoorUserView | undefined>,
    private readonly fetchImpl: typeof fetch,
    private readonly sealSecret: SealSecret | undefined,
    private readonly unsealSecret: UnsealSecret | undefined,
    private readonly audit: AccessAuditLog,
  ) {
    this.store = new MemberKeyStore(database);
  }

  public async issue(
    input: IssueMemberKeyInput,
  ): Promise<IssueMemberKeyOutcome> {
    try {
      const outcome = await this.issueOnce(input);
      await this.audit.record({
        actorUserId: input.actorId,
        appCode: null,
        action: 'newApi.issue',
        result: 'success',
        metadata: {
          locator: input.locator,
          gatewayId: outcome.result.gatewayId,
          action: outcome.result.action,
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
        action: 'newApi.issue',
        result:
          reason === 'CASDOOR_USER_NOT_AUTHORIZED' ||
          reason === 'PORTAL_ADMIN_FORBIDDEN'
            ? 'denied'
            : reason === 'IDEMPOTENCY_CONFLICT' ||
                reason === 'USER_CONFLICT' ||
                reason === 'TOKEN_CONFLICT'
              ? 'conflict'
              : 'unavailable',
        reason,
        metadata: { locator: input.locator },
      });
      throw error;
    }
  }

  private async issueOnce(
    input: IssueMemberKeyInput,
  ): Promise<IssueMemberKeyOutcome> {
    const settings = this.config().memberInitialization;
    const env = this.env();
    const enabled =
      settings?.enabled === true || env.MEMBER_INIT_ENABLED === 'true';
    if (!enabled) {
      throw portalError(
        'FAILED_PRECONDITION',
        'MEMBER_INIT_DISABLED',
        'Member initialization is disabled.',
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
    if (
      !identity.email ||
      !identity.employeeNo ||
      !identity.email.includes('@')
    ) {
      throw portalError(
        'FAILED_PRECONDITION',
        'IDENTITY_UNVERIFIED',
        'The directory user is missing an email or employee number.',
      );
    }
    const tokenName = tokenNameFromEmail(identity.email);
    if (!tokenName) {
      throw portalError(
        'FAILED_PRECONDITION',
        'TOKEN_NAME_INVALID',
        'The employee email cannot be used as a token name.',
      );
    }
    const gatewayId = env.MEMBER_INIT_GATEWAY_ID?.trim() || 'new-api';
    const receiptId = this.store.receiptId(input.actorId, input.idemKey);
    const digest = this.store.requestDigest({
      locator: input.locator,
      subjectId: identity.subjectId,
      gatewayId,
    });
    const claimed = await this.store.claimReceipt({ id: receiptId, digest });
    if (claimed.replayed && claimed.result) {
      return { result: claimed.result, replayed: true };
    }
    try {
      return await this.issueClaimed({
        input,
        identity,
        tokenName,
        gatewayId,
        receiptId,
        userOwner: user.owner,
      });
    } catch (error) {
      await this.store.failReceipt(receiptId);
      throw error;
    }
  }

  private async issueClaimed(args: {
    readonly input: IssueMemberKeyInput;
    readonly identity: ReturnType<typeof resolveMemberIdentity>;
    readonly tokenName: string;
    readonly gatewayId: string;
    readonly receiptId: string;
    readonly userOwner: string;
  }): Promise<IssueMemberKeyOutcome> {
    const { identity, tokenName, gatewayId, receiptId, userOwner } = args;
    const settings = this.config().memberInitialization;
    const env = this.env();

    const member = await this.store.locateMember(userOwner, identity);
    const existing = await this.store.loadKey(member.id, gatewayId);
    if (
      existing &&
      (await this.store.findOwnerConflicts({
        memberId: member.id,
        gatewayId,
        tokenName,
        externalTokenId: existing.externalTokenId,
      }))
    ) {
      throw portalError(
        'ABORTED',
        'TOKEN_CONFLICT',
        'The token name or remote id is already bound to another employee.',
      );
    }
    if (existing?.state === 'VERIFIED') {
      const reused = this.reuseLocal(existing.sealed);
      if (reused) {
        const result: IssueMemberKeyResult = {
          state: 'VERIFIED',
          action: 'REUSE',
          gatewayId,
        };
        await this.store.finishReceipt(receiptId, result);
        return { result, replayed: false };
      }
    }

    const names = modelNamesOf(env);
    const policy = settings?.tokenPolicy ?? tokenPolicyFromEnv(env, names);
    if (!policy) {
      throw portalError(
        'FAILED_PRECONDITION',
        names ? 'ISSUE_POLICY_BLOCKED' : 'MODEL_MISSING',
        'NEW-API token policy is not configured.',
      );
    }
    const issuerGroups = await fetchIssuerGroups(env, this.fetchImpl);
    const blocked = tokenPolicyBlock(
      policy,
      issuerGroups,
      names ? Object.values(names) : policy.allowedModels,
    );
    if (blocked) {
      throw portalError(
        'FAILED_PRECONDITION',
        blocked,
        'NEW-API token policy rejected this issue.',
      );
    }
    if (
      !env.NEW_API_BASE_URL?.trim() ||
      !env.NEW_API_ACCESS_TOKEN ||
      !env.NEW_API_USER_ID?.trim()
    ) {
      throw portalError(
        'FAILED_PRECONDITION',
        'CONFIG_MISSING',
        'NEW-API management credentials are not configured.',
      );
    }

    const occupied = await this.store.occupy({
      memberId: member.id,
      gatewayId,
      tokenName,
      owner: receiptId,
    });
    if (occupied.state === 'VERIFIED') {
      const reused = this.reuseLocal(occupied.sealed);
      if (reused) {
        const result: IssueMemberKeyResult = {
          state: 'VERIFIED',
          action: 'REUSE',
          gatewayId,
        };
        await this.store.finishReceipt(receiptId, result);
        return { result, replayed: false };
      }
    }

    const recoverOnly =
      occupied.state === 'SUBMITTED' ||
      occupied.state === 'UNKNOWN' ||
      occupied.state === 'SECRET_UNAVAILABLE' ||
      Boolean(occupied.externalTokenId);
    const fetchImpl: typeof fetch = async (request, init) => {
      const url = new URL(
        typeof request === 'string'
          ? request
          : request instanceof URL
            ? request.toString()
            : request.url,
      );
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST' && url.pathname === '/api/token/') {
        if (recoverOnly) {
          throw portalError(
            'UNAVAILABLE',
            'REMOTE_UNKNOWN',
            'A previous token create is still unconfirmed.',
          );
        }
        const marked = await this.store.markSubmitted(occupied, receiptId);
        if (!marked) {
          throw portalError(
            'ABORTED',
            'RESOURCE_BUSY',
            'The model key is being issued.',
          );
        }
      }
      return this.fetchImpl(request, init);
    };

    let issued;
    try {
      issued = await issueEmployeeToken(
        env,
        {
          name: tokenName,
          policy,
          existing: occupied.externalTokenId
            ? {
                externalTokenId: occupied.externalTokenId,
                sealed: occupied.sealed,
                keyVersion: occupied.keyVersion,
                tokenName: occupied.tokenName,
              }
            : null,
        },
        fetchImpl,
        this.sealSecret,
      );
    } catch (error) {
      await this.store.markUnresolved(
        occupied,
        receiptId,
        'UNKNOWN',
        occupied.externalTokenId,
      );
      throw error instanceof Error && 'reason' in error
        ? error
        : portalError(
            'UNAVAILABLE',
            'REMOTE_UNKNOWN',
            'The NEW-API token request did not complete.',
          );
    }

    if (issued.remoteId) {
      const conflict = await this.store.findOwnerConflicts({
        memberId: member.id,
        gatewayId,
        tokenName,
        externalTokenId: issued.remoteId,
      });
      if (conflict) {
        await this.store.markUnresolved(
          occupied,
          receiptId,
          'UNKNOWN',
          issued.remoteId,
        );
        throw portalError(
          'ABORTED',
          'TOKEN_CONFLICT',
          'The token name or remote id is already bound to another employee.',
        );
      }
    }

    const sealed = issued.sealed ?? null;
    const plaintext =
      sealed && this.unsealSecret
        ? safeUnseal(this.unsealSecret, sealed)
        : null;
    if (
      issued.state !== 'VERIFIED' ||
      !issued.remoteId ||
      !sealed ||
      !plaintext
    ) {
      const reason =
        issued.errorCode === 'SECRET_UNAVAILABLE' || issued.remoteId
          ? 'SECRET_UNAVAILABLE'
          : issued.errorCode === 'TOKEN_CONFLICT'
            ? 'TOKEN_CONFLICT'
            : issued.errorCode === 'CONFIG_MISSING'
              ? 'CONFIG_MISSING'
              : 'REMOTE_UNKNOWN';
      await this.store.markUnresolved(
        occupied,
        receiptId,
        reason === 'SECRET_UNAVAILABLE' ? 'SECRET_UNAVAILABLE' : 'UNKNOWN',
        issued.remoteId ?? occupied.externalTokenId,
      );
      throw portalError(
        reason === 'TOKEN_CONFLICT' || reason === 'CONFIG_MISSING'
          ? reason === 'TOKEN_CONFLICT'
            ? 'ABORTED'
            : 'FAILED_PRECONDITION'
          : 'UNAVAILABLE',
        reason,
        'The NEW-API token could not be confirmed.',
      );
    }

    const result: IssueMemberKeyResult = {
      state: 'VERIFIED',
      action:
        issued.reused || recoverOnly || Boolean(existing?.externalTokenId)
          ? 'REUSE'
          : 'CREATE',
      gatewayId,
    };
    const catalog =
      issued.reused || occupied.catalog.length > 0
        ? occupied.catalog
        : [...new Set(policy.allowedModels)];
    try {
      await this.store.commitVerified({
        row: occupied,
        owner: receiptId,
        tokenName,
        group: policy.group,
        externalTokenId: issued.remoteId,
        sealed,
        keyVersion: issued.keyVersion ?? occupied.keyVersion,
        catalog: issued.reused && occupied.catalog.length === 0 ? [] : catalog,
        receiptId,
        result,
      });
    } catch (error) {
      await this.store.markUnresolved(
        occupied,
        receiptId,
        'UNKNOWN',
        issued.remoteId,
      );
      throw error;
    }
    return { result, replayed: false };
  }

  private reuseLocal(sealed: string | null): boolean {
    if (!sealed || !this.unsealSecret) return false;
    try {
      return Boolean(this.unsealSecret(sealed).trim());
    } catch {
      return false;
    }
  }
}

function safeUnseal(unseal: UnsealSecret, sealed: string): string | null {
  try {
    const value = unseal(sealed).trim();
    return value.length > 0 ? value : null;
  } catch {
    return null;
  }
}
