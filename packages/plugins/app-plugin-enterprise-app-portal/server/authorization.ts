import {
  authorizationToken,
  type AppAuthorization,
} from '@nocobase/app-plugin-authorization';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import { ServiceProvider } from '@nocobase/service-provider';

import {
  PORTAL_SETTINGS_SECTION,
  SETTINGS_AGENT_GRANTS,
  SETTINGS_AUDIT,
  SETTINGS_CASDOOR,
  SETTINGS_CATALOG,
  SETTINGS_WEKNORA,
  type WeKnoraSettingsAction,
} from './config.js';

const WEKNORA_ACTION_TITLES: readonly {
  readonly name: WeKnoraSettingsAction;
  readonly title: string;
}[] = [
  { name: 'view', title: 'View WeKnora instances and capability checks' },
  {
    name: 'connectionConfig',
    title: 'Configure WeKnora management connections',
  },
  { name: 'accounts', title: 'Manage WeKnora account bindings' },
  { name: 'spaces', title: 'Manage WeKnora spaces and members' },
  { name: 'models', title: 'Manage WeKnora model configurations' },
  { name: 'agents', title: 'Manage WeKnora agents' },
  { name: 'sharing', title: 'Manage WeKnora sharing organizations' },
  { name: 'grantExecution', title: 'Execute WeKnora grant profiles' },
  { name: 'revoke', title: 'Revoke WeKnora managed relations' },
  { name: 'accountDisable', title: 'Disable or restore WeKnora accounts' },
  { name: 'taskRecovery', title: 'Recover WeKnora management tasks' },
  { name: 'audit', title: 'View WeKnora management audit events' },
];

export function registerPortalSettings(authz: AppAuthorization): void {
  authz.ui.sections.add({
    name: PORTAL_SETTINGS_SECTION,
    title: 'Enterprise app portal',
    parent: 'administration',
  });
  const items = [
    {
      id: SETTINGS_CATALOG,
      title: 'Application catalog',
      actions: [
        { name: 'read', title: 'View the application catalog' },
        { name: 'configure', title: 'Create or update catalog entries' },
      ],
    },
    {
      id: SETTINGS_CASDOOR,
      title: 'Casdoor application grants',
      actions: [
        { name: 'read', title: 'View Casdoor users, applications, and grants' },
        {
          name: 'configure',
          title: 'Grant or revoke Casdoor application access',
        },
      ],
    },
    {
      id: SETTINGS_AUDIT,
      title: 'Portal access audit',
      actions: [{ name: 'read', title: 'View portal access audit events' }],
    },
    {
      id: SETTINGS_AGENT_GRANTS,
      title: 'Octop agent grants',
      actions: [
        { name: 'read', title: 'View Octop agent grant state' },
        {
          name: 'configure',
          title: 'Configure Octop instances and create agent grants',
        },
      ],
    },
    {
      id: 'enterpriseAppPortal.memberResources',
      title: 'Employee resource initialization',
      actions: [
        { name: 'preview', title: 'Preview employee resource initialization' },
        { name: 'execute', title: 'Run employee resource initialization' },
        { name: 'issueModelKey', title: 'Issue an employee model key' },
        { name: 'issueSpaceKey', title: 'Issue a personal space key' },
      ],
    },
    {
      id: SETTINGS_WEKNORA,
      title: 'WeKnora resource management',
      actions: [...WEKNORA_ACTION_TITLES],
    },
  ] as const;
  for (const item of items) {
    authz.settings.add({ ...item, actions: [...item.actions] });
    authz.ui.place(
      { type: 'settings', id: item.id },
      { section: PORTAL_SETTINGS_SECTION },
    );
  }
}

export class EnterprisePortalAuthorizationProvider extends ServiceProvider<AppPluginApplication> {
  public readonly name: string =
    '@superice/app-plugin-enterprise-app-portal/authorization';

  public override boot(): Promise<void> {
    const { container } = this.app;
    if (container.has(authorizationToken)) {
      registerPortalSettings(container.resolve(authorizationToken));
    }
    return Promise.resolve();
  }
}
