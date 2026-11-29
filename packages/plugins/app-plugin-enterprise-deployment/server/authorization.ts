import {
  authorizationToken,
  type AppAuthorization,
} from '@nocobase/app-plugin-authorization';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import { ResourceItems } from '@nocobase/authorization/core';
import { ServiceProvider } from '@nocobase/service-provider';

import {
  ENTERPRISE_DEPLOYMENT_ACTIONS,
  RESOURCE_ID,
  RESOURCE_TYPE,
} from './model.js';

export {
  ENTERPRISE_DEPLOYMENT_ACTIONS,
  RESOURCE_ID,
  RESOURCE_TYPE,
} from './model.js';

const SECTION = 'enterprise-deployment';

/**
 * Registers the `enterpriseDeployment` resource. The application decides which
 * permission sets hold view, manage, and operate.
 */
export function registerEnterpriseDeploymentResource(
  authz: AppAuthorization,
): void {
  authz.ui.sections.add({
    name: SECTION,
    title: 'Enterprise deployment',
    parent: 'business',
  });
  const items = new ResourceItems();
  items.add({
    id: RESOURCE_ID,
    title: 'Enterprise deployment',
    description:
      'Bindings and operations for a logical application in an environment.',
    actions: ENTERPRISE_DEPLOYMENT_ACTIONS.map((name) => ({
      name,
      title: name,
    })),
  });
  authz.resourceTypes.add({ type: RESOURCE_TYPE, items });
  authz.ui.place(
    { type: RESOURCE_TYPE, id: RESOURCE_ID },
    { section: SECTION },
  );
}

export class EnterpriseDeploymentAuthorizationProvider extends ServiceProvider<AppPluginApplication> {
  public readonly name: string =
    '@nocobase/app-plugin-enterprise-deployment/authorization';

  public override boot(): Promise<void> {
    const { container } = this.app;
    if (container.has(authorizationToken)) {
      registerEnterpriseDeploymentResource(
        container.resolve(authorizationToken),
      );
    }
    return Promise.resolve();
  }
}
