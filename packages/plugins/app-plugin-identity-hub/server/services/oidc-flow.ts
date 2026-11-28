import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

import { HttpOidcClient } from '../adapters/oidc-http-client.js';
import { OidcAdapter } from '../adapters/oidc.js';
import type { SecretResolver } from '../adapters/secret-resolver.js';
import { readConfigString } from '../adapters/support.js';
import { hubError } from '../errors.js';
import type { ActorContext } from '../model.js';
import { readJson, str, strOrNull, toDate, toDateOrNull } from '../rows.js';
import type { HubRuntime } from '../runtime.js';
import { tables } from '../tables.js';
import type { IdentityAuditLog } from './audit.js';
import type { OidcPersonResolveService } from './oidc-resolve.js';
import type { ProviderRegistry, ProviderView } from './providers.js';

const TX_TTL_MS = 10 * 60 * 1000;

export interface OidcStartResult {
  readonly authorizationUrl: string;
  readonly transactionId: string;
}

export interface OidcCallbackInput {
  readonly code: string;
  readonly state: string;
}

export interface OidcCallbackResult {
  readonly providerId: string;
  readonly personId: string;
  readonly firstLogin: boolean;
  readonly issuerFingerprint: string;
  readonly subjectFingerprint: string;
}

export type OidcSessionView =
  | {
      readonly status: 'pending' | 'expired';
      readonly transactionId: string;
      readonly providerId: string;
    }
  | {
      readonly status: 'consumed';
      readonly transactionId: string;
      readonly providerId: string;
      readonly personId: string | null;
      readonly firstLogin: boolean | null;
      readonly repeatLogin: boolean | null;
      readonly issuerFingerprint: string | null;
      readonly subjectFingerprint: string | null;
    };

interface StoredTransaction {
  readonly transactionId: string;
  readonly providerId: string;
  readonly nonce: string;
  readonly codeVerifierCiphertext: string;
  readonly redirectUri: string;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
}

interface OpenedClient {
  readonly client: HttpOidcClient;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scope: string;
}

/**
 * Authorization Code + PKCE. The code verifier is stored as AES-256-GCM
 * ciphertext. The callback result never includes tokens or the client secret.
 */
export class OidcFlowService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly providers: ProviderRegistry,
    private readonly secrets: SecretResolver,
    private readonly persons: OidcPersonResolveService,
    private readonly fetchImpl: typeof fetch | undefined = globalThis.fetch,
    private readonly audit: IdentityAuditLog | undefined = undefined,
  ) {}

  public async start(
    providerId: string,
    actor?: ActorContext,
  ): Promise<OidcStartResult> {
    const provider = await this.requireOidcProvider(providerId);
    const opened = await this.openClient(provider);
    const discovery = await opened.client.fetchDiscovery();
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken();
    const challenge = sha256Base64Url(verifier);
    const now = this.runtime.now();
    const transactionId = this.runtime.id();
    await this.runtime.transaction(async (connection) => {
      await connection.query
        .insertInto(tables.oidcTransactions)
        .values({
          transactionId,
          providerId: provider.providerId,
          stateHash: sha256Hex(state),
          nonce,
          codeVerifierCiphertext: seal(verifier, transactionKey()),
          redirectUri: opened.redirectUri,
          createdBy: actor?.actorId ?? null,
          expiresAt: new Date(now.getTime() + TX_TTL_MS),
          consumedAt: null,
          createdAt: now,
        })
        .execute();
    });
    const url = new URL(discovery.authorizationEndpoint);
    url.searchParams.set('client_id', opened.clientId);
    url.searchParams.set('redirect_uri', opened.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', opened.scope);
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return { authorizationUrl: url.toString(), transactionId };
  }

  public async callback(
    providerId: string,
    input: OidcCallbackInput,
    actor?: ActorContext,
  ): Promise<OidcCallbackResult> {
    const code = input.code?.trim() ?? '';
    const state = input.state?.trim() ?? '';
    if (!code) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_OIDC_CODE_REQUIRED',
        'OIDC authentication needs an authorization code.',
      );
    }
    if (!state) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_STATE_MISMATCH',
        'The OAuth state does not match the expected state.',
      );
    }
    const provider = await this.requireOidcProvider(providerId);
    const stored = await this.findByState(
      provider.providerId,
      sha256Hex(state),
    );
    if (!stored) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_STATE_MISMATCH',
        'The OAuth state does not match the expected state.',
      );
    }
    const now = this.runtime.now();
    const consumed = await this.consumeIfPending(stored.transactionId, now);
    if (!consumed) {
      const again = await this.findById(stored.transactionId);
      if (again?.consumedAt) {
        throw hubError(
          'FAILED_PRECONDITION',
          'IDENTITY_HUB_OIDC_TRANSACTION_CONSUMED',
          'This OIDC sign-in has already been used.',
        );
      }
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_OIDC_TRANSACTION_EXPIRED',
        'This OIDC sign-in has expired.',
      );
    }

    const opened = await this.openClient(provider);
    const verifier = unseal(stored.codeVerifierCiphertext, transactionKey());
    const exchanged = await opened.client.exchangeCode({
      code,
      codeVerifier: verifier,
      redirectUri: stored.redirectUri,
    });
    const verified = await new OidcAdapter(provider, {
      oidc: opened.client,
    }).resolveIdentity({
      idToken: exchanged.idToken,
      nonce: stored.nonce,
    });
    const resolved = await this.persons.resolve(verified, actor);
    const result: OidcCallbackResult = {
      providerId: provider.providerId,
      personId: resolved.personId,
      firstLogin: resolved.firstLogin,
      issuerFingerprint: sha256Hex(verified.issuer ?? ''),
      subjectFingerprint: sha256Hex(verified.subject),
    };
    await this.recordOutcome(stored.transactionId, result, actor);
    return result;
  }

  public async session(transactionId: string): Promise<OidcSessionView> {
    const stored = await this.findById(transactionId);
    if (!stored) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_OIDC_TRANSACTION_NOT_FOUND',
        'The OIDC sign-in was not found.',
      );
    }
    const status = transactionPhase(stored, this.runtime.now());
    if (status !== 'consumed') {
      return {
        status,
        transactionId: stored.transactionId,
        providerId: stored.providerId,
      };
    }
    const outcome = await this.readOutcome(stored.transactionId);
    return {
      status,
      transactionId: stored.transactionId,
      providerId: stored.providerId,
      personId: outcome?.personId ?? null,
      firstLogin: outcome?.firstLogin ?? null,
      repeatLogin: outcome === undefined ? null : outcome.firstLogin === false,
      issuerFingerprint: outcome?.issuerFingerprint ?? null,
      subjectFingerprint: outcome?.subjectFingerprint ?? null,
    };
  }

  private async requireOidcProvider(providerId: string): Promise<ProviderView> {
    const provider = await this.providers.get(providerId);
    if (!provider.enabled) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_PROVIDER_DISABLED',
        'A disabled provider cannot sign a person in.',
      );
    }
    if (provider.providerType !== 'oidc') {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_PROVIDER_NOT_OIDC',
        'OIDC sign-in requires an OIDC provider.',
      );
    }
    return provider;
  }

  private async openClient(provider: ProviderView): Promise<OpenedClient> {
    const issuer = provider.issuer?.trim() ?? '';
    const discoveryUrl = provider.discoveryUrl?.trim() ?? '';
    const clientId = readConfigString(provider.endpoints, 'clientId');
    const redirectUri = readConfigString(provider.endpoints, 'redirectUri');
    if (!issuer) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_OIDC_ISSUER_REQUIRED',
        'The OIDC provider needs an issuer.',
      );
    }
    if (!discoveryUrl || !clientId || !redirectUri) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_OIDC_CLIENT_CONFIG',
        'The OIDC provider needs a discovery URL, client id, and redirect URI.',
      );
    }
    const secret = await this.secrets.resolve(await this.secretRef(provider));
    const scope =
      readConfigString(provider.endpoints, 'scope') ?? 'openid profile email';
    const tokenEndpointAuthMethod = readConfigString(
      provider.endpoints,
      'tokenEndpointAuthMethod',
    );
    return {
      clientId,
      redirectUri,
      scope,
      client: new HttpOidcClient({
        issuer,
        discoveryUrl,
        clientId,
        clientSecret: secret,
        redirectUri,
        ...(tokenEndpointAuthMethod ? { tokenEndpointAuthMethod } : {}),
        fetch: this.fetchImpl ?? globalThis.fetch,
      }),
    };
  }

  private async secretRef(provider: ProviderView): Promise<string> {
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.providers)
      .select('secretRef')
      .where('providerId', '=', provider.providerId)
      .executeTakeFirst();
    const stored = strOrNull(
      (row as { secretRef?: unknown } | undefined)?.secretRef,
    );
    const fromEndpoints = readConfigString(
      provider.endpoints,
      'clientSecretRef',
    );
    const ref = stored ?? fromEndpoints;
    if (!ref) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_OIDC_SECRET_UNRESOLVED',
        'The OIDC client secret could not be resolved.',
      );
    }
    return ref;
  }

  private async findByState(
    providerId: string,
    stateHash: string,
  ): Promise<StoredTransaction | undefined> {
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.oidcTransactions)
      .selectAll()
      .where('providerId', '=', providerId)
      .where('stateHash', '=', stateHash)
      .executeTakeFirst();
    return row ? toTransaction(row) : undefined;
  }

  private async findById(
    transactionId: string,
  ): Promise<StoredTransaction | undefined> {
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.oidcTransactions)
      .selectAll()
      .where('transactionId', '=', transactionId)
      .executeTakeFirst();
    return row ? toTransaction(row) : undefined;
  }

  private async recordOutcome(
    transactionId: string,
    result: OidcCallbackResult,
    actor?: ActorContext,
  ): Promise<void> {
    if (!this.audit) return;
    await this.runtime.transaction(async (connection) => {
      await this.audit?.append(
        {
          action: 'oidc.flow.completed',
          actorId: actor?.actorId,
          personId: result.personId,
          providerId: result.providerId,
          requestId: actor?.requestId,
          entityType: 'oidcTransaction',
          entityId: transactionId,
          details: {
            transactionId,
            personId: result.personId,
            firstLogin: result.firstLogin,
            issuerFingerprint: result.issuerFingerprint,
            subjectFingerprint: result.subjectFingerprint,
          },
        },
        connection,
      );
    });
  }

  private async readOutcome(transactionId: string): Promise<
    | {
        readonly personId: string;
        readonly firstLogin: boolean;
        readonly issuerFingerprint: string;
        readonly subjectFingerprint: string;
      }
    | undefined
  > {
    const rows = await this.runtime.database
      .connection()
      .query.selectFrom(tables.audit)
      .select(['details'])
      .where('action', '=', 'oidc.flow.completed')
      .orderBy('createdAt', 'desc')
      .execute();
    for (const row of rows) {
      const details = readJson<Record<string, unknown>>(row.details, {});
      if (details.transactionId !== transactionId) continue;
      if (
        typeof details.personId !== 'string' ||
        typeof details.firstLogin !== 'boolean' ||
        typeof details.issuerFingerprint !== 'string' ||
        typeof details.subjectFingerprint !== 'string'
      ) {
        return undefined;
      }
      return {
        personId: details.personId,
        firstLogin: details.firstLogin,
        issuerFingerprint: details.issuerFingerprint,
        subjectFingerprint: details.subjectFingerprint,
      };
    }
    return undefined;
  }

  private async consumeIfPending(
    transactionId: string,
    now: Date,
  ): Promise<boolean> {
    return this.runtime.transaction(async (connection) => {
      const result = await connection.query
        .updateTable(tables.oidcTransactions)
        .set({ consumedAt: now })
        .where('transactionId', '=', transactionId)
        .where('consumedAt', 'is', null)
        .where('expiresAt', '>', now)
        .execute();
      return (result.updatedCount ?? 0) === 1;
    });
  }
}

function transactionPhase(
  row: StoredTransaction,
  now: Date,
): 'pending' | 'consumed' | 'expired' {
  if (row.consumedAt) return 'consumed';
  if (row.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'pending';
}

function toTransaction(row: Record<string, unknown>): StoredTransaction {
  return {
    transactionId: str(row.transactionId),
    providerId: str(row.providerId),
    nonce: str(row.nonce),
    codeVerifierCiphertext: str(row.codeVerifierCiphertext),
    redirectUri: str(row.redirectUri),
    expiresAt: toDate(row.expiresAt),
    consumedAt: toDateOrNull(row.consumedAt),
  };
}

function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function sha256Base64Url(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

/** 32-byte AES key. `IDENTITY_HUB_OIDC_TX_KEY` is 64 hex chars. Tests may set `IDENTITY_HUB_OIDC_TX_SEED`. */
export function transactionKey(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Buffer {
  const hex = env.IDENTITY_HUB_OIDC_TX_KEY?.trim();
  if (hex) {
    if (!/^[0-9a-fA-F]{64}$/u.test(hex)) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_OIDC_TX_KEY_REQUIRED',
        'IDENTITY_HUB_OIDC_TX_KEY must be 64 hex characters.',
      );
    }
    return Buffer.from(hex, 'hex');
  }
  const seed = env.IDENTITY_HUB_OIDC_TX_SEED?.trim();
  if (!seed) {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_OIDC_TX_KEY_REQUIRED',
      'Set IDENTITY_HUB_OIDC_TX_KEY or IDENTITY_HUB_OIDC_TX_SEED.',
    );
  }
  return createHash('sha256').update(seed).digest();
}

function seal(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    'v1',
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

function unseal(packed: string, key: Buffer): string {
  const parts = packed.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_OIDC_TRANSACTION_INVALID',
      'The stored OIDC transaction could not be read.',
    );
  }
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parts[1] ?? '', 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(parts[2] ?? '', 'base64url'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(parts[3] ?? '', 'base64url')),
      decipher.final(),
    ]);
    return plaintext.toString('utf8');
  } catch {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_OIDC_TRANSACTION_INVALID',
      'The stored OIDC transaction could not be read.',
    );
  }
}
