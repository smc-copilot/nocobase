import {
  resolveAppClientContributions,
  type AppClientRegisteredRoute,
} from '@nocobase/app-client/plugins';
import { describe, expect, it } from 'vitest';

import identityHub from '../../client/plugin.js';
import {
  ADMISSION_DECISIONS_ROUTE_ID,
  APP_DETAIL_ROUTE_ID,
  APPS_ROUTE_ID,
  AUDIT_ROUTE_ID,
  ASSIGNMENTS_ROUTE_ID,
  CONFLICTS_ROUTE_ID,
  MEMBERSHIPS_ROUTE_ID,
  POLICIES_ROUTE_ID,
  ROLES_ROUTE_ID,
  ORGANIZATIONS_ROUTE_ID,
  PERSON_AUDIT_ROUTE_ID,
  PERSON_BASICS_ROUTE_ID,
  PERSON_IDENTITIES_ROUTE_ID,
  PERSON_MEMBERSHIPS_ROUTE_ID,
  PERSONS_ROUTE_ID,
  PROVIDERS_ROUTE_ID,
  maskSubject,
} from '../../client/index.js';

const flatten = (
  routes: readonly AppClientRegisteredRoute[],
): AppClientRegisteredRoute[] =>
  routes.flatMap((route) => [route, ...flatten(route.children ?? [])]);

describe('@nocobase/app-plugin-identity-hub client', () => {
  it('registers the Identity Hub console routes with settings grants', () => {
    const registration = identityHub();
    expect(registration.packageName).toBe('@nocobase/app-plugin-identity-hub');
    const routes = flatten(
      resolveAppClientContributions([
        {
          packageName: registration.packageName,
          source: 'plugin',
          routes: registration.routes,
        },
      ]).routes,
    );
    const byId = new Map(routes.map((route) => [route.id, route]));
    expect(byId.get(PERSONS_ROUTE_ID)).toMatchObject({
      path: '/persons',
      auth: 'required',
      authz: {
        resource: { type: 'settings', id: 'identityHub.persons' },
        action: 'read',
      },
    });
    expect(byId.get(PERSON_BASICS_ROUTE_ID)?.path).toBe(
      '/persons/:personId/basics',
    );
    expect(byId.get(PERSON_IDENTITIES_ROUTE_ID)?.authz).toMatchObject({
      resource: { id: 'identityHub.persons' },
    });
    expect(byId.get(PERSON_MEMBERSHIPS_ROUTE_ID)?.path).toBe(
      '/persons/:personId/memberships',
    );
    expect(byId.get(PERSON_AUDIT_ROUTE_ID)?.path).toBe(
      '/persons/:personId/audit',
    );
    expect(byId.get(PROVIDERS_ROUTE_ID)?.path).toBe('/providers');
    expect(byId.get(ORGANIZATIONS_ROUTE_ID)?.authz).toMatchObject({
      resource: { type: 'settings', id: 'identityHub.organizations' },
      action: 'read',
    });
    expect(byId.get(APPS_ROUTE_ID)?.path).toBe('/apps');
    expect(byId.get(APP_DETAIL_ROUTE_ID)?.path).toBe('/apps/:appId');
    expect(byId.get(MEMBERSHIPS_ROUTE_ID)?.authz).toMatchObject({
      resource: { id: 'identityHub.memberships' },
    });
    expect(byId.get(ROLES_ROUTE_ID)?.authz).toMatchObject({
      resource: { id: 'identityHub.roles' },
    });
    expect(byId.get(ASSIGNMENTS_ROUTE_ID)?.path).toBe('/assignments');
    expect(byId.get(POLICIES_ROUTE_ID)?.authz).toMatchObject({
      resource: { id: 'identityHub.policies' },
    });
    expect(byId.get(ADMISSION_DECISIONS_ROUTE_ID)).toMatchObject({
      path: '/admission-decisions',
      auth: 'required',
      authz: {
        resource: { type: 'settings', id: 'identityHub.admission' },
        action: 'read',
      },
    });
    expect(byId.get(AUDIT_ROUTE_ID)?.authz).toMatchObject({
      resource: { id: 'identityHub.audit' },
    });
    expect(byId.get(CONFLICTS_ROUTE_ID)?.authz).toMatchObject({
      resource: { id: 'identityHub.conflicts' },
    });
    expect(
      routes.filter((route) => route.navigation).map((route) => route.path),
    ).toEqual([
      '/persons',
      '/providers',
      '/organizations',
      '/apps',
      '/memberships',
      '/roles',
      '/assignments',
      '/policies',
      '/admission-decisions',
      '/audit',
      '/conflicts',
    ]);
  });

  it('masks an identity subject unless the viewer may manage identities', () => {
    expect(maskSubject('organization/alice', false)).toBe('••••lice');
    expect(maskSubject('abcd', false)).toBe('abcd');
    expect(maskSubject('organization/alice', true)).toBe('organization/alice');
  });
});
