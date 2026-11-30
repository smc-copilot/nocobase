import { defineSeed } from '@nocobase/db';
import { encodeAuthorizationTitle } from '@nocobase/authorization/core';
import { definePermissionSet } from '@nocobase/authorization/permission-sets';

const SETTINGS = [
  'identityHub.persons',
  'identityHub.providers',
  'identityHub.identities',
  'identityHub.apps',
  'identityHub.memberships',
  'identityHub.organizations',
  'identityHub.conflicts',
  'identityHub.admission',
] as const;

const identityHubAdmin = definePermissionSet('identity-hub-admin')
  .title('Identity Hub administrator')
  .grant(
    ...SETTINGS.map((id) => ({
      resource: { type: 'settings' as const, id },
      actions: [{ action: 'read' }, { action: 'manage' }],
    })),
    {
      resource: { type: 'settings', id: 'identityHub.audit' },
      actions: [{ action: 'read' }],
    },
  )
  .build();

/**
 * Grants every identityHub settings item to the configured initial administrator.
 * Audit exposes read only. The set is not assigned to `authenticated:*` or `member`.
 * The authorization plugin still assigns the unrestricted `root` set to the same user.
 */
export default defineSeed({
  name: '202611290001_identity_hub_admin',
  transaction: true,
  async run({ query, config }) {
    const username =
      config.get<string>('users.initialAdmin.username') ?? 'nocobase';
    const user = await query
      .selectFrom('user')
      .select('id')
      .where('username', '=', username.toLowerCase())
      .limit(1)
      .executeTakeFirst();
    if (!user) return;

    const now = new Date();
    const existing = await query
      .selectFrom('authorizationPermissionSets')
      .select('key')
      .where('key', '=', identityHubAdmin.key)
      .executeTakeFirst();
    const values = {
      title: encodeAuthorizationTitle(identityHubAdmin.title),
      grants: JSON.stringify(identityHubAdmin.grants),
      updatedAt: now,
    };
    if (!existing) {
      await query
        .insertInto('authorizationPermissionSets')
        .values({
          id: identityHubAdmin.key,
          key: identityHubAdmin.key,
          createdAt: now,
          ...values,
        })
        .execute();
    } else {
      await query
        .updateTable('authorizationPermissionSets')
        .set(values)
        .where('key', '=', identityHubAdmin.key)
        .execute();
    }

    const userId = String(user.id);
    const assignmentId = `user:${userId}:${identityHubAdmin.key}`;
    const existingAssignment = await query
      .selectFrom('authorizationPermissionSetAssignments')
      .select('id')
      .where('id', '=', assignmentId)
      .executeTakeFirst();
    if (!existingAssignment) {
      await query
        .insertInto('authorizationPermissionSetAssignments')
        .values({
          id: assignmentId,
          subjectType: 'user',
          subjectId: userId,
          permissionSetKey: identityHubAdmin.key,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    }
  },
});
