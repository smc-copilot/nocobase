import { encodeAuthorizationTitle } from '@nocobase/authorization/core';
import { definePermissionSet } from '@nocobase/authorization/permission-sets';
import { defineSeed } from '@nocobase/db';

import {
  observerEnterpriseDeploymentGrants,
  platformAdminEnterpriseDeploymentGrants,
  publisherEnterpriseDeploymentGrants,
} from '../../../server/lib/enterprise-deployment-permissions.js';
import {
  observerAuthorizationGrants,
  platformAdminAuthorizationGrants,
  publisherAuthorizationGrants,
} from '../../../server/lib/releases-permissions.js';

/**
 * Permission Sets for enterprise deployment. They are not assigned to
 * `member` or to `authenticated:*`. An administrator assigns them to users.
 */
const definitions = [
  definePermissionSet('platform-admin')
    .title('Platform administrator')
    .grant(
      ...platformAdminAuthorizationGrants(),
      ...platformAdminEnterpriseDeploymentGrants(),
    )
    .build(),
  definePermissionSet('publisher')
    .title('Publisher')
    .grant(
      ...publisherAuthorizationGrants(),
      ...publisherEnterpriseDeploymentGrants(),
    )
    .build(),
  definePermissionSet('observer')
    .title('Observer')
    .grant(
      ...observerAuthorizationGrants(),
      ...observerEnterpriseDeploymentGrants(),
    )
    .build(),
];

export default defineSeed({
  name: '202611300003_enterprise_deployment_permission_sets',
  transaction: true,
  async run(task) {
    const now = new Date();
    for (const definition of definitions) {
      if (
        await task.repository('authorizationPermissionSets').exists({
          filter: { key: definition.key },
        })
      ) {
        continue;
      }
      await task.query
        .insertInto('authorizationPermissionSets')
        .values({
          id: definition.key,
          key: definition.key,
          title: encodeAuthorizationTitle(definition.title),
          grants: JSON.stringify(definition.grants),
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    }
  },
});
