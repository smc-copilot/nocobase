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

const RESOURCE_TYPE = 'enterpriseDeployment';
const RESOURCE_ID = 'enterpriseDeployment';

type EnterpriseDeploymentAction = 'view' | 'manage' | 'operate';

/**
 * A publisher may view and operate bindings. Creating a binding (`manage`)
 * stays with root and platform-admin.
 */
const PUBLISHER_ACTIONS: readonly EnterpriseDeploymentAction[] = [
  'view',
  'operate',
];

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
  const publisher = sets.includes(PUBLISHER_SET);
  const allowed = new Set<EnterpriseDeploymentAction>(
    publisher ? PUBLISHER_ACTIONS : [],
  );
  return {
    view: allowed.has('view'),
    manage: allowed.has('manage'),
    operate: allowed.has('operate'),
  };
}

export function publisherEnterpriseDeploymentGrants(): readonly PermissionGrant[] {
  return [
    {
      resource: { type: RESOURCE_TYPE, id: RESOURCE_ID },
      actions: PUBLISHER_ACTIONS.map((action) => ({ action })),
    },
  ];
}
