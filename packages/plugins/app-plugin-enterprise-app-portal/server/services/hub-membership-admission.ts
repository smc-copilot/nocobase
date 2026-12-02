import { portalError } from '../errors.js';
import type { AccessIdentity } from './casdoor-application-access.js';
import type { PortalApplicationRecord } from './application-catalog.js';

export interface HubAdmissionConfig {
  readonly identityHubUrl?: string;
  readonly admissionKey?: string;
  readonly admissionKeyRef?: string;
}

export interface HubAuthorizedApp {
  readonly appId: string;
  readonly deploymentId: string;
  readonly displayName: string;
}

/**
 * Internal NocoBase app admission uses Identity Hub Membership only.
 * Catalog registration does not grant access. Casdoor is not consulted.
 */
export class HubMembershipAdmission {
  constructor(
    private readonly config: () => HubAdmissionConfig,
    private readonly env: () => Readonly<Record<string, string | undefined>>,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly lookupPersonId?: (
      userId: string,
    ) => Promise<string | null>,
  ) {}

  public async listAuthorizedAppCodes(
    identity: AccessIdentity,
    internal: readonly PortalApplicationRecord[],
  ): Promise<readonly string[]> {
    if (internal.length === 0) return [];
    const personId = await this.personIdOf(identity);
    if (!personId) return [];
    const authorized = await this.fetchAuthorized(personId);
    const byHubId = new Map(
      internal.map((record) => [
        (record.hubAppId ?? record.appCode).trim(),
        record.appCode,
      ]),
    );
    const codes: string[] = [];
    for (const item of authorized) {
      const appCode = byHubId.get(item.appId);
      if (appCode) codes.push(appCode);
    }
    return codes;
  }

  public async assertAuthorized(
    identity: AccessIdentity,
    record: PortalApplicationRecord,
  ): Promise<void> {
    const codes = await this.listAuthorizedAppCodes(identity, [record]);
    if (!codes.includes(record.appCode)) {
      throw portalError(
        'PERMISSION_DENIED',
        'APP_ACCESS_DENIED',
        'Identity Hub Membership does not admit this application.',
      );
    }
  }

  private async personIdOf(identity: AccessIdentity): Promise<string | null> {
    if (identity.personId) return identity.personId;
    if (!this.lookupPersonId) return null;
    return this.lookupPersonId(identity.userId);
  }

  private async fetchAuthorized(
    personId: string,
  ): Promise<readonly HubAuthorizedApp[]> {
    const settings = this.resolveSettings();
    if (!settings) {
      throw portalError(
        'UNAVAILABLE',
        'IDENTITY_HUB_ADMISSION_UNCONFIGURED',
        'Portal Identity Hub admission is not configured; refusing internal apps.',
      );
    }
    let response: Response;
    try {
      response = await this.fetchImpl(
        hubApiUrl(
          settings.identityHubUrl,
          '/identityHub/portal/authorizedApps',
        ),
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'x-identity-hub-portal-admission-key': settings.admissionKey,
          },
          body: JSON.stringify({ personId }),
        },
      );
    } catch {
      throw portalError(
        'UNAVAILABLE',
        'IDENTITY_HUB_ADMISSION_UNAVAILABLE',
        'Identity Hub could not be reached for Portal admission.',
      );
    }
    if (!response.ok) {
      throw portalError(
        response.status >= 500 ? 'UNAVAILABLE' : 'PERMISSION_DENIED',
        'APP_ACCESS_DENIED',
        'Identity Hub refused Portal admission.',
      );
    }
    const body = (await response.json()) as { data?: unknown };
    const data = Array.isArray(body.data) ? body.data : [];
    return data
      .map((item) => parseAuthorizedApp(item))
      .filter((item): item is HubAuthorizedApp => item !== null);
  }

  private resolveSettings():
    | { readonly identityHubUrl: string; readonly admissionKey: string }
    | undefined {
    const config = this.config();
    const env = this.env();
    const url = config.identityHubUrl?.trim() || env.IDENTITY_HUB_URL?.trim();
    const ref = config.admissionKeyRef?.replace(/^env:/u, '').trim();
    const key =
      config.admissionKey?.trim() ||
      (ref ? env[ref]?.trim() : undefined) ||
      env.IDENTITY_HUB_PORTAL_ADMISSION_KEY?.trim();
    if (!url || !key) return undefined;
    return { identityHubUrl: url, admissionKey: key };
  }
}

function asNonEmptyString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseAuthorizedApp(item: unknown): HubAuthorizedApp | null {
  if (!item || typeof item !== 'object') return null;
  const record = item as Record<string, unknown>;
  const appId = asNonEmptyString(record.appId);
  if (!appId) return null;
  return {
    appId,
    deploymentId: asNonEmptyString(record.deploymentId),
    displayName: asNonEmptyString(record.displayName),
  };
}

function hubApiUrl(identityHubUrl: string, path: string): string {
  const trimmed = identityHubUrl.replace(/\/+$/u, '');
  const root = /\/api$/u.test(trimmed) ? trimmed : `${trimmed}/api`;
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${root}${suffix}`;
}
