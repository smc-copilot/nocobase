import {
  defineAppRoutes,
  definePersonalSettingsRoutes,
  PERSONAL_SETTINGS_CATEGORIES,
  type AppClientRouteContribution,
} from '@nocobase/app-client/plugins';

/** Sign-in entry. The link performs a full navigation to the API login route. */
export const loginRoutes: AppClientRouteContribution = defineAppRoutes([
  {
    name: 'enterpriseIdentityLogin',
    path: '/identity/login',
    auth: 'optional',
    navigation: {
      title: 'login.title',
      order: 900,
    },
    componentLoader: () => import('./pages/login-page.js'),
  },
]);

/** Personal settings › Account › Enterprise identity (`/me/identity`). */
export const personalRoutes: AppClientRouteContribution =
  definePersonalSettingsRoutes([
    {
      parent: PERSONAL_SETTINGS_CATEGORIES.account,
      name: 'enterpriseIdentity',
      path: '/identity',
      navigation: {
        title: 'identity.title',
        description: 'identity.description',
        order: 220,
      },
      breadcrumb: { title: 'identity.title' },
      componentLoader: () => import('./pages/identity-page.js'),
    },
  ]);

const routes: readonly AppClientRouteContribution[] = [
  loginRoutes,
  personalRoutes,
];

export default routes;
