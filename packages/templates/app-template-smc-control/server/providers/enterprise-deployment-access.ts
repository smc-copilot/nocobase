/**
 * Who may call enterprise deployment. The plugin declares the resource and
 * leaves the roles to this application (`enterpriseDeploymentAccessToken`).
 *
 * | Permission Set           | What it holds                          |
 * | ------------------------ | -------------------------------------- |
 * | `root`, `platform-admin` | view, manage, and operate              |
 * | `publisher`              | view and operate, not manage           |
 * | anything else            | nothing                                |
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
import { ServiceProvider } from '@nocobase/service-provider';

import { permissionsForSets } from '../lib/enterprise-deployment-permissions.js';

export {
  PUBLISHER_SET,
  UNRESTRICTED_SETS,
  permissionsForSets,
  publisherEnterpriseDeploymentGrants,
} from '../lib/enterprise-deployment-permissions.js';

export default class EnterpriseDeploymentAccessProvider extends ServiceProvider<Application> {
  public readonly name: string = 'app/enterprise-deployment-access';

  public override register(): void {
    this.app.container.singleton(enterpriseDeploymentAccessToken, () => {
      const access: EnterpriseDeploymentAccess = {
        allows: async (userId, action) =>
          permissionsForSets(await this.setsOf(userId))[action],
      };
      return access;
    });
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
