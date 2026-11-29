import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';

import plugin from '../../client/plugin.js';
import { IdentityPage } from '../../client/pages/identity-page.js';
import { LoginPage } from '../../client/pages/login-page.js';
import routes from '../../client/routes.js';

const namespace = '@nocobase/app-plugin-enterprise-identity-client';

describe('@nocobase/app-plugin-enterprise-identity-client client', () => {
  it('registers a sign-in route and a personal identity page', () => {
    expect(routes).toHaveLength(2);
  });

  it('links sign-in to the identity client login API', async () => {
    await renderWithApp(<LoginPage />, {
      plugins: [plugin({ routes: false })],
      namespace,
    });
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/api/identityClient/login',
    );
  });

  it('shows the person binding from the current session', async () => {
    await renderWithApp(<IdentityPage />, {
      plugins: [plugin({ routes: false })],
      namespace,
      fetch: answerApi(() => ({
        data: {
          personId: 'person-1',
          deploymentId: 'dep-1',
          appId: 'app-1',
          status: 'active',
          personRevision: 3,
          membershipRevision: 4,
        },
      })),
    });
    expect(await screen.findByText('person-1')).toBeVisible();
    expect(screen.getByText('dep-1')).toBeVisible();
    expect(screen.getByText('3')).toBeVisible();
  });
});
