import { apiClientToken, type ApiCall } from '@nocobase/app-client';
import {
  AuthenticationProvider,
  authenticationClientToken,
} from '@nocobase/app-plugin-authentication/client';
import {
  AuthorizationClient,
  authorizationClientToken,
  type AuthorizationSnapshot,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import EnterpriseDeploymentDetailPage from '../../client/pages/enterprise-deployment/detail-page.js';
import EnterpriseDeploymentsPage from '../../client/pages/enterprise-deployment/list-page.js';
import enUS from '../../client/locales/en-US.js';
import packageMetadata from '../../package.json' with { type: 'json' };

const getSession = vi.fn(async () => ({ data: null }));
let permissions: AuthorizationSnapshot;
const binding = {
  bindingId: 'bind-1',
  logicalAppId: 'meeting',
  environmentId: 'prod',
  releaseAppId: 'meeting-prod',
  hostScopeId: 'host-1',
  hubDeploymentId: 'hub-deploy-1',
  hubEnvironment: 'prod',
  status: 'active',
  lifecycleRevision: 3,
  updatedAt: '2026-11-30T00:00:00.000Z',
};
const succeededOperation = {
  operationId: 'op-1',
  type: 'deploy',
  state: 'succeeded',
  step: 'confirmed',
  attempt: 1,
  actorId: 'publisher-1',
  createdAt: '2026-11-30T00:00:00.000Z',
  externalRefs: {
    releaseId: 'rel-2',
    decisionId: 'decision-1',
    approverId: 'approver-1',
  },
  error: null,
};
let operations = [succeededOperation];

const api = vi.fn(({ method, path }: ApiCall) => {
  if (method === 'GET' && path === 'authorization/permissions') {
    return { data: permissions };
  }
  if (method === 'GET' && path === 'enterpriseDeployment/bindings') {
    return { data: [binding], meta: { total: 1, page: 1, pageSize: 50 } };
  }
  if (method === 'GET' && path === 'enterpriseDeployment/bindings/bind-1') {
    return { data: binding };
  }
  if (
    method === 'GET' &&
    path === 'enterpriseDeployment/bindings/bind-1/operations'
  ) {
    return { data: operations, meta: { total: 1, page: 1, pageSize: 20 } };
  }
  if (
    method === 'GET' &&
    path === 'enterpriseDeployment/bindings/bind-1/publishers'
  ) {
    return {
      data: [
        {
          assignmentId: 'assign-1',
          userId: 'publisher-1',
          role: 'publisher',
          grantedAt: '2026-11-30T00:00:00.000Z',
        },
      ],
      meta: { total: 1, page: 1, pageSize: 1 },
    };
  }
  if (
    method === 'POST' &&
    path === 'enterpriseDeployment/operations/op-1/reconcile'
  ) {
    return { data: { operationId: 'op-1', state: 'needsReview' } };
  }
  if (
    method === 'POST' &&
    path === 'enterpriseDeployment/operations/op-1/retry'
  ) {
    return { data: { operationId: 'op-2', state: 'pending' } };
  }
  return new Response(null, { status: 404 });
});

async function renderAt(route: string) {
  return renderWithApp(
    <AuthenticationProvider>
      <Routes>
        <Route
          path='/enterprise-deployments'
          element={<EnterpriseDeploymentsPage />}
        />
        <Route
          path='/enterprise-deployments/:bindingId'
          element={<EnterpriseDeploymentDetailPage />}
        />
      </Routes>
    </AuthenticationProvider>,
    {
      route,
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: enUS },
      fetch: answerApi(api),
      services: (app) => {
        app.container.instance(authenticationClientToken, { getSession });
        app.container.singleton(
          authorizationClientToken,
          (resolver) =>
            new AuthorizationClient(resolver.resolve(apiClientToken)),
        );
      },
    },
  );
}

describe('enterprise deployment pages', () => {
  beforeEach(() => {
    api.mockClear();
    operations = [
      {
        ...succeededOperation,
        externalRefs: { ...succeededOperation.externalRefs },
      },
    ];
    permissions = {
      unrestricted: false,
      permissions: [
        {
          resource: {
            type: 'enterpriseDeployment',
            id: 'enterpriseDeployment',
          },
          actions: ['view', 'operate', 'manage'],
        },
      ],
    };
  });

  it('lists a binding and filters it by runtime status and publisher', async () => {
    const user = userEvent.setup();
    await renderAt('/enterprise-deployments');
    const link = await screen.findByRole('link', { name: 'meeting' });
    const row = link.closest('tr') as HTMLElement;
    expect(within(row).getByText('Running')).toBeInTheDocument();
    expect(
      within(row).getByText('2026-11-30T00:00:00.000Z'),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Create binding' }),
    ).toBeInTheDocument();
    await user.type(
      screen.getByRole('textbox', { name: 'Publisher' }),
      'other',
    );
    expect(
      screen.getByText('No deployments match these filters.'),
    ).toBeInTheDocument();
    await user.clear(screen.getByRole('textbox', { name: 'Publisher' }));
    expect(
      await screen.findByRole('link', { name: 'meeting' }),
    ).toBeInTheDocument();
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Runtime status' }),
      'failed',
    );
    expect(
      screen.getByText('No deployments match these filters.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'meeting' }),
    ).not.toBeInTheDocument();
  });

  it('shows deploy only when the caller may operate', async () => {
    await renderAt('/enterprise-deployments/bind-1');
    expect(
      await screen.findByRole('button', { name: 'Deploy' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Hub application' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Environment' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Publisher assignment' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Operation timeline' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Runtime' }),
    ).toBeInTheDocument();
    expect(screen.getByText('op-1')).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'Approver' }),
    ).toBeInTheDocument();
    expect(screen.getByText('approver-1')).toBeInTheDocument();
    expect(
      screen.getByText('Hub deployment: hub-deploy-1'),
    ).toBeInTheDocument();
  });

  it('offers recovery only to an administrator and only for an unknown operation', async () => {
    const user = userEvent.setup();
    operations = [
      {
        ...succeededOperation,
        state: 'needsReview',
        step: 'needs-review',
        error: { reason: 'HOST_STATUS_UNKNOWN', retryable: false },
      },
    ];
    await renderAt('/enterprise-deployments/bind-1');
    const recover = await screen.findByRole('button', { name: 'Recover' });
    expect(
      screen.queryByRole('button', { name: 'Retry' }),
    ).not.toBeInTheDocument();
    await user.click(recover);
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'POST',
          path: 'enterpriseDeployment/operations/op-1/reconcile',
          json: { reason: 'manual recovery' },
        }),
      ),
    );
    expect(api).not.toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'enterpriseDeployment/operations/op-1/retry',
      }),
    );
  });

  it('offers retry only when the server marks the failure retryable', async () => {
    const user = userEvent.setup();
    operations = [
      {
        ...succeededOperation,
        state: 'failed',
        step: 'release',
        error: { reason: 'RELEASE_EXECUTION_FAILED', retryable: true },
      },
    ];
    await renderAt('/enterprise-deployments/bind-1');
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(
      screen.queryByRole('button', { name: 'Recover' }),
    ).not.toBeInTheDocument();
    await user.click(retry);
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'POST',
          path: 'enterpriseDeployment/operations/op-1/retry',
        }),
      ),
    );
  });

  it('hides deploy and assignment editing without operate or manage', async () => {
    permissions = {
      unrestricted: false,
      permissions: [
        {
          resource: {
            type: 'enterpriseDeployment',
            id: 'enterpriseDeployment',
          },
          actions: ['view'],
        },
      ],
    };
    const view = await renderAt('/enterprise-deployments/bind-1');
    expect(await screen.findByText('op-1')).toBeInTheDocument();
    await act(async () => {
      await view.app.container.resolve(authorizationClientToken).snapshot();
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Deploy' }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole('button', { name: 'Assign publisher' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Assignment details stay with platform administrators. The server still checks every request.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Recover' }),
    ).not.toBeInTheDocument();
  });
});
