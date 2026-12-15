import { describe, expect, it } from 'vitest';

import {
  compareExpectedVersion,
  extractNativeLoginToken,
  parseAdminUsers,
  parseAgentList,
  parseAuthMe,
  parseDefaultSettings,
  parseModelList,
  parseOrganizationList,
  parseSystemInfo,
  parseTenantCurrent,
  parseTenantMembers,
  parseTenantsAll,
} from '../../server/services/weknora/native-contracts.js';

const json = (
  body: unknown,
  status = 200,
  contentType = 'application/json',
) => ({
  status,
  headers: { 'content-type': contentType },
  body,
});

describe('WeKnora native v0.9.0 contracts (isolation)', () => {
  it('extracts a login token only from success:true and never from [redacted]', () => {
    expect(
      extractNativeLoginToken(200, {
        success: true,
        token: 'real-access-token',
      }),
    ).toBe('real-access-token');
    expect(
      extractNativeLoginToken(200, { token: 'real-access-token' }),
    ).toBeUndefined();
    expect(
      extractNativeLoginToken(200, { success: true, token: '[redacted]' }),
    ).toBeUndefined();
  });

  it('treats HTTP 200 HTML or empty bodies as protocol mismatches, not passes', () => {
    const html = parseTenantsAll(
      json('<html>ok</html>', 200, 'text/html; charset=utf-8'),
    );
    expect(html.ok).toBe(false);
    if (!html.ok) expect(html.reasonCode).toBe('RESPONSE_CONTRACT_MISMATCH');
    const empty = parseModelList(json(null));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.reasonCode).toBe('RESPONSE_CONTRACT_MISMATCH');
  });

  it('classifies 403 as access denied, not a capability pass', () => {
    const parsed = parseTenantsAll(json({ error: 'forbidden' }, 403));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reasonCode).toBe('ACCESS_DENIED');
  });

  it('accepts only the native envelopes for tenants, users, models, agents, orgs, and system info', () => {
    expect(
      parseTenantsAll(json({ success: true, data: { items: [] } })).ok,
    ).toBe(true);
    expect(parseTenantsAll(json({ data: [] })).ok).toBe(false);
    expect(parseAdminUsers(json({ users: [] })).ok).toBe(true);
    expect(parseAdminUsers(json({ success: true, data: [] })).ok).toBe(false);
    expect(parseModelList(json({ success: true, data: [] })).ok).toBe(true);
    expect(
      parseAgentList(json({ success: true, data: [{ id: 'agent-1' }] })).ok,
    ).toBe(true);
    expect(
      parseOrganizationList(
        json({ success: true, data: { organizations: [], total: 0 } }),
      ).ok,
    ).toBe(true);
    expect(parseOrganizationList(json({ success: true, data: [] })).ok).toBe(
      false,
    );
    expect(
      parseSystemInfo(json({ success: true, data: { version: 'v0.9.0' } })).ok,
    ).toBe(true);
    expect(parseSystemInfo(json({ version: 'v0.9.0' })).ok).toBe(false);
  });

  it('parses auth/me, current tenant, members, and default settings', () => {
    const me = parseAuthMe(
      json({
        success: true,
        data: {
          user: {
            id: 'admin-1',
            is_system_admin: true,
            can_access_all_tenants: true,
            role: 'admin',
          },
        },
      }),
    );
    expect(me.ok).toBe(true);
    if (me.ok) {
      expect(me.value.isSystemAdmin).toBe(true);
      expect(me.value.canAccessAllTenants).toBe(true);
    }
    expect(parseAuthMe(json({ data: { user: { id: 'x' } } })).ok).toBe(false);
    const current = parseTenantCurrent(
      json({ success: true, data: { id: 17 } }),
    );
    expect(current.ok).toBe(true);
    if (current.ok) expect(current.value.id).toBe(17);
    const members = parseTenantMembers(
      json({
        success: true,
        data: {
          members: [{ user_id: 'u1' }],
          total: 1,
          page: 1,
          page_size: 100,
        },
      }),
    );
    expect(members.ok).toBe(true);
    const settings = parseDefaultSettings(
      json({
        success: true,
        data: { chat_model_id: 'm1', utility_model_id: 'u1' },
      }),
    );
    expect(settings.ok).toBe(true);
    if (settings.ok) expect(settings.value.utility_model_id).toBe('u1');
  });

  it('does not treat missing or placeholder versions as a pass', () => {
    expect(compareExpectedVersion(undefined, 'v0.9.0')).toBe('unknown');
    expect(compareExpectedVersion('dev', 'v0.9.0')).toBe('unknown');
    expect(compareExpectedVersion('v0.9.0', 'v0.9.0')).toBe('passed');
    expect(compareExpectedVersion('v0.8.0', 'v0.9.0')).toBe('failed');
  });
});
