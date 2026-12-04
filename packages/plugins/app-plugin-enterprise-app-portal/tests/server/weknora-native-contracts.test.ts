import { describe, expect, it } from 'vitest';

import {
  compareExpectedVersion,
  extractNativeLoginToken,
  parseAdminUsers,
  parseAgentList,
  parseModelList,
  parseOrganizationList,
  parseSystemInfo,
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

  it('does not treat missing or placeholder versions as a pass', () => {
    expect(compareExpectedVersion(undefined, 'v0.9.0')).toBe('unknown');
    expect(compareExpectedVersion('dev', 'v0.9.0')).toBe('unknown');
    expect(compareExpectedVersion('v0.9.0', 'v0.9.0')).toBe('passed');
    expect(compareExpectedVersion('v0.8.0', 'v0.9.0')).toBe('failed');
  });
});
