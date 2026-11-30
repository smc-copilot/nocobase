/**
 * Maps Authorization Permission Set keys to ReleasesPermissions. Kept free of provider
 * imports so unit tests do not load the authorization plugin graph.
 */
import {
  allPermissions,
  noPermissions,
  type AppAction,
  type BusinessKey,
  type ReleasesPermissions,
  type Scope,
} from '@nocobase/app-plugin-releases/shared/access';
import type { PermissionGrant } from '@nocobase/authorization/core';

/** Permission Sets whose holders reach every App, at every action. */
export const UNRESTRICTED_SETS: readonly string[] = ['root', 'platform-admin'];

/** The Permission Set of someone who ships their own Apps. */
export const PUBLISHER_SET = 'publisher';

/** The Permission Set of someone who may only view Apps assigned to them. */
export const OBSERVER_SET = 'observer';

/**
 * What a publisher may do on Apps related to them. Related includes Apps they
 * created and Apps whose binding assigns them as publisher. Creating an App
 * offers no related level, so it is held outright; `deploy-protected` and
 * `delete` are not.
 */
const PUBLISHER_ACTIONS: readonly AppAction[] = [
  'view',
  'read-logs',
  'configure',
  'upload',
  'deploy',
  'operate',
];

/** What an observer may do on Apps whose binding assigns them. */
const OBSERVER_ACTIONS: readonly AppAction[] = ['view', 'read-logs'];

const ALL_APP_ACTIONS: readonly AppAction[] = [
  'view',
  'read-logs',
  'configure',
  'upload',
  'deploy',
  'deploy-protected',
  'operate',
  'delete',
];

/**
 * Authorization grants that must live on the `publisher` Permission Set alongside the
 * ReleasesAccess mapping (FIX-16 / R35). `page:rel-apps/access` opens the client route;
 * ReleasesAccess.pages['rel-apps'] alone is not enough for the native page guard.
 */
/** Assignment roles that make an App related for a Releases action. */
export function assignmentRolesForAction(
  action: AppAction,
): readonly ('publisher' | 'observer')[] {
  const roles: ('publisher' | 'observer')[] = [];
  if (PUBLISHER_ACTIONS.includes(action)) roles.push('publisher');
  if (OBSERVER_ACTIONS.includes(action)) roles.push('observer');
  return roles;
}

export function platformAdminAuthorizationGrants(): readonly PermissionGrant[] {
  return [
    {
      resource: { type: 'page', id: 'rel-apps' },
      actions: [{ action: 'access' }],
    },
    {
      resource: { type: 'rel', id: 'rel.apps' },
      actions: [
        { action: 'create' },
        ...ALL_APP_ACTIONS.map((action) => ({ action: `${action}.all` })),
      ],
    },
    {
      resource: { type: 'settings', id: 'rel.environments' },
      actions: [{ action: 'read' }, { action: 'manage' }],
    },
    {
      resource: { type: 'settings', id: 'enterpriseDeployment' },
      actions: [
        { action: 'read' },
        { action: 'operate' },
        { action: 'manage' },
      ],
    },
  ];
}

export function observerAuthorizationGrants(): readonly PermissionGrant[] {
  return [
    {
      resource: { type: 'page', id: 'rel-apps' },
      actions: [{ action: 'access' }],
    },
    {
      resource: { type: 'rel', id: 'rel.apps' },
      actions: OBSERVER_ACTIONS.map((action) => ({
        action: `${action}.related`,
      })),
    },
    {
      resource: { type: 'settings', id: 'rel.environments' },
      actions: [{ action: 'read' }],
    },
    {
      resource: { type: 'settings', id: 'enterpriseDeployment' },
      actions: [{ action: 'read' }],
    },
  ];
}

export function publisherAuthorizationGrants(): readonly PermissionGrant[] {
  return [
    {
      resource: { type: 'page', id: 'rel-apps' },
      actions: [{ action: 'access' }],
    },
    {
      resource: { type: 'rel', id: 'rel.apps' },
      actions: [
        { action: 'create' },
        ...PUBLISHER_ACTIONS.map((action) => ({
          action: `${action}.related`,
        })),
      ],
    },
    {
      resource: { type: 'settings', id: 'rel.environments' },
      actions: [{ action: 'read' }],
    },
    {
      resource: { type: 'settings', id: 'enterpriseDeployment' },
      actions: [{ action: 'read' }, { action: 'operate' }],
    },
  ];
}

export function permissionsForSets(
  sets: readonly string[],
  userId: string,
): ReleasesPermissions {
  if (sets.some((key) => UNRESTRICTED_SETS.includes(key)))
    return allPermissions();

  const base = noPermissions();
  if (sets.includes(PUBLISHER_SET)) {
    const scopes: Record<BusinessKey, Scope> = { ...base.scopes };
    for (const action of PUBLISHER_ACTIONS)
      scopes[`rel.apps/${action}`] = { users: [userId] };
    scopes['rel.apps/create'] = 'all';
    return {
      scopes,
      settings: { ...base.settings, 'rel.environments/read': true },
      pages: { ...base.pages, 'rel-apps': true },
    };
  }
  if (!sets.includes(OBSERVER_SET)) return base;

  const scopes: Record<BusinessKey, Scope> = { ...base.scopes };
  for (const action of OBSERVER_ACTIONS)
    scopes[`rel.apps/${action}`] = { users: [userId] };
  return {
    scopes,
    settings: { ...base.settings, 'rel.environments/read': true },
    pages: { ...base.pages, 'rel-apps': true },
  };
}
