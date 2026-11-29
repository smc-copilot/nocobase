import {
  defineClientPlugin,
  type AppClientPluginFactory,
} from '@nocobase/app-client/plugins';

import locales from './locales/index.js';
import routes from './routes.js';

/** Registers the Identity Center console. An application lists this factory in its client plugins. */
const identityHub: AppClientPluginFactory = defineClientPlugin({
  packageName: '@nocobase/app-plugin-identity-hub',
  locales,
  routes,
});

export default identityHub;
