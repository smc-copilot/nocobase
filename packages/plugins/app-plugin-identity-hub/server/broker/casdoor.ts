import { createHash, randomBytes as nodeRandomBytes } from 'node:crypto';

import { hubError } from '../errors.js';
import type {
  BrokerAccountInput,
  BrokerAccountOutcome,
  BrokerClientInput,
  BrokerClientRegistration,
  BrokerProvisioningAdapter,
  CasdoorProvisioningConfig,
} from './types.js';

/**
 * Casdoor admin REST used by this adapter. Authentication matches
 * `GET /api/get-users`: `clientId` and `clientSecret` query parameters.
 * No Casdoor SDK.
 *
 * Invitation mail (`POST /api/send-invitation`) is BLOCKED. It needs an
 * invitation record this adapter does not create. `createOrInviteAccount`
 * creates a user or links an existing one and does not report `invited`.
 */
export const CASDOOR_PROVISIONING_ENDPOINTS = {
  addUser: '/api/add-user',
  getUser: '/api/get-user',
  updateUser: '/api/update-user',
  addApplication: '/api/add-application',
} as const;

export const CASDOOR_BLOCKED_ENDPOINTS = {
  sendInvitation: '/api/send-invitation',
} as const;

const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/u;

interface CasdoorBody {
  readonly status?: string;
  readonly msg?: string;
  readonly data?: unknown;
}

interface CasdoorUser {
  readonly owner?: string;
  readonly name?: string;
  readonly id?: string;
  readonly displayName?: string;
  readonly email?: string;
  readonly isForbidden?: boolean;
  readonly password?: string;
  readonly [key: string]: unknown;
}

export class CasdoorProvisioningAdapter implements BrokerProvisioningAdapter {
  public readonly brokerId = 'casdoor';

  public constructor(private readonly config: CasdoorProvisioningConfig) {}

  public async createOrInviteAccount(
    input: BrokerAccountInput,
  ): Promise<BrokerAccountOutcome> {
    const username = input.username?.trim() ?? '';
    if (!USERNAME.test(username)) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_BROKER_USERNAME_REQUIRED',
        'Casdoor needs a username of letters, digits, dots, underscores, or hyphens.',
      );
    }
    const organization = this.config.organization;
    const created = await this.call(CASDOOR_PROVISIONING_ENDPOINTS.addUser, {
      method: 'POST',
      json: {
        owner: organization,
        name: username,
        displayName: input.displayName?.trim() || username,
        email: input.email?.trim() || '',
        type: 'normal-user',
        isForbidden: false,
      },
    });
    if (!isOk(created)) {
      if (isAlreadyExists(created)) {
        const existing = await this.readUserByName(organization, username);
        const subject = subjectOf(existing);
        if (!subject) {
          throw blocked(
            'Casdoor says the user exists but did not return a subject id. No account was linked.',
          );
        }
        return { subject, status: 'linked' };
      }
      throw this.fail(created, 'add-user');
    }
    const subject =
      subjectOf(userFrom(created)) ??
      subjectOf(await this.readUserByName(organization, username));
    if (!subject) {
      throw blocked(
        'Casdoor add-user succeeded without a subject id. No account mapping was saved.',
      );
    }
    return { subject, status: 'created' };
  }

  public async disableAccount(input: {
    readonly subject: string;
  }): Promise<void> {
    await this.setForbidden(input.subject, true);
  }

  public async enableAccount(input: {
    readonly subject: string;
  }): Promise<void> {
    await this.setForbidden(input.subject, false);
  }

  public async resolveSubject(input: {
    readonly subject: string;
  }): Promise<{ readonly exists: boolean }> {
    const body = await this.call(CASDOOR_PROVISIONING_ENDPOINTS.getUser, {
      query: { owner: this.config.organization, userId: input.subject.trim() },
    });
    if (!isOk(body)) {
      if (isMissing(body)) return { exists: false };
      throw this.fail(body, 'get-user');
    }
    return { exists: Boolean(subjectOf(userFrom(body))) };
  }

  public async registerClient(
    input: BrokerClientInput,
  ): Promise<BrokerClientRegistration> {
    const clientId = this.random(16).toString('hex');
    const clientSecret = this.random(32).toString('base64url');
    const clientSecretRef = secretRefFor(input.deploymentId);
    if (clientSecretRef.includes(clientSecret)) {
      throw blocked(
        'The generated client secret reference was rejected. The client was not registered.',
      );
    }
    const name = applicationName(input.deploymentId);
    const created = await this.call(
      CASDOOR_PROVISIONING_ENDPOINTS.addApplication,
      {
        method: 'POST',
        json: {
          owner: this.config.applicationOwner?.trim() || 'admin',
          name,
          displayName: input.name.trim() || name,
          organization: this.config.organization,
          cert: this.config.cert?.trim() || 'cert-built-in',
          enablePassword: true,
          enableSignUp: false,
          clientId,
          clientSecret,
          redirectUris: [...input.redirectUris],
          tokenFormat: 'JWT',
          expireInHours: 168,
          grantTypes: ['authorization_code', 'refresh_token'],
          responseTypes: ['code'],
          // Casdoor Application.scopes / customScopes are object arrays, not strings.
          scopes: [],
          customScopes: [],
        },
      },
      clientSecret,
    );
    if (!isOk(created)) {
      throw this.fail(created, 'add-application', clientSecret);
    }
    return { clientId, clientSecret, clientSecretRef };
  }

  private async setForbidden(
    subject: string,
    forbidden: boolean,
  ): Promise<void> {
    const trimmed = subject.trim();
    if (!trimmed) {
      throw blocked(
        'A broker subject is required. The account was not changed.',
      );
    }
    const loaded = await this.call(CASDOOR_PROVISIONING_ENDPOINTS.getUser, {
      query: { owner: this.config.organization, userId: trimmed },
    });
    const user = isOk(loaded) ? userFrom(loaded) : undefined;
    if (!user || !subjectOf(user)) {
      throw blocked(
        isOk(loaded) || isMissing(loaded)
          ? 'Casdoor did not return that user. The account was not changed.'
          : failureText(loaded, 'get-user', this.config.clientSecret),
      );
    }
    const owner = user.owner?.trim();
    const name = user.name?.trim();
    if (!owner || !name) {
      throw blocked(
        'Casdoor user is missing owner or name. The account was not changed.',
      );
    }
    const next: Record<string, unknown> = { ...user, isForbidden: forbidden };
    delete next.password;
    next.password = '***';
    const updated = await this.call(CASDOOR_PROVISIONING_ENDPOINTS.updateUser, {
      method: 'POST',
      query: { id: `${owner}/${name}` },
      json: next,
    });
    if (!isOk(updated)) {
      throw this.fail(updated, 'update-user');
    }
  }

  private async readUserByName(
    organization: string,
    username: string,
  ): Promise<CasdoorUser | undefined> {
    const body = await this.call(CASDOOR_PROVISIONING_ENDPOINTS.getUser, {
      query: { id: `${organization}/${username}` },
    });
    if (!isOk(body)) {
      throw this.fail(body, 'get-user');
    }
    return userFrom(body);
  }

  private async call(
    path: string,
    init: {
      readonly method?: 'GET' | 'POST';
      readonly query?: Readonly<Record<string, string>>;
      readonly json?: unknown;
    } = {},
    secret = this.config.clientSecret,
  ): Promise<CasdoorBody> {
    const endpoint = this.config.endpoint.replace(/\/+$/u, '');
    let url: URL;
    try {
      url = new URL(path, `${endpoint}/`);
    } catch {
      throw blocked('The Casdoor endpoint is not an absolute URL.');
    }
    url.searchParams.set('clientId', this.config.clientId);
    url.searchParams.set('clientSecret', this.config.clientSecret);
    for (const [key, value] of Object.entries(init.query ?? {})) {
      url.searchParams.set(key, value);
    }
    const fetchImpl = this.config.fetchImpl ?? globalThis.fetch;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: init.method ?? 'GET',
        headers: {
          accept: 'application/json',
          ...(init.json === undefined
            ? {}
            : { 'content-type': 'application/json' }),
        },
        ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
      });
    } catch {
      throw blocked(`Casdoor request to ${path} failed.`);
    }
    const text = await response.text();
    let body: CasdoorBody;
    try {
      body = JSON.parse(text) as CasdoorBody;
    } catch {
      throw blocked(
        `Casdoor returned a non-JSON response for ${path} (HTTP ${response.status}).`,
      );
    }
    if (!response.ok && isOk(body)) {
      throw blocked(
        redact(`Casdoor answered HTTP ${response.status} for ${path}.`, secret),
      );
    }
    return body;
  }

  private fail(
    body: CasdoorBody,
    action: string,
    secret = this.config.clientSecret,
  ) {
    return blocked(failureText(body, action, secret));
  }

  private random(size: number): Buffer {
    return (this.config.randomBytes ?? nodeRandomBytes)(size);
  }
}

function blocked(message: string) {
  return hubError(
    'FAILED_PRECONDITION',
    'IDENTITY_HUB_BROKER_BLOCKED',
    redact(message, ''),
  );
}

function isOk(body: CasdoorBody): boolean {
  return !body.status || body.status === 'ok';
}

function isAlreadyExists(body: CasdoorBody): boolean {
  return /already exists|duplicate/iu.test(body.msg ?? '');
}

function isMissing(body: CasdoorBody): boolean {
  return /not found|does not exist|doesn't exist/iu.test(body.msg ?? '');
}

function userFrom(body: CasdoorBody): CasdoorUser | undefined {
  const data = body.data;
  if (!data || typeof data !== 'object' || Array.isArray(data))
    return undefined;
  return data as CasdoorUser;
}

function subjectOf(user: CasdoorUser | undefined): string | undefined {
  const id = user?.id;
  return typeof id === 'string' && id.trim() ? id.trim() : undefined;
}

function failureText(body: CasdoorBody, action: string, secret = ''): string {
  const msg = body.msg?.trim() || body.status || 'unknown error';
  return redact(`Casdoor ${action} failed: ${msg}`, secret);
}

function redact(message: string, secret: string): string {
  if (!secret) return message;
  return message.split(secret).join('[redacted]');
}

function applicationName(deploymentId: string): string {
  const slug = deploymentId
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '')
    .slice(0, 40);
  const digest = createHash('sha256')
    .update(deploymentId)
    .digest('hex')
    .slice(0, 8);
  return `hub-${slug || 'app'}-${digest}`.slice(0, 100);
}

function secretRefFor(deploymentId: string): string {
  const suffix = deploymentId
    .toUpperCase()
    .replace(/[^A-Z0-9]/gu, '_')
    .replace(/_+/gu, '_')
    .replace(/^_|_$/gu, '')
    .slice(0, 40);
  return `env:IDENTITY_HUB_OIDC_CLIENT_SECRET_${suffix || 'DEPLOYMENT'}`;
}
