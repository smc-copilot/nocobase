import { createRemoteJWKSet } from 'jose';

import type { DatabaseManager } from '@nocobase/db';

import {
  OIDC_TRANSACTION_TTL_MS,
  type ResolvedEnterpriseIdentityConfig,
} from '../config.js';
import { clientError } from '../errors.js';
import {
  fetchMembershipStatus,
  hubReachable,
  resolvePerson,
  type HubResolvedPerson,
} from '../hub/resolve-client.js';
import {
  authorizationUrl,
  createPkce,
  exchangeCode,
  fetchDiscovery,
} from '../oidc/http.js';
import { randomToken, seal, sealKey, sha256Hex, unseal } from '../oidc/seal.js';
import { verifyIdToken, type VerifiedIdToken } from '../oidc/verify.js';
import {
  intOrNull,
  isUniqueViolation,
  safeReturnTo,
  str,
  strOrNull,
  toDate,
  toDateOrNull,
} from '../rows.js';
import { tables } from '../tables.js';
import { newBindingId, profileFor, type LocalAccounts } from './accounts.js';
import { PolicyProjectionService } from './policy.js';

const BINDINGS = tables.bindings;
const TRANSACTIONS = tables.transactions;

export interface BindingView {
  readonly bindingId: string;
  readonly personId: string;
  readonly localUserId: string;
  readonly appId: string;
  readonly deploymentId: string;
  readonly status: string;
  readonly personRevision: number;
  readonly membershipRevision: number;
  readonly sourceRevision: number | null;
  readonly lastSyncedAt: string | null;
}

export interface HealthView {
  readonly configured: boolean;
  readonly hubReachable: boolean | null;
  readonly bindings: number;
}

export interface ReconcileView {
  readonly checked: number;
  readonly active: number;
  readonly revoked: number;
}

export interface EnterpriseIdentityClientDeps {
  readonly database: () => DatabaseManager;
  readonly accounts: () => LocalAccounts;
  readonly config: () => ResolvedEnterpriseIdentityConfig | undefined;
  readonly publicBasePath: () => string;
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
  readonly id?: () => string;
  readonly verify?: (
    token: string,
    expected: {
      readonly issuer: string;
      readonly audience: string;
      readonly nonce: string;
      readonly jwksUri: string;
    },
  ) => Promise<VerifiedIdToken>;
}

interface StoredTransaction {
  readonly transactionId: string;
  readonly nonce: string;
  readonly codeVerifierCiphertext: string;
  readonly redirectUri: string;
  readonly returnTo: string | null;
  readonly linkLocalUserId: string | null;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
}

interface BindingRow {
  readonly bindingId: string;
  readonly personId: string;
  readonly localUserId: string;
  readonly appId: string;
  readonly deploymentId: string;
  readonly issuer: string;
  readonly subject: string;
  readonly status: string;
  readonly personRevision: number;
  readonly membershipRevision: number;
  readonly sourceRevision: number | null;
}

class BindingConflict extends Error {
  public constructor() {
    super('App user binding conflict');
    this.name = 'BindingConflict';
  }
}

export class EnterpriseIdentityClientService {
  private readonly locks = new Map<string, Promise<void>>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly id: () => string;
  private readonly verify: NonNullable<EnterpriseIdentityClientDeps['verify']>;
  private readonly policies: PolicyProjectionService;

  public constructor(private readonly deps: EnterpriseIdentityClientDeps) {
    this.fetchImpl = deps.fetch ?? globalThis.fetch.bind(globalThis);
    this.now = deps.now ?? (() => new Date());
    this.id = deps.id ?? (() => newBindingId());
    this.verify =
      deps.verify ??
      (async (token, expected) =>
        verifyIdToken(token, {
          issuer: expected.issuer,
          audience: expected.audience,
          nonce: expected.nonce,
          getKey: createRemoteJWKSet(new URL(expected.jwksUri)),
        }));
    this.policies = new PolicyProjectionService(
      deps.database,
      this.fetchImpl,
      this.now,
    );
  }

  public async startLogin(input: {
    readonly request: Request;
    readonly returnTo?: string;
    /** When true with linkMode, bind to this authenticated local user. */
    readonly link?: boolean;
    readonly localUserId?: string;
  }): Promise<{ readonly authorizationUrl: string }> {
    const config = this.requireConfig();
    // link=1 is an explicit bind of the signed-in local user. Link mode off
    // ignores it and keeps find-or-create. A link-mode sign-in without link=1
    // still starts so an existing binding can be reused; project() refuses to
    // create a user when that binding is missing.
    const linkRequested = config.linkMode && input.link === true;
    let linkLocalUserId: string | null = null;
    if (linkRequested) {
      const localUserId = input.localUserId?.trim() ?? '';
      if (!localUserId) {
        throw clientError(
          'UNAUTHENTICATED',
          'IDENTITY_LINK_REQUIRED',
          'Sign in locally before linking an enterprise identity.',
        );
      }
      linkLocalUserId = localUserId;
    }
    const discovery = await fetchDiscovery(config.issuer, this.fetchImpl);
    const state = randomToken();
    const nonce = randomToken();
    const pkce = createPkce();
    const redirectUri = callbackUrl(
      input.request,
      this.deps.publicBasePath(),
      config.callbackPath,
    );
    const now = this.now();
    const transactionId = this.id();
    await this.deps.database().transaction(async (connection) => {
      await connection.query
        .insertInto(TRANSACTIONS)
        .values({
          transactionId,
          stateHash: sha256Hex(state),
          nonce,
          codeVerifierCiphertext: seal(
            pkce.verifier,
            sealKey(config.clientSecret),
          ),
          redirectUri,
          returnTo: safeReturnTo(
            input.returnTo,
            homePath(this.deps.publicBasePath()),
          ),
          linkLocalUserId,
          createdAt: now,
          expiresAt: new Date(now.getTime() + OIDC_TRANSACTION_TTL_MS),
          consumedAt: null,
        })
        .execute();
    });
    return {
      authorizationUrl: authorizationUrl({
        authorizationEndpoint: discovery.authorizationEndpoint,
        clientId: config.clientId,
        redirectUri,
        scopes: config.scopes,
        state,
        nonce,
        codeChallenge: pkce.challenge,
      }),
    };
  }

  public async completeLogin(input: {
    readonly request: Request;
    readonly code?: string;
    readonly state?: string;
    readonly error?: string;
  }): Promise<Response> {
    const config = this.requireConfig();
    const state = input.state?.trim() ?? '';
    if (input.error || !input.code?.trim() || !state) {
      throw clientError(
        'UNAUTHENTICATED',
        input.error
          ? 'IDENTITY_CLIENT_OIDC_DENIED'
          : 'IDENTITY_CLIENT_STATE_MISMATCH',
        'The sign-in could not be completed.',
      );
    }
    const stored = await this.findByState(sha256Hex(state));
    if (!stored) {
      throw clientError(
        'UNAUTHENTICATED',
        'IDENTITY_CLIENT_STATE_MISMATCH',
        'The sign-in state does not match.',
      );
    }
    const consumed = await this.consumeIfPending(stored.transactionId);
    if (!consumed) {
      const again = await this.findById(stored.transactionId);
      throw clientError(
        'FAILED_PRECONDITION',
        again?.consumedAt
          ? 'IDENTITY_CLIENT_TRANSACTION_CONSUMED'
          : 'IDENTITY_CLIENT_TRANSACTION_EXPIRED',
        again?.consumedAt
          ? 'This sign-in has already been used.'
          : 'This sign-in has expired.',
      );
    }
    const discovery = await fetchDiscovery(config.issuer, this.fetchImpl);
    const verifier = unseal(
      stored.codeVerifierCiphertext,
      sealKey(config.clientSecret),
    );
    const exchanged = await exchangeCode(
      {
        tokenEndpoint: discovery.tokenEndpoint,
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        redirectUri: stored.redirectUri,
        code: input.code.trim(),
        codeVerifier: verifier,
      },
      this.fetchImpl,
    );
    const verified = await this.verify(exchanged.idToken, {
      issuer: config.issuer,
      audience: config.clientId,
      nonce: stored.nonce,
      jwksUri: discovery.jwksUri,
    });
    const person = await resolvePerson(
      {
        identityHubUrl: config.identityHubUrl,
        deploymentKey: config.deploymentKey,
        issuer: verified.issuer,
        subject: verified.subject,
      },
      this.fetchImpl,
    );
    this.assertDeployment(config, person);
    const binding = await this.locked(person.personId, () =>
      this.project(config, verified, person, stored.linkLocalUserId),
    );
    await this.applyPolicyQuietly(config, binding.localUserId, person.personId);
    const session = await this.deps
      .accounts()
      .signIn(binding.localUserId, input.request);
    return redirectWithSession(
      session,
      stored.returnTo ?? homePath(this.deps.publicBasePath()),
    );
  }

  public async logout(localUserId: string): Promise<void> {
    await this.deps.accounts().revokeSessions(localUserId);
  }

  public async ingestEvent(input: {
    readonly eventId: string;
    readonly eventType: string;
    readonly personId?: string | null;
    readonly payload?: Readonly<Record<string, unknown>>;
  }): Promise<{ readonly duplicate: boolean; readonly processed: boolean }> {
    return this.policies.ingestEvent({
      eventId: input.eventId,
      eventType: input.eventType,
      personId: input.personId ?? null,
      payload: input.payload ?? {},
      revokeSessions: (userId) => this.deps.accounts().revokeSessions(userId),
    });
  }

  private async applyPolicyQuietly(
    config: ResolvedEnterpriseIdentityConfig,
    localUserId: string,
    personId: string,
  ): Promise<void> {
    try {
      await this.policies.applyForUser({ config, localUserId, personId });
    } catch {
      // Membership already decided entry. Policy retry happens on reconcile.
    }
  }

  public async me(localUserId: string): Promise<BindingView> {
    const row = await this.findBindingByUser(localUserId);
    if (!row) {
      throw clientError(
        'NOT_FOUND',
        'IDENTITY_CLIENT_BINDING_NOT_FOUND',
        'This account is not bound to an enterprise person.',
      );
    }
    return toView(row, await this.readSync(row.bindingId));
  }

  public async health(): Promise<HealthView> {
    const config = this.deps.config();
    const bindings = await this.countBindings();
    if (!config) {
      return { configured: false, hubReachable: null, bindings };
    }
    return {
      configured: true,
      hubReachable: await hubReachable(config.identityHubUrl, this.fetchImpl),
      bindings,
    };
  }

  /**
   * Poll reconcile. There is no reliable realtime revoke in this version:
   * a session stays until this method runs or the next sign-in is refused.
   * A hub outage throws and does not revoke anyone.
   */
  public async reconcile(): Promise<ReconcileView> {
    const config = this.requireConfig();
    const rows = await this.listBindings();
    if (rows.length === 0) return { checked: 0, active: 0, revoked: 0 };
    const byPerson = await this.loadMembershipStatus(config, rows);
    if (!byPerson) return this.reconcileByResolve(config, rows);
    let active = 0;
    let revoked = 0;
    for (const row of rows) {
      const item = byPerson.get(row.personId);
      const allowed =
        item?.personStatus === 'active' && item.membershipStatus === 'active';
      if (allowed && item) {
        await this.touchBinding(
          row.bindingId,
          {
            personId: row.personId,
            personRevision: item.personVersion,
            membershipRevision: item.membershipRevision,
            deploymentId: row.deploymentId,
            appId: row.appId,
            displayName: '',
            email: null,
          },
          'active',
        );
        active += 1;
        await this.applyPolicyQuietly(config, row.localUserId, row.personId);
        continue;
      }
      await this.touchBinding(row.bindingId, undefined, 'revoked');
      try {
        await this.deps.accounts().revokeSessions(row.localUserId);
      } catch {
        // The local user may already be gone. The binding stays revoked.
      }
      revoked += 1;
    }
    return { checked: rows.length, active, revoked };
  }

  private async loadMembershipStatus(
    config: ResolvedEnterpriseIdentityConfig,
    rows: readonly BindingRow[],
  ): Promise<
    | ReadonlyMap<
        string,
        {
          readonly personVersion: number;
          readonly membershipRevision: number;
          readonly personStatus: string;
          readonly membershipStatus: string;
        }
      >
    | undefined
  > {
    try {
      const items = await fetchMembershipStatus(
        {
          identityHubUrl: config.identityHubUrl,
          deploymentKey: config.deploymentKey,
          personIds: rows.map((row) => row.personId),
        },
        this.fetchImpl,
      );
      return new Map(items.map((item) => [item.personId, item]));
    } catch (error) {
      if (isHubNotFound(error)) return undefined;
      throw error;
    }
  }

  private async reconcileByResolve(
    config: ResolvedEnterpriseIdentityConfig,
    rows: readonly BindingRow[],
  ): Promise<ReconcileView> {
    let active = 0;
    let revoked = 0;
    for (const row of rows) {
      try {
        const person = await resolvePerson(
          {
            identityHubUrl: config.identityHubUrl,
            deploymentKey: config.deploymentKey,
            issuer: row.issuer,
            subject: row.subject,
          },
          this.fetchImpl,
        );
        this.assertDeployment(config, person);
        await this.touchBinding(row.bindingId, person, 'active');
        active += 1;
      } catch {
        await this.touchBinding(row.bindingId, undefined, 'revoked');
        try {
          await this.deps.accounts().revokeSessions(row.localUserId);
        } catch {
          // The local user may already be gone. The binding stays revoked.
        }
        revoked += 1;
      }
    }
    return { checked: rows.length, active, revoked };
  }

  private requireConfig(): ResolvedEnterpriseIdentityConfig {
    const config = this.deps.config();
    if (!config) {
      throw clientError(
        'FAILED_PRECONDITION',
        'IDENTITY_CLIENT_NOT_CONFIGURED',
        'Enterprise identity sign-in is not configured.',
      );
    }
    return config;
  }

  private assertDeployment(
    config: ResolvedEnterpriseIdentityConfig,
    person: HubResolvedPerson,
  ): void {
    if (
      person.deploymentId !== config.deploymentId ||
      person.appId !== config.appId
    ) {
      throw clientError(
        'PERMISSION_DENIED',
        'IDENTITY_CLIENT_DEPLOYMENT_MISMATCH',
        'Identity Hub resolved a different deployment.',
      );
    }
  }

  private locked<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(work);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.locks.set(key, tail);
    void tail.finally(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    });
    return run;
  }

  private async project(
    config: ResolvedEnterpriseIdentityConfig,
    verified: VerifiedIdToken,
    person: HubResolvedPerson,
    linkLocalUserId: string | null,
  ): Promise<{ readonly localUserId: string; readonly created: boolean }> {
    const existing = await this.findBindingByPerson(person.personId);
    if (
      existing &&
      (!linkLocalUserId || existing.localUserId === linkLocalUserId)
    ) {
      await this.touchBinding(existing.bindingId, person, 'active', {
        issuer: verified.issuer,
        subject: verified.subject,
      });
      return { localUserId: existing.localUserId, created: false };
    }
    if (config.linkMode || linkLocalUserId) {
      // Never createUser here, and never match a person by email or name.
      return this.linkExistingUser(config, verified, person, linkLocalUserId);
    }

    const profile = profileFor({
      issuer: verified.issuer,
      subject: verified.subject,
      displayName: person.displayName || verified.name || verified.subject,
      email: person.email ?? verified.email ?? null,
    });
    const now = this.now();
    const bindingId = this.id();
    let localUserId = '';
    try {
      await this.deps.database().transaction(async (connection) => {
        let user: { id: string };
        try {
          user = await this.deps.accounts().createUser(connection, profile);
        } catch (error) {
          if (isUniqueViolation(error)) throw new BindingConflict();
          throw error;
        }
        localUserId = user.id;
        try {
          await connection.query
            .insertInto(BINDINGS)
            .values({
              bindingId,
              personId: person.personId,
              localUserId: user.id,
              appId: config.appId,
              deploymentId: config.deploymentId,
              issuer: verified.issuer,
              subject: verified.subject,
              status: 'active',
              personRevision: person.personRevision,
              membershipRevision: person.membershipRevision,
              sourceRevision: null,
              lastSyncedAt: now,
              createdAt: now,
              updatedAt: now,
            })
            .execute();
        } catch (error) {
          if (isUniqueViolation(error)) throw new BindingConflict();
          throw error;
        }
      });
    } catch (error) {
      if (!isBindingConflict(error)) throw error;
      const winner = await this.findBindingByPerson(person.personId);
      if (winner) return { localUserId: winner.localUserId, created: false };
      throw clientError(
        'ALREADY_EXISTS',
        'IDENTITY_CLIENT_EMAIL_CONFLICT',
        'A local user with this email already exists. Enterprise identities are not merged by email.',
      );
    }
    return { localUserId, created: true };
  }

  /**
   * Binds `person` to an existing local user in one transaction.
   * A missing session user is refused. Conflicts do not merge accounts.
   */
  private async linkExistingUser(
    config: ResolvedEnterpriseIdentityConfig,
    verified: VerifiedIdToken,
    person: HubResolvedPerson,
    linkLocalUserId: string | null,
  ): Promise<{ readonly localUserId: string; readonly created: boolean }> {
    const targetUserId = linkLocalUserId?.trim() ?? '';
    if (!targetUserId) {
      throw clientError(
        'FAILED_PRECONDITION',
        'IDENTITY_LINK_REQUIRED',
        'Enterprise identity link mode requires an authenticated local user and never creates accounts.',
      );
    }
    const now = this.now();
    const bindingId = this.id();
    let conflict: 'person' | 'user' | undefined;
    try {
      await this.deps.database().transaction(async (connection) => {
        const byPerson = await connection.query
          .selectFrom(BINDINGS)
          .selectAll()
          .where('personId', '=', person.personId)
          .executeTakeFirst();
        const byUser = await connection.query
          .selectFrom(BINDINGS)
          .selectAll()
          .where('localUserId', '=', targetUserId)
          .executeTakeFirst();
        if (byPerson && str(byPerson.localUserId) !== targetUserId) {
          conflict = 'person';
          return;
        }
        if (byUser && str(byUser.personId) !== person.personId) {
          conflict = 'user';
          return;
        }
        if (byPerson) {
          await connection.query
            .updateTable(BINDINGS)
            .set({
              status: 'active',
              updatedAt: now,
              lastSyncedAt: now,
              personRevision: person.personRevision,
              membershipRevision: person.membershipRevision,
              appId: config.appId,
              deploymentId: config.deploymentId,
              issuer: verified.issuer,
              subject: verified.subject,
            })
            .where('bindingId', '=', str(byPerson.bindingId))
            .execute();
          return;
        }
        await connection.query
          .insertInto(BINDINGS)
          .values({
            bindingId,
            personId: person.personId,
            localUserId: targetUserId,
            appId: config.appId,
            deploymentId: config.deploymentId,
            issuer: verified.issuer,
            subject: verified.subject,
            status: 'active',
            personRevision: person.personRevision,
            membershipRevision: person.membershipRevision,
            sourceRevision: null,
            lastSyncedAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .execute();
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const byPerson = await this.findBindingByPerson(person.personId);
      if (byPerson?.localUserId === targetUserId) {
        return { localUserId: targetUserId, created: false };
      }
      conflict = byPerson ? 'person' : 'user';
    }
    if (conflict === 'person') {
      throw clientError(
        'ALREADY_EXISTS',
        'IDENTITY_CLIENT_PERSON_BOUND',
        'This enterprise person is already bound to a different local user.',
      );
    }
    if (conflict === 'user') {
      throw clientError(
        'ALREADY_EXISTS',
        'IDENTITY_CLIENT_USER_BOUND',
        'This local user is already bound to a different enterprise person.',
      );
    }
    return { localUserId: targetUserId, created: false };
  }

  private async touchBinding(
    bindingId: string,
    person: HubResolvedPerson | undefined,
    status: 'active' | 'revoked',
    identity?: { readonly issuer: string; readonly subject: string },
  ): Promise<void> {
    const now = this.now();
    await this.deps
      .database()
      .connection()
      .query.updateTable(BINDINGS)
      .set({
        status,
        updatedAt: now,
        lastSyncedAt: now,
        ...(person
          ? {
              personRevision: person.personRevision,
              membershipRevision: person.membershipRevision,
              appId: person.appId,
              deploymentId: person.deploymentId,
            }
          : {}),
        ...(identity
          ? { issuer: identity.issuer, subject: identity.subject }
          : {}),
      })
      .where('bindingId', '=', bindingId)
      .execute();
  }

  private async findBindingByPerson(
    personId: string,
  ): Promise<BindingRow | undefined> {
    const row = await this.deps
      .database()
      .connection()
      .query.selectFrom(BINDINGS)
      .selectAll()
      .where('personId', '=', personId)
      .executeTakeFirst();
    return row ? toBinding(row) : undefined;
  }

  private async findBindingByUser(
    localUserId: string,
  ): Promise<BindingRow | undefined> {
    const row = await this.deps
      .database()
      .connection()
      .query.selectFrom(BINDINGS)
      .selectAll()
      .where('localUserId', '=', localUserId)
      .executeTakeFirst();
    return row ? toBinding(row) : undefined;
  }

  private async listBindings(): Promise<readonly BindingRow[]> {
    const rows = await this.deps
      .database()
      .connection()
      .query.selectFrom(BINDINGS)
      .selectAll()
      .execute();
    return rows.map((row) => toBinding(row as Record<string, unknown>));
  }

  private async countBindings(): Promise<number> {
    const rows = await this.deps
      .database()
      .connection()
      .query.selectFrom(BINDINGS)
      .select('bindingId')
      .execute();
    return rows.length;
  }

  private async readSync(
    bindingId: string,
  ): Promise<{ lastSyncedAt: Date | null }> {
    const row = await this.deps
      .database()
      .connection()
      .query.selectFrom(BINDINGS)
      .select(['lastSyncedAt'])
      .where('bindingId', '=', bindingId)
      .executeTakeFirst();
    return { lastSyncedAt: toDateOrNull(row?.lastSyncedAt) };
  }

  private async findByState(
    stateHash: string,
  ): Promise<StoredTransaction | undefined> {
    const row = await this.deps
      .database()
      .connection()
      .query.selectFrom(TRANSACTIONS)
      .selectAll()
      .where('stateHash', '=', stateHash)
      .executeTakeFirst();
    return row ? toTransaction(row) : undefined;
  }

  private async findById(
    transactionId: string,
  ): Promise<StoredTransaction | undefined> {
    const row = await this.deps
      .database()
      .connection()
      .query.selectFrom(TRANSACTIONS)
      .selectAll()
      .where('transactionId', '=', transactionId)
      .executeTakeFirst();
    return row ? toTransaction(row) : undefined;
  }

  private async consumeIfPending(transactionId: string): Promise<boolean> {
    const now = this.now();
    return this.deps.database().transaction(async (connection) => {
      const result = await connection.query
        .updateTable(TRANSACTIONS)
        .set({ consumedAt: now })
        .where('transactionId', '=', transactionId)
        .where('consumedAt', 'is', null)
        .where('expiresAt', '>', now)
        .execute();
      return (result.updatedCount ?? 0) === 1;
    });
  }
}

export function callbackUrl(
  request: Request,
  publicBasePath: string,
  callbackPath: string,
): string {
  const origin = new URL(request.url).origin;
  const base =
    publicBasePath === '/' ? '' : publicBasePath.replace(/\/+$/u, '');
  const path = callbackPath.startsWith('/') ? callbackPath : `/${callbackPath}`;
  return `${origin}${base}${path}`;
}

export function homePath(publicBasePath: string): string {
  const base = publicBasePath.replace(/\/+$/u, '');
  return base && base !== '/' ? base : '/';
}

export function redirectWithSession(
  session: Response,
  location: string,
): Response {
  const headers = new Headers();
  const cookies =
    typeof session.headers.getSetCookie === 'function'
      ? session.headers.getSetCookie()
      : [];
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  if (cookies.length === 0) {
    const single = session.headers.get('set-cookie');
    if (single) headers.append('set-cookie', single);
  }
  headers.set('location', location);
  headers.set('cache-control', 'no-store');
  return new Response(null, { status: 302, headers });
}

function toBinding(row: Record<string, unknown>): BindingRow {
  return {
    bindingId: str(row.bindingId),
    personId: str(row.personId),
    localUserId: str(row.localUserId),
    appId: str(row.appId),
    deploymentId: str(row.deploymentId),
    issuer: str(row.issuer),
    subject: str(row.subject),
    status: str(row.status),
    personRevision: intOrNull(row.personRevision) ?? 0,
    membershipRevision: intOrNull(row.membershipRevision) ?? 0,
    sourceRevision: intOrNull(row.sourceRevision),
  };
}

function toView(
  row: BindingRow,
  sync: { lastSyncedAt: Date | null },
): BindingView {
  return {
    bindingId: row.bindingId,
    personId: row.personId,
    localUserId: row.localUserId,
    appId: row.appId,
    deploymentId: row.deploymentId,
    status: row.status,
    personRevision: row.personRevision,
    membershipRevision: row.membershipRevision,
    sourceRevision: row.sourceRevision,
    lastSyncedAt: sync.lastSyncedAt ? sync.lastSyncedAt.toISOString() : null,
  };
}

function isHubNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { status?: string }).status === 'NOT_FOUND'
  );
}

function isBindingConflict(error: unknown): boolean {
  const visited = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !visited.has(current)) {
    visited.add(current);
    if (current instanceof BindingConflict) return true;
    if ((current as { name?: string }).name === 'BindingConflict') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function toTransaction(row: Record<string, unknown>): StoredTransaction {
  return {
    transactionId: str(row.transactionId),
    nonce: str(row.nonce),
    codeVerifierCiphertext: str(row.codeVerifierCiphertext),
    redirectUri: str(row.redirectUri),
    returnTo: strOrNull(row.returnTo),
    linkLocalUserId: strOrNull(row.linkLocalUserId),
    expiresAt: toDate(row.expiresAt),
    consumedAt: toDateOrNull(row.consumedAt),
  };
}
