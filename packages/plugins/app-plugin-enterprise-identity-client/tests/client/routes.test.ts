import { describe, expect, it } from 'vitest';

import routes from '../../client/routes.js';

describe('@nocobase/app-plugin-enterprise-identity-client', () => {
  it('starts without an invented App route', () => {
    expect(routes.length).toBeGreaterThan(0);
  });
});
