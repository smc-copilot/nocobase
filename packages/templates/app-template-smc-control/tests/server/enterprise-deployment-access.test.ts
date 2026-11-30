import { describe, expect, it } from 'vitest';

import {
  observerEnterpriseDeploymentGrants,
  permissionsForSets,
  platformAdminEnterpriseDeploymentGrants,
  publisherEnterpriseDeploymentGrants,
} from '../../server/lib/enterprise-deployment-permissions.js';

describe('enterprise deployment permission mapping', () => {
  it('gives root and platform-admin every action', () => {
    expect(permissionsForSets(['root'])).toEqual({
      view: true,
      manage: true,
      operate: true,
    });
    expect(permissionsForSets(['platform-admin'])).toEqual({
      view: true,
      manage: true,
      operate: true,
    });
  });

  it('lets a publisher view and operate without manage', () => {
    expect(permissionsForSets(['publisher'])).toEqual({
      view: true,
      manage: false,
      operate: true,
    });
    expect(publisherEnterpriseDeploymentGrants()).toEqual([
      {
        resource: {
          type: 'enterpriseDeployment',
          id: 'enterpriseDeployment',
        },
        actions: [{ action: 'view' }, { action: 'operate' }],
      },
    ]);
  });

  it('lets an observer view without manage or operate', () => {
    expect(permissionsForSets(['observer'])).toEqual({
      view: true,
      manage: false,
      operate: false,
    });
    expect(observerEnterpriseDeploymentGrants()).toEqual([
      {
        resource: {
          type: 'enterpriseDeployment',
          id: 'enterpriseDeployment',
        },
        actions: [{ action: 'view' }],
      },
    ]);
  });

  it('keeps platform-admin grants on the named resource', () => {
    const grants = [
      ...platformAdminEnterpriseDeploymentGrants(),
      ...publisherEnterpriseDeploymentGrants(),
      ...observerEnterpriseDeploymentGrants(),
    ];
    expect(grants.every((grant) => grant.resource.id !== '*')).toBe(true);
  });

  it('denies other sets', () => {
    expect(permissionsForSets(['member'])).toEqual({
      view: false,
      manage: false,
      operate: false,
    });
  });
});
