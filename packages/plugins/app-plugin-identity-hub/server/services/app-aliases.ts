import type { DatabaseConnection } from '@nocobase/db';

import {
  CANONICAL_APP_ALIASES,
  IDENTITY_HUB_APP_ID,
  IDENTITY_HUB_DISPLAY_NAME,
  IDENTITY_HUB_PACKAGE_NAME,
  IDENTITY_HUB_SOURCE_PATH,
  isLegacyAppId,
  type CanonicalAppAlias,
} from '../canonical-app.js';
import { hubError } from '../errors.js';
import type { ActorContext } from '../model.js';
import { iso, str, strOrNull } from '../rows.js';
import type { HubRuntime } from '../runtime.js';
import { tables } from '../tables.js';
import type { IdentityAuditLog } from './audit.js';

export interface AppIdAliasView {
  readonly aliasAppId: string;
  readonly canonicalAppId: string;
  readonly aliasPackageName: string | null;
  readonly canonicalPackageName: string | null;
  readonly batchId: string;
  readonly actorId: string | null;
  readonly reason: string | null;
  readonly effectiveAt: string;
}

export interface AppIdMigratePreview {
  readonly alias: CanonicalAppAlias;
  readonly currentAppId: string | null;
  readonly canonicalAppId: string | null;
  readonly action:
    'create-canonical' | 'rename-alias' | 'already-canonical' | 'conflict';
  readonly message: string;
}

export interface AppIdMigrateResult {
  readonly batchId: string;
  readonly action: AppIdMigratePreview['action'];
  readonly aliasAppId: string;
  readonly canonicalAppId: string;
  readonly idempotent: boolean;
}

/**
 * Historical App ID mapping. Old IDs stay as read aliases; writes after a
 * successful migrate must use the canonical ID.
 */
export class AppIdAliasService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly audit: IdentityAuditLog,
  ) {}

  public async list(): Promise<readonly AppIdAliasView[]> {
    const rows = await this.runtime.database
      .connection()
      .query.selectFrom(tables.appIdAliases)
      .selectAll()
      .execute();
    return rows.map(toAlias);
  }

  public async resolveRead(appId: string): Promise<string> {
    if (!isLegacyAppId(appId)) return appId;
    const stored = await this.find(appId);
    if (stored) return stored.canonicalAppId;
    const known = CANONICAL_APP_ALIASES.find(
      (item) => item.aliasAppId === appId,
    );
    return known?.canonicalAppId ?? appId;
  }

  public async assertWritable(appId: string): Promise<string> {
    if (isLegacyAppId(appId)) {
      const stored = await this.find(appId);
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_APP_ID_RENAMED',
        `Application id "${appId}" was renamed to "${stored?.canonicalAppId ?? IDENTITY_HUB_APP_ID}". Write requests must use the canonical id.`,
        {
          aliasAppId: appId,
          canonicalAppId: stored?.canonicalAppId ?? IDENTITY_HUB_APP_ID,
        },
      );
    }
    return appId;
  }

  public async preview(
    aliasAppId = 'identity-center',
  ): Promise<AppIdMigratePreview> {
    const alias =
      CANONICAL_APP_ALIASES.find((item) => item.aliasAppId === aliasAppId) ??
      CANONICAL_APP_ALIASES[0];
    const connection = this.runtime.database.connection();
    const aliasRow = await connection.query
      .selectFrom(tables.apps)
      .select('appId')
      .where('appId', '=', alias.aliasAppId)
      .executeTakeFirst();
    const canonicalRow = await connection.query
      .selectFrom(tables.apps)
      .select('appId')
      .where('appId', '=', alias.canonicalAppId)
      .executeTakeFirst();
    if (aliasRow && canonicalRow) {
      return {
        alias,
        currentAppId: alias.aliasAppId,
        canonicalAppId: alias.canonicalAppId,
        action: 'conflict',
        message:
          'Both the legacy and canonical application ids exist. Stop this batch; do not merge or delete either record.',
      };
    }
    if (canonicalRow && !aliasRow) {
      return {
        alias,
        currentAppId: null,
        canonicalAppId: alias.canonicalAppId,
        action: 'already-canonical',
        message:
          'Canonical application already exists. Re-running migrate is a no-op.',
      };
    }
    if (aliasRow && !canonicalRow) {
      return {
        alias,
        currentAppId: alias.aliasAppId,
        canonicalAppId: null,
        action: 'rename-alias',
        message:
          'Rename the existing registry row to the canonical id and keep a read-only alias.',
      };
    }
    return {
      alias,
      currentAppId: null,
      canonicalAppId: null,
      action: 'create-canonical',
      message:
        'No registry row exists. Fresh installs should register identity-hub from the catalog, not this migrate.',
    };
  }

  public async migrate(
    actor?: ActorContext,
    options: { readonly dryRun?: boolean } = {},
  ): Promise<AppIdMigrateResult> {
    const preview = await this.preview();
    if (preview.action === 'conflict') {
      throw hubError(
        'ALREADY_EXISTS',
        'IDENTITY_HUB_APP_ID_ALIAS_CONFLICT',
        preview.message,
        {
          aliasAppId: preview.alias.aliasAppId,
          canonicalAppId: preview.alias.canonicalAppId,
        },
      );
    }
    if (preview.action === 'create-canonical') {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_APP_ID_ALIAS_EMPTY',
        preview.message,
      );
    }
    if (options.dryRun) {
      return {
        batchId: 'dry-run',
        action: preview.action,
        aliasAppId: preview.alias.aliasAppId,
        canonicalAppId: preview.alias.canonicalAppId,
        idempotent: preview.action === 'already-canonical',
      };
    }
    return this.runtime.transaction(async (connection) => {
      const existing = await this.find(preview.alias.aliasAppId, connection);
      if (preview.action === 'already-canonical') {
        if (!existing) {
          await this.insertAlias(connection, preview.alias, actor);
        }
        return {
          batchId: existing?.batchId ?? 'already-canonical',
          action: preview.action,
          aliasAppId: preview.alias.aliasAppId,
          canonicalAppId: preview.alias.canonicalAppId,
          idempotent: true,
        };
      }
      if (existing) {
        return {
          batchId: existing.batchId,
          action: 'rename-alias',
          aliasAppId: existing.aliasAppId,
          canonicalAppId: existing.canonicalAppId,
          idempotent: true,
        };
      }
      const now = this.runtime.now();
      await connection.query
        .updateTable(tables.apps)
        .set({
          appId: preview.alias.canonicalAppId,
          displayName: IDENTITY_HUB_DISPLAY_NAME,
          packageName: IDENTITY_HUB_PACKAGE_NAME,
          sourcePath: IDENTITY_HUB_SOURCE_PATH,
          updatedAt: now,
        })
        .where('appId', '=', preview.alias.aliasAppId)
        .execute();
      await connection.query
        .updateTable(tables.deployments)
        .set({ appId: preview.alias.canonicalAppId, updatedAt: now })
        .where('appId', '=', preview.alias.aliasAppId)
        .execute();
      const batchId = this.runtime.id();
      await this.insertAlias(connection, preview.alias, actor, batchId);
      await this.audit.append(
        {
          action: 'app.id.renamed',
          actorId: actor?.actorId,
          appId: preview.alias.canonicalAppId,
          requestId: actor?.requestId,
          entityType: 'app',
          entityId: preview.alias.canonicalAppId,
          details: {
            aliasAppId: preview.alias.aliasAppId,
            canonicalAppId: preview.alias.canonicalAppId,
            batchId,
          },
        },
        connection,
      );
      return {
        batchId,
        action: 'rename-alias',
        aliasAppId: preview.alias.aliasAppId,
        canonicalAppId: preview.alias.canonicalAppId,
        idempotent: false,
      };
    });
  }

  private async find(
    aliasAppId: string,
    connection?: DatabaseConnection,
  ): Promise<AppIdAliasView | undefined> {
    const db = connection ?? this.runtime.database.connection();
    const row = await db.query
      .selectFrom(tables.appIdAliases)
      .selectAll()
      .where('aliasAppId', '=', aliasAppId)
      .executeTakeFirst();
    return row ? toAlias(row) : undefined;
  }

  private async insertAlias(
    connection: DatabaseConnection,
    alias: CanonicalAppAlias,
    actor?: ActorContext,
    batchId = this.runtime.id(),
  ): Promise<void> {
    await connection.query
      .insertInto(tables.appIdAliases)
      .values({
        aliasAppId: alias.aliasAppId,
        canonicalAppId: alias.canonicalAppId,
        aliasPackageName: alias.aliasPackageName,
        canonicalPackageName: alias.canonicalPackageName,
        batchId,
        actorId: actor?.actorId ?? null,
        reason: 'Identity Hub product rename',
        effectiveAt: this.runtime.now(),
      })
      .execute();
  }
}

function toAlias(row: Record<string, unknown>): AppIdAliasView {
  return {
    aliasAppId: str(row.aliasAppId),
    canonicalAppId: str(row.canonicalAppId),
    aliasPackageName: strOrNull(row.aliasPackageName),
    canonicalPackageName: strOrNull(row.canonicalPackageName),
    batchId: str(row.batchId),
    actorId: strOrNull(row.actorId),
    reason: strOrNull(row.reason),
    effectiveAt: iso(row.effectiveAt as Date),
  };
}
