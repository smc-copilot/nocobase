/**
 * Maps permission-set keys to enterprise deployment actions. Kept free of
 * plugin provider imports so this file can be unit-tested on its own.
 * The resource id matches `enterpriseDeployment` in the plugin.
 */
import type { PermissionGrant } from '@nocobase/authorization/core';

/** Permission Sets whose holders may view, manage, and operate every binding. */
export const UNRESTRICTED_SETS: readonly string[] = ['root', 'platform-admin'];

/** The Permission Set of someone who ships applications. */
export const PUBLISHER_SET = 'publisher';

/** The Permission Set of someone who may only view assigned bindings. */
export const OBSERVER_SET = 'observer';

const RESOURCE_TYPE = 'enterpriseDeployment';
const RESOURCE_ID = 'enterpriseDeployment';

type EnterpriseDeploymentAction = 'view' | 'manage' | 'operate';

const ALL_ACTIONS: readonly EnterpriseDeploymentAction[] = [
  'view',
  'manage',
  'operate',
];

/**
 * A publisher may view and operate bindings they are assigned to. Creating a
 * binding (`manage`) stays with root and platform-admin.
 */
const PUBLISHER_ACTIONS: readonly EnterpriseDeploymentAction[] = [
  'view',
  'operate',
];

const OBSERVER_ACTIONS: readonly EnterpriseDeploymentAction[] = ['view'];

export interface EnterpriseDeploymentPermission {
  readonly view: boolean;
  readonly manage: boolean;
  readonly operate: boolean;
}

export function permissionsForSets(
  sets: readonly string[],
): EnterpriseDeploymentPermission {
  if (sets.some((key) => UNRESTRICTED_SETS.includes(key))) {
    return {
      view: true,
      manage: true,
      operate: true,
    };
  }
  if (sets.includes(PUBLISHER_SET)) {
    return actionsOf(PUBLISHER_ACTIONS);
  }
  if (sets.includes(OBSERVER_SET)) {
    return actionsOf(OBSERVER_ACTIONS);
  }
  return actionsOf([]);
}

function actionsOf(
  actions: readonly EnterpriseDeploymentAction[],
): EnterpriseDeploymentPermission {
  const allowed = new Set(actions);
  return {
    view: allowed.has('view'),
    manage: allowed.has('manage'),
    operate: allowed.has('operate'),
  };
}

function resourceGrant(
  actions: readonly EnterpriseDeploymentAction[],
): PermissionGrant {
  return {
    resource: { type: RESOURCE_TYPE, id: RESOURCE_ID },
    actions: actions.map((action) => ({ action })),
  };
}

export function platformAdminEnterpriseDeploymentGrants(): readonly PermissionGrant[] {
  return [resourceGrant(ALL_ACTIONS)];
}

export function publisherEnterpriseDeploymentGrants(): readonly PermissionGrant[] {
  return [resourceGrant(PUBLISHER_ACTIONS)];
}

export function observerEnterpriseDeploymentGrants(): readonly PermissionGrant[] {
  return [resourceGrant(OBSERVER_ACTIONS)];
}
