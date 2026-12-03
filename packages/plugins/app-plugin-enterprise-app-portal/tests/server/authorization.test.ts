import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { createAppAuthorization } from '@nocobase/app-plugin-authorization/server';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import { ServiceContainer } from '@nocobase/service-provider';
import { describe, expect, it } from 'vitest';

import { EnterprisePortalAuthorizationProvider } from '../../server/authorization.js';
import {
  PORTAL_SETTINGS_SECTION,
  SETTINGS_AGENT_GRANTS,
  SETTINGS_AUDIT,
  SETTINGS_CASDOOR,
  SETTINGS_CATALOG,
  SETTINGS_WEKNORA,
  WEKNORA_SETTINGS_ACTIONS,
} from '../../server/config.js';

describe('portal authz.settings registration', () => {
  it('registers catalog and audit settings under administration', async () => {
    const authz = createAppAuthorization({});
    const container = new ServiceContainer();
    container.instance(authorizationToken, authz);
    await new EnterprisePortalAuthorizationProvider({
      container,
    } as AppPluginApplication).boot();
    expect(authz.ui.sections.get(PORTAL_SETTINGS_SECTION)).toMatchObject({
      parent: 'administration',
    });
    expect(
      authz.resourceTypes
        .get('settings')
        .items?.get(SETTINGS_CATALOG)
        ?.actions.map((entry) => entry.name),
    ).toEqual(['read', 'configure']);
    expect(
      authz.resourceTypes
        .get('settings')
        .items?.get(SETTINGS_AUDIT)
        ?.actions.map((entry) => entry.name),
    ).toEqual(['read']);
    expect(
      authz.resourceTypes
        .get('settings')
        .items?.get(SETTINGS_CASDOOR)
        ?.actions.map((entry) => entry.name),
    ).toEqual(['read', 'configure']);
    expect(
      authz.resourceTypes
        .get('settings')
        .items?.get(SETTINGS_AGENT_GRANTS)
        ?.actions.map((entry) => entry.name),
    ).toEqual(['read', 'configure']);
    expect(
      authz.resourceTypes
        .get('settings')
        .items?.get(SETTINGS_WEKNORA)
        ?.actions.map((entry) => entry.name),
    ).toEqual([...WEKNORA_SETTINGS_ACTIONS]);
  });

  it('does not rename existing settings ids', () => {
    expect(SETTINGS_CATALOG).toBe('enterpriseAppPortal.catalog');
    expect(SETTINGS_CASDOOR).toBe('enterpriseAppPortal.casdoor');
    expect(SETTINGS_AUDIT).toBe('enterpriseAppPortal.audit');
    expect(SETTINGS_AGENT_GRANTS).toBe('enterpriseAppPortal.agentGrants');
    expect(SETTINGS_WEKNORA).toBe('enterpriseAppPortal.weknora');
  });

  it('does not plant authenticated:* or grant WeKnora actions by default', async () => {
    const authz = createAppAuthorization({});
    const container = new ServiceContainer();
    container.instance(authorizationToken, authz);
    await new EnterprisePortalAuthorizationProvider({
      container,
    } as AppPluginApplication).boot();
    const weknora = authz.resourceTypes
      .get('settings')
      .items?.get(SETTINGS_WEKNORA);
    expect(weknora?.id).toBe(SETTINGS_WEKNORA);
    expect(weknora?.actions?.map((entry) => entry.name)).toEqual([
      ...WEKNORA_SETTINGS_ACTIONS,
    ]);
    expect(weknora?.actions?.some((entry) => entry.name === '*')).toBe(false);
    expect(WEKNORA_SETTINGS_ACTIONS).not.toContain('*');
  });
});
