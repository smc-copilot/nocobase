import {
  authorizationToken,
  type AppAuthorization,
} from '@nocobase/app-plugin-authorization';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import { ServiceProvider } from '@nocobase/service-provider';

import {
  IDENTITY_CLIENT_RECONCILE_SETTINGS,
  IDENTITY_CLIENT_SECTION,
} from '../shared/access.js';

const manage = { name: 'manage', title: 'Change' } as const;

export function registerIdentityClientSettings(authz: AppAuthorization): void {
  authz.ui.sections.add({
    name: IDENTITY_CLIENT_SECTION,
    title: 'Enterprise identity',
    parent: 'administration',
  });
  authz.settings.add({
    id: IDENTITY_CLIENT_RECONCILE_SETTINGS,
    title: 'Enterprise identity reconcile',
    actions: [manage],
  });
  authz.ui.place(
    { type: 'settings', id: IDENTITY_CLIENT_RECONCILE_SETTINGS },
    { section: IDENTITY_CLIENT_SECTION },
  );
}

export class EnterpriseIdentityClientAuthorizationProvider extends ServiceProvider<AppPluginApplication> {
  public readonly name: string =
    '@nocobase/app-plugin-enterprise-identity-client/authorization';

  public override boot(): Promise<void> {
    const { container } = this.app;
    if (container.has(authorizationToken)) {
      registerIdentityClientSettings(container.resolve(authorizationToken));
    }
    return Promise.resolve();
  }
}
