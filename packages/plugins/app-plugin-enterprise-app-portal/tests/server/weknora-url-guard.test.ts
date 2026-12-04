import { describe, expect, it } from 'vitest';

import {
  assertWeKnoraApiBaseUrl,
  formatWeKnoraApiBaseUrl,
} from '../../server/services/weknora/url-guard.js';
import { assertOctopApiBaseUrl } from '../../server/services/octop-url-guard.js';
import { PRIVATE_LOOKUP, PUBLIC_LOOKUP } from '../helpers/harness.js';

const ALLOW = ['wk.example.com'];

describe('WeKnora API URL guard', () => {
  it('rejects userinfo, fragments, query strings, and http unless allowed', async () => {
    const cases = [
      'https://user:pass@wk.example.com/',
      'https://wk.example.com/api#token',
      'https://wk.example.com/?next=https://evil.test',
      'http://wk.example.com/',
      'javascript:alert(1)',
      '//wk.example.com/api',
    ];
    for (const raw of cases) {
      await expect(
        assertWeKnoraApiBaseUrl(raw, ALLOW, { lookup: PUBLIC_LOOKUP }),
      ).rejects.toMatchObject({ reason: 'WEKNORA_API_URL_NOT_ALLOWED' });
    }
  });

  it('rejects hosts off the WeKnora allowlist, private DNS, and denied ports', async () => {
    await expect(
      assertWeKnoraApiBaseUrl('https://evil.example.net/', ALLOW, {
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toMatchObject({ reason: 'WEKNORA_API_URL_NOT_ALLOWED' });
    await expect(
      assertWeKnoraApiBaseUrl('https://wk.example.com/', ALLOW, {
        lookup: PRIVATE_LOOKUP,
      }),
    ).rejects.toMatchObject({ reason: 'WEKNORA_API_URL_NOT_ALLOWED' });
    await expect(
      assertWeKnoraApiBaseUrl('https://wk.example.com:22/', ALLOW, {
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toMatchObject({ reason: 'WEKNORA_API_URL_NOT_ALLOWED' });
  });

  it('does not accept a host that is only on the Octop allowlist', async () => {
    await expect(
      assertWeKnoraApiBaseUrl(
        'https://octop.example.com/',
        ['wk.example.com'],
        {
          lookup: PUBLIC_LOOKUP,
        },
      ),
    ).rejects.toMatchObject({ reason: 'WEKNORA_API_URL_NOT_ALLOWED' });
    await expect(
      assertOctopApiBaseUrl('https://wk.example.com/', ['octop.example.com'], {
        lookup: PUBLIC_LOOKUP,
      }),
    ).rejects.toMatchObject({ reason: 'OCTOP_API_URL_NOT_ALLOWED' });
  });

  it('accepts an allowlisted HTTPS origin and intranet HTTP when opted in', async () => {
    const https = await assertWeKnoraApiBaseUrl(
      'https://wk.example.com:8088/api',
      ALLOW,
      { lookup: PUBLIC_LOOKUP },
    );
    expect(https.hostname).toBe('wk.example.com');
    expect(https.port).toBe('8088');
    const http = await assertWeKnoraApiBaseUrl(
      'http://wk.example.com:8088/',
      ALLOW,
      {
        lookup: PRIVATE_LOOKUP,
        allowHttp: true,
        allowPrivateDns: true,
      },
    );
    expect(http.protocol).toBe('http:');
  });

  it('strips trailing /api so the management client can append /api/v1', async () => {
    const url = await assertWeKnoraApiBaseUrl(
      'https://wk.example.com/api',
      ALLOW,
      { lookup: PUBLIC_LOOKUP },
    );
    expect(formatWeKnoraApiBaseUrl(url)).toBe('https://wk.example.com');
  });

  it('strips a single trailing /api/v1 and keeps distinct mount prefixes', async () => {
    const root = await assertWeKnoraApiBaseUrl(
      'https://wk.example.com/api/v1',
      ALLOW,
      { lookup: PUBLIC_LOOKUP },
    );
    const teamA = await assertWeKnoraApiBaseUrl(
      'https://wk.example.com/team-a/api/v1',
      ALLOW,
      { lookup: PUBLIC_LOOKUP },
    );
    const teamB = await assertWeKnoraApiBaseUrl(
      'https://wk.example.com/team-b',
      ALLOW,
      { lookup: PUBLIC_LOOKUP },
    );
    expect(formatWeKnoraApiBaseUrl(root)).toBe('https://wk.example.com');
    expect(formatWeKnoraApiBaseUrl(teamA)).toBe(
      'https://wk.example.com/team-a',
    );
    expect(formatWeKnoraApiBaseUrl(teamB)).toBe(
      'https://wk.example.com/team-b',
    );
  });
});
