/**
 * Who may call enterprise deployment. The plugin declares the resource and
 * leaves the roles to this application (`enterpriseDeploymentAccessToken`).
 *
 * | Permission Set           | Target binding | view | manage | operate |
 * | ------------------------ | -------------- | ---- | ------ | ------- |
 * | `root`, `platform-admin` | any            | yes  | yes    | yes     |
 * | `publisher`              | assigned       | yes  | no     | yes     |
 * | `observer`               | assigned       | yes  | no     | no      |
 * | anything else            | any            | no   | no     | no      |
 *
 * Publisher and observer also need a non-revoked row on the target binding.
 * An assignment whose role is `observer` is view-only even for a publisher set.
 * Each call reads the table again, so a revocation denies the next request.
 */
import {
  enterpriseDeploymentAccessToken,
  type EnterpriseDeploymentAccess,
} from '@nocobase/app-plugin-enterprise-deployment/server/tokens';
import {
  authorizationToken,
  type AppAuthorization,
} from '@nocobase/app-plugin-authorization';
import type { Application } from '@nocobase/app-server/application';
import type { AuthorizationIdentity } from '@nocobase/authorization/core';
import { databaseManagerToken, type DatabaseConnection } from '@nocobase/db';
import { ServiceProvider } from '@nocobase/service-provider';

import {
  activeAssignmentRole,
  activeBindingIds,
} from '../lib/binding-publishers.js';
import {
  OBSERVER_SET,
  PUBLISHER_SET,
  UNRESTRICTED_SETS,
  permissionsForSets,
} from '../lib/enterprise-deployment-permissions.js';

export {
  OBSERVER_SET,
  PUBLISHER_SET,
  UNRESTRICTED_SETS,
  observerEnterpriseDeploymentGrants,
  permissionsForSets,
  platformAdminEnterpriseDeploymentGrants,
  publisherEnterpriseDeploymentGrants,
} from '../lib/enterprise-deployment-permissions.js';

export default class EnterpriseDeploymentAccessProvider extends ServiceProvider<Application> {
  public readonly name: string = 'app/enterprise-deployment-access';

  public override register(): void {
    this.app.container.singleton(enterpriseDeploymentAccessToken, () => {
      const access: EnterpriseDeploymentAccess = {
        allows: async ({ userId, action, bindingId }) => {
          const sets = await this.setsOf(userId);
          const ceiling = permissionsForSets(sets);
          if (!ceiling[action]) return false;
          if (sets.some((key) => UNRESTRICTED_SETS.includes(key))) return true;
          if (!bindingId) return true;
          const connection = this.connection();
          if (!connection) return false;
          const role = await activeAssignmentRole(
            connection,
            userId,
            bindingId,
          );
          if (!role) return false;
          if (action === 'view') return true;
          return action === 'operate' && role === 'publisher';
        },
        visibleBindingIds: async (userId) => {
          const sets = await this.setsOf(userId);
          if (sets.some((key) => UNRESTRICTED_SETS.includes(key))) return 'all';
          if (!sets.includes(PUBLISHER_SET) && !sets.includes(OBSERVER_SET)) {
            return [];
          }
          const connection = this.connection();
          if (!connection) return [];
          return activeBindingIds(connection, userId);
        },
      };
      return access;
    });
  }

  private connection(): DatabaseConnection | null {
    if (!this.app.container.has(databaseManagerToken)) return null;
    return this.app.container.resolve(databaseManagerToken).connection();
  }

  private async setsOf(userId: string): Promise<readonly string[]> {
    const identity: AuthorizationIdentity = {
      principal: { type: 'user', id: userId },
    };
    const authz: AppAuthorization =
      this.app.container.resolve(authorizationToken);
    const sets = await authz.permissionSets.getEffective({
      principal: identity.principal,
    });
    return sets.map((set: { key: string }) => set.key);
  }
}
