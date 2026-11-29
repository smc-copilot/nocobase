import {
  defineAppConfig,
  envBoolean,
  envString,
  type AppConfigFactory,
} from '@nocobase/app-server/config';

/**
 * Configuration under `enterpriseIdentityClient`.
 *
 * An application registers it with `defineEnterpriseIdentityClientConfig()`.
 * `clientSecret` may be set directly or through `clientSecretRef`, the name of
 * an environment variable that holds the secret. The deployment key is the
 * plaintext value sent as `x-identity-hub-deployment-key`.
 *
 * `linkMode` (default false) binds a Hub person to an already authenticated
 * local user and never creates accounts. Meeting leaves it off; Portal turns
 * it on so Casdoor users keep their existing local identity.
 */
export interface EnterpriseIdentityClientConfig {
  readonly issuer?: string;
  readonly clientId?: string;
  readonly clientSecret?: string;
  readonly clientSecretRef?: string;
  readonly identityHubUrl?: string;
  readonly deploymentId?: string;
  readonly deploymentKey?: string;
  /** Environment variable name, or `env:NAME`, that holds the deployment key. */
  readonly deploymentKeyRef?: string;
  readonly appId?: string;
  /** Defaults to `/api/identityClient/callback`. */
  readonly callbackPath?: string;
  /** Defaults to `openid profile email`. */
  readonly scopes?: string;
  /**
   * When true, sign-in only links a Hub person to an existing local session
   * user and never calls createUser. Defaults to false.
   */
  readonly linkMode?: boolean;
}

export interface ResolvedEnterpriseIdentityConfig {
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly identityHubUrl: string;
  readonly deploymentId: string;
  readonly deploymentKey: string;
  readonly appId: string;
  readonly callbackPath: string;
  readonly scopes: string;
  readonly linkMode: boolean;
}

export const DEFAULT_CALLBACK_PATH = '/api/identityClient/callback';
export const DEFAULT_SCOPES = 'openid profile email';

const TX_TTL_MS = 10 * 60 * 1000;
export const OIDC_TRANSACTION_TTL_MS: number = TX_TTL_MS;

export function defineEnterpriseIdentityClientConfig(
  defaults: EnterpriseIdentityClientConfig = {},
): AppConfigFactory<EnterpriseIdentityClientConfig> {
  return defineAppConfig<EnterpriseIdentityClientConfig>({
    defaults: {
      callbackPath: DEFAULT_CALLBACK_PATH,
      scopes: DEFAULT_SCOPES,
      linkMode: false,
      ...defaults,
    },
    validate: (value, context) => {
      for (const key of ['issuer', 'identityHubUrl'] as const) {
        const item = value[key];
        if (item !== undefined && !isHttpUrl(item)) {
          context.error(key, 'Must be an http or https URL.');
        }
      }
      for (const key of [
        'clientId',
        'deploymentId',
        'deploymentKey',
        'appId',
        'clientSecret',
        'clientSecretRef',
        'deploymentKeyRef',
        'scopes',
      ] as const) {
        const item = value[key];
        if (item !== undefined && !nonEmpty(item)) {
          context.error(key, 'Must be a non-empty string.');
        }
      }
      if (
        value.callbackPath !== undefined &&
        !value.callbackPath.startsWith('/')
      ) {
        context.error('callbackPath', 'Must be an absolute path.');
      }
      if (value.linkMode !== undefined && typeof value.linkMode !== 'boolean') {
        context.error('linkMode', 'Must be a boolean.');
      }
    },
    env: {
      ENTERPRISE_IDENTITY_ISSUER: envString('issuer', {
        description: 'OIDC issuer URL of the enterprise identity provider.',
      }),
      ENTERPRISE_IDENTITY_CLIENT_ID: envString('clientId', {
        description: 'OIDC client id registered for this deployment.',
      }),
      ENTERPRISE_IDENTITY_CLIENT_SECRET: envString('clientSecret', {
        description:
          'OIDC client secret. Prefer a secret reference in production.',
        secret: true,
      }),
      ENTERPRISE_IDENTITY_CLIENT_SECRET_REF: envString('clientSecretRef', {
        description:
          'Environment variable name that holds the OIDC client secret.',
      }),
      ENTERPRISE_IDENTITY_HUB_URL: envString('identityHubUrl', {
        description:
          'Identity Center base URL, for example http://127.0.0.1:13010/main.',
      }),
      ENTERPRISE_IDENTITY_DEPLOYMENT_ID: envString('deploymentId', {
        description: 'Deployment id this business app authenticates as.',
      }),
      ENTERPRISE_IDENTITY_DEPLOYMENT_KEY: envString('deploymentKey', {
        description:
          'Plaintext deployment key sent as x-identity-hub-deployment-key. Prefer ENTERPRISE_IDENTITY_DEPLOYMENT_KEY_REF.',
        secret: true,
      }),
      ENTERPRISE_IDENTITY_DEPLOYMENT_KEY_REF: envString('deploymentKeyRef', {
        description:
          'Environment variable name, or env:NAME, that holds the deployment key.',
      }),
      ENTERPRISE_IDENTITY_APP_ID: envString('appId', {
        description: 'Logical application id in the Identity Center.',
      }),
      ENTERPRISE_IDENTITY_CALLBACK_PATH: envString('callbackPath', {
        description:
          'Browser callback path. Defaults to /api/identityClient/callback.',
      }),
      ENTERPRISE_IDENTITY_SCOPES: envString('scopes', {
        description:
          'Space-separated OIDC scopes. Defaults to openid profile email.',
      }),
      ENTERPRISE_IDENTITY_LINK_MODE: envBoolean('linkMode', {
        description:
          'When true, bind Hub persons to an existing local session user and never create accounts.',
      }),
    },
  });
}

export function resolveEnterpriseIdentityConfig(
  config: EnterpriseIdentityClientConfig | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ResolvedEnterpriseIdentityConfig | undefined {
  const issuer = trimSlash(config?.issuer);
  const clientId = config?.clientId?.trim() ?? '';
  const identityHubUrl = trimSlash(config?.identityHubUrl);
  const deploymentId = config?.deploymentId?.trim() ?? '';
  const deploymentKey = resolveNamed(
    config?.deploymentKey,
    config?.deploymentKeyRef,
    env,
  );
  const appId = config?.appId?.trim() ?? '';
  const callbackPath = config?.callbackPath?.trim() || DEFAULT_CALLBACK_PATH;
  const scopes = config?.scopes?.trim() || DEFAULT_SCOPES;
  const linkMode = config?.linkMode === true;
  const clientSecret = resolveSecret(config, env);
  if (
    !issuer ||
    !clientId ||
    !clientSecret ||
    !identityHubUrl ||
    !deploymentId ||
    !deploymentKey ||
    !appId
  ) {
    return undefined;
  }
  return {
    issuer,
    clientId,
    clientSecret,
    identityHubUrl,
    deploymentId,
    deploymentKey,
    appId,
    callbackPath,
    scopes,
    linkMode,
  };
}

function resolveSecret(
  config: EnterpriseIdentityClientConfig | undefined,
  env: Readonly<Record<string, string | undefined>>,
): string {
  return resolveNamed(config?.clientSecret, config?.clientSecretRef, env);
}

function resolveNamed(
  direct: string | undefined,
  ref: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): string {
  const value = direct?.trim() ?? '';
  if (value) return value;
  const raw = ref?.trim() ?? '';
  if (!raw) return '';
  const name = raw.startsWith('env:') ? raw.slice(4) : raw;
  return env[name]?.trim() ?? '';
}

function trimSlash(value: string | undefined): string {
  return value?.trim().replace(/\/+$/u, '') ?? '';
}

function nonEmpty(value: string): boolean {
  return value.trim().length > 0;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}
