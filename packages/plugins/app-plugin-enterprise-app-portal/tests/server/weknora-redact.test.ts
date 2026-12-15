import { describe, expect, it } from 'vitest';

import {
  containsSecret,
  redactText,
  redactUnknown,
} from '../../server/services/weknora/redact.js';

describe('WeKnora redaction', () => {
  it('redacts bearer tokens, JWTs, and secret keys', () => {
    expect(
      redactText('authorization: Bearer super-secret-token-value'),
    ).toContain('[redacted]');
    expect(
      redactUnknown({
        password: 'hunter2',
        token: 'abc',
        nested: { refresh_token: 'r1' },
      }),
    ).toEqual({
      password: '[redacted]',
      token: '[redacted]',
      nested: { refresh_token: '[redacted]' },
    });
  });

  it('detects leaked secret values in serialized output', () => {
    expect(
      containsSecret({ summary: 'used wk-key-12345678' }, ['wk-key-12345678']),
    ).toBe(true);
    expect(containsSecret({ summary: 'ok' }, ['wk-key-12345678'])).toBe(false);
  });
});
