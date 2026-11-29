import { describe, expect, it } from 'vitest';

import {
  permissionsForSets,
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

  it('denies other sets', () => {
    expect(permissionsForSets(['member'])).toEqual({
      view: false,
      manage: false,
      operate: false,
    });
  });
});
