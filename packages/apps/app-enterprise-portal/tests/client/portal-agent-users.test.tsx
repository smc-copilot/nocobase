import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import packageMetadata from '../../package.json' with { type: 'json' };
import enUS from '../../client/locales/en-US.js';
import PortalAgentUsersPage from '../../client/pages/settings/portal-agent-users.js';
import {
  agentGrantUsersPath,
  filterAgentGrantUsers,
  formatDepartments,
  type AgentGrantUser,
} from '../../client/pages/settings/portal-agent-users-model.js';

const copy = enUS.settings;

const alice: AgentGrantUser = {
  id: 'org/alice',
  appCode: 'octop-a',
  appName: 'Octop A',
  name: 'alice',
  displayName: 'Alice',
  email: 'alice@example.com',
  groups: ['smartcore/JP_Dept'],
  accountExists: false,
  octopUserId: null,
  disabled: false,
  syncedAt: null,
  experts: [],
};

const bob: AgentGrantUser = {
  id: 'org/bob',
  appCode: 'octop-b',
  appName: 'Octop B',
  name: 'bob',
  displayName: 'Bob',
  email: 'bob@example.com',
  groups: ['smartcore/HR'],
  accountExists: true,
  octopUserId: '22',
  disabled: false,
  syncedAt: '2026-11-21T08:00:00.000Z',
  experts: [
    {
      agentId: 'agt-1',
      publishedExpertId: 'tpl-9',
      name: 'Helper',
      state: 'running',
      bootstrapPending: false,
    },
  ],
};

describe('agent grant user filters', () => {
  it('strips the Casdoor owner prefix and filters instance, department, sync and search', () => {
    expect(formatDepartments(['smartcore/JP_Dept', 'HR'])).toBe('JP_Dept, HR');
    expect(formatDepartments(undefined)).toBe('—');
    expect(formatDepartments([])).toBe('—');
    const rows = [alice, bob];
    expect(
      filterAgentGrantUsers(rows, {
        appCode: 'octop-a',
        departments: [],
        sync: 'all',
        query: '',
      }).map((row) => row.id),
    ).toEqual(['org/alice']);
    expect(
      filterAgentGrantUsers(rows, {
        appCode: '__all__',
        departments: ['smartcore/HR'],
        sync: 'all',
        query: '',
      }).map((row) => row.displayName),
    ).toEqual(['Bob']);
    expect(
      filterAgentGrantUsers(rows, {
        appCode: '__all__',
        departments: ['smartcore/JP_Dept', 'smartcore/HR'],
        sync: 'all',
        query: '',
      }).map((row) => row.displayName),
    ).toEqual(['Alice', 'Bob']);
    expect(
      filterAgentGrantUsers(rows, {
        appCode: '__all__',
        departments: [],
        sync: 'unsynced',
        query: 'alice',
      }).map((row) => row.name),
    ).toEqual(['alice']);
    expect(
      filterAgentGrantUsers(rows, {
        appCode: '__all__',
        departments: [],
        sync: 'synced',
        query: 'alice',
      }),
    ).toEqual([]);
  });
});

describe('agent user management page', () => {
  it('lists aggregated rows, filters them, and submits the shared install body', async () => {
    const user = userEvent.setup();
    const calls: { method: string; path: string; json?: unknown }[] = [];
    let aliceIssued = false;
    await renderWithApp(<PortalAgentUsersPage />, {
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: enUS },
      fetch: answerApi(async ({ method, path, json }) => {
        calls.push({ method, path, json });
        if (path === 'authorization/permissions') {
          return { data: { unrestricted: true, permissions: [] } };
        }
        if (path === 'enterpriseAppPortal/memberResources/users') {
          return {
            data: {
              [alice.id]: {
                weknora: 'registered',
                newApi: aliceIssued ? 'issued' : 'unregistered',
              },
              [bob.id]: { weknora: 'unregistered', newApi: 'issued' },
            },
            meta: { gatewayConfigured: false },
          };
        }
        if (path === agentGrantUsersPath()) {
          return {
            data: [
              {
                appCode: alice.appCode,
                appName: alice.appName,
                casdoorUserId: alice.id,
                username: alice.name,
                displayName: alice.displayName,
                email: alice.email,
                groups: alice.groups,
                accountExists: false,
                octopUserId: null,
                disabled: false,
                syncedAt: null,
                experts: [],
              },
              {
                appCode: bob.appCode,
                appName: bob.appName,
                casdoorUserId: bob.id,
                username: bob.name,
                displayName: bob.displayName,
                email: bob.email,
                groups: bob.groups,
                accountExists: true,
                octopUserId: bob.octopUserId,
                disabled: false,
                syncedAt: bob.syncedAt,
                experts: bob.experts,
              },
            ],
          };
        }
        if (path === 'enterpriseAppPortal/agentGrants/applications') {
          return {
            data: [
              {
                appCode: 'octop-a',
                name: 'Octop A',
                appType: 'octop',
                casdoorAppKey: 'OctopA',
                agentGrantsEnabled: true,
                apiBaseUrlConfigured: true,
                apiAuthMode: 'bearer_env',
              },
              {
                appCode: 'octop-b',
                name: 'Octop B',
                appType: 'octop',
                casdoorAppKey: 'OctopB',
                agentGrantsEnabled: true,
                apiBaseUrlConfigured: true,
                apiAuthMode: 'bearer_env',
              },
              {
                appCode: 'octop-off',
                name: 'Octop Off',
                appType: 'octop',
                casdoorAppKey: 'OctopOff',
                agentGrantsEnabled: false,
                apiBaseUrlConfigured: false,
                apiAuthMode: null,
              },
            ],
          };
        }
        if (path.endsWith('/templates')) {
          return {
            data: [
              {
                id: 'tpl-1',
                name: 'Published Helper',
                description: 'A published expert',
                creatorUsername: 'admin',
                updatedAt: '2026-11-21T00:00:00.000Z',
              },
            ],
          };
        }
        if (path.endsWith('/createOptions')) {
          return {
            data: {
              roles: [
                {
                  id: 'admin',
                  name: 'Administrator',
                  systemRole: 'admin',
                  permissions: ['experts'],
                  maxAgents: 99,
                  tokenQuota: null,
                  workspaceRootDir: null,
                  allowedBackendTypes: ['docker'],
                },
                {
                  id: 'user',
                  name: 'User',
                  systemRole: 'user',
                  permissions: ['experts'],
                  maxAgents: 1,
                  tokenQuota: null,
                  workspaceRootDir: null,
                  allowedBackendTypes: ['docker'],
                },
              ],
              ldapConfigured: true,
              allowedBackendTypes: ['docker'],
              expertTemplateSource: 'published',
            },
          };
        }
        if (method === 'POST' && path.endsWith('/newApi/issue')) {
          aliceIssued = true;
          return {
            data: {
              state: 'VERIFIED',
              action: 'CREATE',
              gatewayId: 'new-api',
            },
          };
        }
        if (method === 'POST' && path.endsWith('/grants')) {
          return {
            data: {
              id: 'op-1',
              status: 'BOOTSTRAP_PENDING',
              operationMode: 'CREATE_USER_AND_INSTALL',
              selectedExpertCount: 1,
              completedExpertCount: 1,
              failedExpertCount: 0,
              skippedExpertCount: 0,
              bootstrapStatus: 'pending',
              agentId: 'agt-new',
              publishedExpertId: 'tpl-1',
              octopUserId: '30',
              errorCode: null,
              errorMessage: null,
            },
          };
        }
        return new Response(null, { status: 404 });
      }),
      services: (app) => {
        app.container.singleton(
          authorizationClientToken,
          (resolver) =>
            new AuthorizationClient(resolver.resolve(apiClientToken)),
        );
      },
    });

    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.getByText('JP_Dept')).toBeInTheDocument();
    expect(screen.getByText('HR')).toBeInTheDocument();
    expect(screen.getByText('octop-a')).toBeInTheDocument();
    expect(screen.getByText('octop-b')).toBeInTheDocument();
    expect(screen.queryByText('Octop Off')).not.toBeInTheDocument();
    expect(screen.getByText('Employees 2')).toBeInTheDocument();
    const aliceRow = within(screen.getByRole('row', { name: /Alice/ }));
    const bobRow = within(screen.getByRole('row', { name: /Bob/ }));
    const gatewayOpen = { name: copy.memberResourceGatewayOpen };
    const octopMcp = { name: copy.memberResourceOctopMcp };
    const token = { name: copy.memberResourceNewApi };
    const createModel = { name: copy.memberResourceCreateNewApi };
    expect(await aliceRow.findByRole('button', gatewayOpen)).toBeEnabled();
    expect(await aliceRow.findByRole('button', octopMcp)).toBeDisabled();
    expect(
      aliceRow.queryByRole('button', {
        name: copy.memberResourceNativeKnowledge,
      }),
    ).toBeNull();
    expect(aliceRow.queryByRole('button', token)).toBeNull();
    expect(await aliceRow.findByRole('button', createModel)).toBeEnabled();
    expect(await bobRow.findByRole('button', gatewayOpen)).toBeEnabled();
    expect(await bobRow.findByRole('button', octopMcp)).toBeDisabled();
    expect(await bobRow.findByRole('button', token)).toBeEnabled();
    expect(
      bobRow.queryByRole('button', {
        name: copy.memberResourceNativeKnowledge,
      }),
    ).toBeNull();
    expect(bobRow.queryByRole('button', createModel)).toBeNull();

    await user.click(await aliceRow.findByRole('button', gatewayOpen));
    expect(
      await screen.findByText(copy.memberResourceGatewayUnconfigured),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: copy.memberResourceGatewayEnsure }),
    ).toBeDisabled();
    await user.keyboard('{Escape}');

    await user.click(await aliceRow.findByRole('button', createModel));
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.method === 'POST' &&
            call.path ===
              'enterpriseAppPortal/memberResources/users/org/alice/newApi/issue',
        ),
      ).toBe(true),
    );
    expect(
      calls.find(
        (call) => call.method === 'POST' && call.path.endsWith('/newApi/issue'),
      )?.json,
    ).toEqual({});
    await waitFor(() =>
      expect(aliceRow.getByRole('button', token)).toBeEnabled(),
    );
    expect(aliceRow.queryByRole('button', createModel)).toBeNull();

    const initialize = screen.getByRole('button', {
      name: copy.portalAgentUsersInitialize,
    });
    expect(initialize).toBeDisabled();

    await user.click(screen.getByText('Alice'));
    expect(
      screen.getByRole('button', { name: copy.portalAgentUsersInitialize }),
    ).toBeEnabled();
    expect(
      screen.getAllByText(copy.portalAgentGrantsUnsynced).length,
    ).toBeGreaterThan(0);

    await user.click(screen.getByText('Bob'));
    expect(
      screen.getByRole('button', {
        name: copy.portalAgentGrantsInstallExperts,
      }),
    ).toBeEnabled();

    await user.click(
      screen.getByRole('button', { name: copy.portalAgentUsersSyncUnsynced }),
    );
    expect(screen.queryByText('Bob')).not.toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
    await user.click(screen.getByText('Alice'));
    expect(
      screen.getByRole('button', { name: copy.portalAgentUsersInitialize }),
    ).toBeEnabled();

    await user.click(
      screen.getByRole('button', { name: copy.portalAgentUsersSyncSynced }),
    );
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    await user.click(screen.getByText('Bob'));
    expect(
      screen.getByRole('button', {
        name: copy.portalAgentGrantsInstallExperts,
      }),
    ).toBeEnabled();

    await user.click(
      screen.getByRole('button', { name: copy.portalAgentUsersSyncAll }),
    );
    await user.click(
      screen.getByRole('combobox', { name: copy.portalAgentUsersInstance }),
    );
    await user.click(await screen.findByRole('option', { name: 'Octop B' }));
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();

    await user.click(
      screen.getByRole('combobox', { name: copy.portalAgentUsersInstance }),
    );
    await user.click(
      await screen.findByRole('option', {
        name: copy.portalAgentUsersInstanceAll,
      }),
    );
    await user.click(
      screen.getByRole('button', { name: copy.portalAgentUsersDepartment }),
    );
    await user.click(
      await screen.findByRole('menuitemcheckbox', { name: 'JP_Dept' }),
    );
    expect(
      screen.getByRole('button', {
        name: copy.portalAgentUsersDepartment,
      }),
    ).toHaveTextContent(
      copy.portalAgentUsersDepartmentSelected.replace('{{count}}', '1'),
    );
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.queryByText('Bob')).not.toBeInTheDocument();

    await user.click(
      await screen.findByRole('menuitemcheckbox', { name: 'HR' }),
    );
    expect(
      screen.getByRole('button', {
        name: copy.portalAgentUsersDepartment,
      }),
    ).toHaveTextContent(
      copy.portalAgentUsersDepartmentSelected.replace('{{count}}', '2'),
    );
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();

    await user.click(
      await screen.findByRole('menuitem', {
        name: copy.portalAgentUsersDepartmentClear,
      }),
    );
    expect(
      screen.getByRole('button', {
        name: copy.portalAgentUsersDepartment,
      }),
    ).toHaveTextContent(copy.portalAgentUsersDepartmentAll);
    const search = screen.getByRole('textbox', {
      name: copy.portalAgentUsersSearch,
    });
    await user.type(search, 'bob@example.com');
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    await user.clear(search);

    await user.click(screen.getByText('Alice'));
    await user.click(
      screen.getByRole('button', { name: copy.portalAgentUsersInitialize }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(copy.portalAgentGrantsCreateTitle);
    expect(dialog).toHaveTextContent('alice');
    await user.click(await screen.findByText('Published Helper'));
    const submit = screen.getByRole('button', {
      name: copy.portalAgentGrantsSubmit,
    });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);

    await waitFor(() =>
      expect(
        calls.filter(
          (call) => call.method === 'POST' && call.path.endsWith('/grants'),
        ),
      ).toHaveLength(1),
    );
    const grants = calls.filter(
      (call) => call.method === 'POST' && call.path.endsWith('/grants'),
    );
    expect(grants[0]?.path).toBe(
      'enterpriseAppPortal/agentGrants/applications/octop-a/grants',
    );
    expect(grants[0]?.json).toMatchObject({
      casdoorUserId: 'org/alice',
      role: 'user',
      directory: true,
      expertTemplateIds: ['tpl-1'],
      defaultExpertTemplateId: null,
    });
    expect(grants[0]?.json).not.toHaveProperty('password');
    expect(grants[0]?.json).not.toHaveProperty('username');
    expect(
      await screen.findByRole('button', {
        name: copy.portalAgentGrantsReconcile,
      }),
    ).toBeVisible();
  });

  it('pushes octop-mcp only for the clicked instance row', async () => {
    const user = userEvent.setup();
    const calls: { method: string; path: string; json?: unknown }[] = [];
    const rowA = {
      ...bob,
      id: 'org/carol',
      name: 'carol',
      displayName: 'Carol',
      appCode: 'octop-a',
      appName: 'Octop A',
      octopUserId: '99170',
    };
    const rowB = {
      ...rowA,
      appCode: 'octop-b',
      appName: 'Octop B',
      octopUserId: '99171',
    };
    await renderWithApp(<PortalAgentUsersPage />, {
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: enUS },
      fetch: answerApi(async ({ method, path, json }) => {
        calls.push({ method, path, json });
        if (path === 'authorization/permissions') {
          return { data: { unrestricted: true, permissions: [] } };
        }
        if (path === 'enterpriseAppPortal/memberResources/users') {
          return {
            data: {
              [rowA.id]: {
                weknora: 'unregistered',
                newApi: 'issued',
                weknoraGateway: {
                  businessKeyStored: true,
                  modelState: 'MODELS_READY',
                },
              },
            },
            meta: { gatewayConfigured: true },
          };
        }
        if (path === agentGrantUsersPath()) {
          return {
            data: [rowA, rowB].map((row) => ({
              appCode: row.appCode,
              appName: row.appName,
              casdoorUserId: row.id,
              username: row.name,
              displayName: row.displayName,
              email: row.email,
              groups: row.groups,
              accountExists: row.accountExists,
              octopUserId: row.octopUserId,
              disabled: row.disabled,
              syncedAt: row.syncedAt,
              experts: row.experts,
            })),
          };
        }
        if (path === 'enterpriseAppPortal/agentGrants/applications') {
          return {
            data: [
              {
                appCode: 'octop-a',
                name: 'Octop A',
                appType: 'octop',
                casdoorAppKey: 'OctopA',
                agentGrantsEnabled: true,
                apiBaseUrlConfigured: true,
                apiAuthMode: 'bearer_env',
              },
              {
                appCode: 'octop-b',
                name: 'Octop B',
                appType: 'octop',
                casdoorAppKey: 'OctopB',
                agentGrantsEnabled: true,
                apiBaseUrlConfigured: true,
                apiAuthMode: 'bearer_env',
              },
            ],
          };
        }
        if (method === 'POST' && path.endsWith('/configureWeKnoraMcp')) {
          return {
            data: {
              appCode: 'octop-b',
              appName: 'Octop B',
              locator: rowB.id,
              octopUserId: '99171',
              username: 'carol',
              url: 'https://gateway.test/mcp',
              displayName: '知识库',
              enabled: true,
            },
          };
        }
        return new Response(null, { status: 404 });
      }),
      services: (app) => {
        app.container.singleton(
          authorizationClientToken,
          (resolver) =>
            new AuthorizationClient(resolver.resolve(apiClientToken)),
        );
      },
    });

    const rows = await screen.findAllByRole('row', { name: /Carol/ });
    expect(rows).toHaveLength(2);
    const second = within(rows[1]!);
    await user.click(await second.findByRole('button', { name: 'octop-mcp' }));
    await waitFor(() =>
      expect(
        calls.filter(
          (call) =>
            call.method === 'POST' &&
            call.path.endsWith('/configureWeKnoraMcp'),
        ),
      ).toHaveLength(1),
    );
    const pushed = calls.find(
      (call) =>
        call.method === 'POST' && call.path.endsWith('/configureWeKnoraMcp'),
    );
    expect(pushed?.path).toBe(
      'enterpriseAppPortal/agentGrants/applications/octop-b/employees/org/carol/configureWeKnoraMcp',
    );
    expect(pushed?.json).toEqual({ expectedOctopUserId: '99171' });
    expect(
      calls.some(
        (call) => call.path.includes('/octop-a/') && call.method === 'POST',
      ),
    ).toBe(false);
  });
});
