import {
  defineClientPlugin,
  type AppClientPluginFactory,
} from '@nocobase/app-client/plugins';

import locales from './locales/index.js';
import serviceProviders from './providers/index.js';
import routes from './routes.js';

export interface EnterpriseIdentityClientClientOptions {
  /** `false` leaves the sign-in and binding pages unregistered. Defaults to `true`. */
  readonly routes?: boolean;
}

const enterpriseIdentityClient: AppClientPluginFactory<EnterpriseIdentityClientClientOptions> =
  defineClientPlugin<EnterpriseIdentityClientClientOptions>({
    packageName: '@nocobase/app-plugin-enterprise-identity-client',
    locales,
    serviceProviders,
    routes: (options) => (options.routes === false ? [] : routes),
  });

export default enterpriseIdentityClient;
