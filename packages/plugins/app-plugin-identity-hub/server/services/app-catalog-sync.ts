import { isUniqueConstraintViolation } from '@nocobase/db';

import {
  CANONICAL_APP_ALIASES,
  IDENTITY_HUB_APP_ID,
  isLegacyAppId,
} from '../canonical-app.js';
import { hubError } from '../errors.js';
import type { ActorContext } from '../model.js';
import { writeJson } from '../rows.js';
import type { HubRuntime } from '../runtime.js';
import { tables } from '../tables.js';
import type { IdentityAuditLog } from './audit.js';
import { toApp, type AppView } from './apps.js';

const APP_ID_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;
const COMMIT_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MAX_APPS = 1000;
const DEPLOYMENT_PROFILE_MAX = 128;
const APP_KINDS = ['system', 'business', 'demo'] as const;

export type AppKind = (typeof APP_KINDS)[number];

export interface CatalogClassification {
  readonly appKind: AppKind;
  readonly releaseEligible: boolean;
  readonly deploymentProfile: string;
}

export interface CatalogSnapshotApp {
  readonly appId: string;
  readonly sourcePath: string;
  readonly packageName: string;
  readonly sourceVersion: string;
  readonly sourceCommit: string;
  readonly displayName?: string;
  readonly appKind?: AppKind;
  readonly releaseEligible?: boolean;
  readonly deploymentProfile?: string;
}

export interface CatalogSnapshot {
  readonly schemaVersion?: number;
  readonly sourceCommit?: string | null;
  readonly exportedAt?: string;
  readonly apps: readonly CatalogSnapshotApp[];
}

export interface CatalogSyncConflict {
  readonly appId: string;
  readonly packageName: string;
  readonly reason: 'PACKAGE_NAME_MISMATCH' | 'PACKAGE_NAME_OWNED';
  readonly message: string;
  readonly existingAppId: string | null;
  readonly existingPackageName: string | null;
}

export interface CatalogSyncSummary {
  readonly sourceCommit: string | null;
  readonly created: readonly string[];
  readonly updated: readonly string[];
  readonly unchanged: readonly string[];
  readonly conflicts: readonly CatalogSyncConflict[];
}

interface NormalizedApp {
  readonly appId: string;
  readonly sourcePath: string;
  readonly packageName: string;
  readonly sourceVersion: string;
  readonly sourceCommit: string;
  readonly displayName: string;
  readonly classification: CatalogClassification | null;
}

/**
 * Imports a verified catalog snapshot into `identityHubApps`.
 *
 * A missing app is created `disabled` with no owner. An existing app is
 * updated only when its package name matches, and only the source fields
 * change. Classification (`appKind`, `releaseEligible`, `deploymentProfile`)
 * is stored on `metadata` until dedicated columns exist. A package-name
 * mismatch or a package name owned by another app is
 * a conflict. Any conflict skips every write in the snapshot: sync does not
 * grant memberships and does not change a deployment release.
 */
export class AppCatalogSyncService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly audit: IdentityAuditLog,
  ) {}

  public async sync(
    input: CatalogSnapshot,
    actor?: ActorContext,
  ): Promise<CatalogSyncSummary> {
    const snapshot = normalizeSnapshot(input);
    try {
      return await this.runtime.transaction(async (connection) => {
        const rows = await connection.query
          .selectFrom(tables.apps)
          .selectAll()
          .execute();
        const existing = rows.map((row) => toApp(row));
        const byId = new Map(existing.map((app) => [app.appId, app]));
        const packageOwners = new Map<string, string>();
        for (const app of existing) {
          if (app.packageName) packageOwners.set(app.packageName, app.appId);
        }

        const created: string[] = [];
        const updated: string[] = [];
        const unchanged: string[] = [];
        const conflicts: CatalogSyncConflict[] = [];
        const creates: NormalizedApp[] = [];
        const updates: NormalizedApp[] = [];

        for (const item of snapshot.apps) {
          if (isLegacyAppId(item.appId)) {
            conflicts.push({
              appId: item.appId,
              packageName: item.packageName,
              reason: 'PACKAGE_NAME_MISMATCH',
              message: `Application id "${item.appId}" was renamed to "${IDENTITY_HUB_APP_ID}". Catalog writes must use the canonical id.`,
              existingAppId: IDENTITY_HUB_APP_ID,
              existingPackageName: item.packageName,
            });
            continue;
          }
          const rename = CANONICAL_APP_ALIASES.find(
            (alias) => alias.canonicalAppId === item.appId,
          );
          if (
            rename &&
            byId.has(rename.aliasAppId) &&
            byId.has(rename.canonicalAppId)
          ) {
            conflicts.push({
              appId: item.appId,
              packageName: item.packageName,
              reason: 'PACKAGE_NAME_OWNED',
              message:
                'Both the legacy and canonical Identity Hub ids exist. Stop this batch; do not create a second App.',
              existingAppId: rename.aliasAppId,
              existingPackageName:
                byId.get(rename.aliasAppId)?.packageName ?? null,
            });
            continue;
          }
          if (
            rename &&
            byId.has(rename.aliasAppId) &&
            !byId.has(rename.canonicalAppId)
          ) {
            conflicts.push({
              appId: item.appId,
              packageName: item.packageName,
              reason: 'PACKAGE_NAME_OWNED',
              message:
                'The legacy Identity Hub id still exists. Run the App ID migrate before catalog sync so only one writable Hub remains.',
              existingAppId: rename.aliasAppId,
              existingPackageName:
                byId.get(rename.aliasAppId)?.packageName ?? null,
            });
            continue;
          }
          const owner = packageOwners.get(item.packageName);
          if (owner !== undefined && owner !== item.appId) {
            conflicts.push({
              appId: item.appId,
              packageName: item.packageName,
              reason: 'PACKAGE_NAME_OWNED',
              message: `Package "${item.packageName}" is already registered to application "${owner}".`,
              existingAppId: owner,
              existingPackageName: item.packageName,
            });
            continue;
          }
          const current = byId.get(item.appId);
          if (!current) {
            creates.push(item);
            created.push(item.appId);
            packageOwners.set(item.packageName, item.appId);
            continue;
          }
          if (current.packageName !== item.packageName) {
            conflicts.push({
              appId: item.appId,
              packageName: item.packageName,
              reason: 'PACKAGE_NAME_MISMATCH',
              message: `Application "${item.appId}" is registered with package ${current.packageName === null ? 'unset' : `"${current.packageName}"`}, not "${item.packageName}".`,
              existingAppId: item.appId,
              existingPackageName: current.packageName,
            });
            continue;
          }
          if (sameSource(current, item)) {
            unchanged.push(item.appId);
            continue;
          }
          updates.push(item);
          updated.push(item.appId);
        }

        if (conflicts.length > 0) {
          return {
            sourceCommit: snapshot.sourceCommit,
            created: [],
            updated: [],
            unchanged: [],
            conflicts,
          };
        }

        const now = this.runtime.now();
        for (const item of creates) {
          await connection.query
            .insertInto(tables.apps)
            .values({
              appId: item.appId,
              displayName: item.displayName,
              packageName: item.packageName,
              status: 'suspended',
              appKind: item.classification?.appKind ?? null,
              releaseEligible: item.classification?.releaseEligible ?? true,
              repository: null,
              owner: null,
              metadata: writeJson(
                item.classification
                  ? classificationMetadata(item.classification)
                  : null,
              ),
              sourcePath: item.sourcePath,
              sourceVersion: item.sourceVersion,
              sourceCommit: item.sourceCommit,
              createdAt: now,
              updatedAt: now,
            })
            .execute();
          await this.audit.append(
            {
              action: 'app.catalog_synced',
              actorId: actor?.actorId,
              appId: item.appId,
              requestId: actor?.requestId,
              entityType: 'app',
              entityId: item.appId,
              details: syncDetails('created', item),
            },
            connection,
          );
        }
        for (const item of updates) {
          const current = byId.get(item.appId);
          await connection.query
            .updateTable(tables.apps)
            .set({
              sourcePath: item.sourcePath,
              sourceVersion: item.sourceVersion,
              sourceCommit: item.sourceCommit,
              ...(item.classification
                ? {
                    appKind: item.classification.appKind,
                    releaseEligible: item.classification.releaseEligible,
                    metadata: writeJson(
                      mergeClassification(
                        current?.metadata ?? null,
                        item.classification,
                      ),
                    ),
                  }
                : {}),
              updatedAt: now,
            })
            .where('appId', '=', item.appId)
            .execute();
          await this.audit.append(
            {
              action: 'app.catalog_synced',
              actorId: actor?.actorId,
              appId: item.appId,
              requestId: actor?.requestId,
              entityType: 'app',
              entityId: item.appId,
              details: syncDetails('updated', item),
            },
            connection,
          );
        }
        return {
          sourceCommit: snapshot.sourceCommit,
          created,
          updated,
          unchanged,
          conflicts,
        };
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw hubError(
          'ALREADY_EXISTS',
          'IDENTITY_HUB_APP_CATALOG_CONFLICT',
          'The catalog snapshot conflicts with an existing package name. No applications were changed.',
        );
      }
      throw error;
    }
  }
}

function sameSource(current: AppView, item: NormalizedApp): boolean {
  if (
    current.sourcePath !== item.sourcePath ||
    current.sourceVersion !== item.sourceVersion ||
    current.sourceCommit !== item.sourceCommit
  ) {
    return false;
  }
  if (!item.classification) return true;
  const metadata = current.metadata ?? {};
  return (
    metadata.appKind === item.classification.appKind &&
    metadata.releaseEligible === item.classification.releaseEligible &&
    metadata.deploymentProfile === item.classification.deploymentProfile
  );
}

function classificationMetadata(
  classification: CatalogClassification,
): Record<string, unknown> {
  return {
    appKind: classification.appKind,
    releaseEligible: classification.releaseEligible,
    deploymentProfile: classification.deploymentProfile,
  };
}

function mergeClassification(
  current: Record<string, unknown> | null,
  classification: CatalogClassification,
): Record<string, unknown> {
  return {
    ...(current ?? {}),
    ...classificationMetadata(classification),
  };
}

function syncDetails(
  outcome: 'created' | 'updated',
  item: NormalizedApp,
): Record<string, unknown> {
  return {
    outcome,
    packageName: item.packageName,
    sourcePath: item.sourcePath,
    sourceVersion: item.sourceVersion,
    sourceCommit: item.sourceCommit,
    ...(item.classification ?? {}),
  };
}

function normalizeSnapshot(input: CatalogSnapshot): {
  readonly sourceCommit: string | null;
  readonly apps: readonly NormalizedApp[];
} {
  if (input.schemaVersion !== undefined && input.schemaVersion !== 1) {
    throw invalid(
      `Unsupported catalog schemaVersion ${JSON.stringify(input.schemaVersion)}; expected 1.`,
    );
  }
  if (input.apps.length > MAX_APPS) {
    throw invalid(
      `A catalog snapshot accepts at most ${MAX_APPS} applications.`,
    );
  }
  const seenIds = new Set<string>();
  const seenPackages = new Set<string>();
  const apps: NormalizedApp[] = [];
  for (const raw of input.apps) {
    const app = normalizeApp(raw);
    if (seenIds.has(app.appId)) {
      throw invalid(`Catalog snapshot repeats application "${app.appId}".`);
    }
    if (seenPackages.has(app.packageName)) {
      throw invalid(`Catalog snapshot repeats package "${app.packageName}".`);
    }
    seenIds.add(app.appId);
    seenPackages.add(app.packageName);
    apps.push(app);
  }
  const commits = new Set(apps.map((app) => app.sourceCommit));
  if (commits.size > 1) {
    throw invalid(
      'Every application in a snapshot must share one sourceCommit.',
    );
  }
  const appCommit = apps[0]?.sourceCommit ?? null;
  const sourceCommit =
    input.sourceCommit === undefined || input.sourceCommit === null
      ? appCommit
      : requireCommit(input.sourceCommit, 'sourceCommit');
  if (appCommit !== null && sourceCommit !== appCommit) {
    throw invalid(
      'The snapshot sourceCommit does not match the application sourceCommit values.',
    );
  }
  return { sourceCommit, apps };
}

function normalizeApp(raw: CatalogSnapshotApp): NormalizedApp {
  if (raw === null || typeof raw !== 'object') {
    throw invalid('Each catalog application must be an object.');
  }
  const appId = requireToken(raw.appId, 'appId');
  if (!APP_ID_PATTERN.test(appId)) {
    throw invalid(
      `Application id "${appId}" must be 1 to 63 characters of lowercase letters, digits, or hyphens, starting with a letter.`,
    );
  }
  const packageName = requireBounded(raw.packageName, 'packageName', 255);
  const sourcePath = requireBounded(raw.sourcePath, 'sourcePath', 255);
  const expectedPath = `packages/apps/app-${appId}`;
  if (sourcePath !== expectedPath) {
    throw invalid(
      `Application "${appId}" sourcePath must be "${expectedPath}".`,
    );
  }
  const sourceVersion = requireBounded(raw.sourceVersion, 'sourceVersion', 128);
  const sourceCommit = requireCommit(raw.sourceCommit, 'sourceCommit');
  const displayName =
    raw.displayName === undefined
      ? appId
      : requireBounded(raw.displayName, 'displayName', 255);
  return {
    appId,
    sourcePath,
    packageName,
    sourceVersion,
    sourceCommit,
    displayName,
    classification: normalizeClassification(raw),
  };
}

function normalizeClassification(
  raw: CatalogSnapshotApp,
): CatalogClassification | null {
  const present = [
    raw.appKind !== undefined,
    raw.releaseEligible !== undefined,
    raw.deploymentProfile !== undefined,
  ].filter(Boolean).length;
  if (present === 0) return null;
  if (present !== 3) {
    throw invalid(
      'appKind, releaseEligible, and deploymentProfile must all be set together.',
    );
  }
  if (!isAppKind(raw.appKind)) {
    throw invalid('appKind must be system, business, or demo.');
  }
  if (typeof raw.releaseEligible !== 'boolean') {
    throw invalid('releaseEligible must be a boolean.');
  }
  if (
    typeof raw.deploymentProfile !== 'string' ||
    raw.deploymentProfile.length === 0 ||
    raw.deploymentProfile.length > DEPLOYMENT_PROFILE_MAX ||
    raw.deploymentProfile !== raw.deploymentProfile.trim()
  ) {
    throw invalid(
      `deploymentProfile must be a non-empty string of at most ${DEPLOYMENT_PROFILE_MAX} characters without surrounding whitespace.`,
    );
  }
  return {
    appKind: raw.appKind,
    releaseEligible: raw.releaseEligible,
    deploymentProfile: raw.deploymentProfile,
  };
}

function isAppKind(value: unknown): value is AppKind {
  return (
    typeof value === 'string' &&
    (APP_KINDS as readonly string[]).includes(value)
  );
}

function requireToken(value: unknown, field: string): string {
  if (
    typeof value !== 'string' ||
    value.trim() === '' ||
    value !== value.trim()
  ) {
    throw invalid(
      `${field} must be a non-empty string without surrounding whitespace.`,
    );
  }
  return value;
}

function requireBounded(value: unknown, field: string, max: number): string {
  const text = requireToken(value, field);
  if (text.length > max) {
    throw invalid(`${field} must be at most ${max} characters.`);
  }
  return text;
}

function requireCommit(value: unknown, field: string): string {
  const text = requireToken(value, field);
  if (!COMMIT_PATTERN.test(text)) {
    throw invalid(`${field} must be 40 or 64 lowercase hex characters.`);
  }
  return text;
}

function invalid(message: string): Error {
  return hubError(
    'INVALID_ARGUMENT',
    'IDENTITY_HUB_APP_CATALOG_INVALID',
    message,
  );
}
