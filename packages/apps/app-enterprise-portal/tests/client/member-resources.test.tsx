import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import packageMetadata from '../../package.json' with { type: 'json' };
import enUS from '../../client/locales/en-US.js';
import { WeKnoraGatewayDialog } from '../../client/pages/settings/member-resources/weknora-gateway-dialog.js';
import { WeKnoraResourceDialog } from '../../client/pages/settings/member-resources/weknora-dialog.js';
import { NewApiResourceDialog } from '../../client/pages/settings/member-resources/new-api-dialog.js';
import {
  isNewApiIssueReceipt,
  onlySpaceKeyPending,
} from '../../client/pages/settings/member-resources/feedback.js';
import { normalizeGatewayEmployeeNo } from '../../client/pages/settings/member-resources/gateway-identity.js';

const copy = enUS.settings;
const app = {
  namespace: packageMetadata.name,
  namespaces: { [packageMetadata.name]: enUS },
};
const root = 'enterpriseAppPortal/memberResources/users/org/';
const alice = {
  casdoorUserId: 'org/alice',
  displayName: 'Alice',
  open: true,
  onOpenChange: () => undefined,
};
const empty = { chat: [], vision: [], embedding: [], rerank: [] };
const account = {
  email: 'alice@example.test',
  active: true,
  spaceId: '17',
  models: empty,
};

describe('employee resource dialogs', () => {
  it('shows the shared model in both tabs and marks the default for its own purpose only', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const shared = { id: 'a', name: 'shared-chat' };
    await renderWithApp(
      <WeKnoraResourceDialog {...alice} canChangeStatus={false} />,
      {
        ...app,
        fetch: answerApi(async ({ path, method }) => {
          calls.push(method + ' ' + path);
          return {
            data: {
              ...account,
              models: {
                ...empty,
                chat: [{ ...shared, isDefault: true }],
                vision: [shared],
              },
            },
          };
        }),
      },
    );
    expect(await screen.findByText(shared.name)).toBeVisible();
    expect(screen.getByText(copy.memberResourceDefault)).toBeVisible();
    expect(
      screen.getByRole('button', { name: copy.memberResourceDisable }),
    ).toBeDisabled();
    await user.click(
      screen.getByRole('tab', { name: copy.memberResourceModelVision + ' 1' }),
    );
    expect(screen.getByText(shared.name)).toBeVisible();
    expect(screen.queryByText(copy.memberResourceDefault)).toBeNull();
    expect(calls).toEqual(['GET ' + root + 'alice/weknora']);
  });

  it.each([
    ['WK_PLATFORM_KEY_INVALID', copy.memberResourcePlatformKey],
    ['WK_PLATFORM_KEY_UNAVAILABLE', copy.memberResourcePlatformKey],
    ['WK_ACCESS_DENIED', copy.memberResourceAccessDenied],
    ['TARGET_MISMATCH', copy.memberResourceSpaceUnverified],
    ['REMOTE_UNKNOWN', copy.memberResourceLoadFailed],
  ])(
    'does not turn %s into an empty list or block account actions',
    async (errorCode, message) => {
      const user = userEvent.setup();
      let reads = 0;
      await renderWithApp(
        <WeKnoraResourceDialog {...alice} canChangeStatus />,
        {
          ...app,
          fetch: answerApi(async () => ({
            data: ++reads === 1 ? { ...account, errorCode } : account,
          })),
        },
      );
      expect(await screen.findByText(message)).toBeVisible();
      expect(screen.getByDisplayValue(account.email)).toBeVisible();
      expect(
        screen.getByRole('button', { name: copy.memberResourceDisable }),
      ).toBeEnabled();
      expect(screen.queryByText(copy.memberResourceModelsEmpty)).toBeNull();
      expect(screen.queryByRole('tab')).toBeNull();
      await user.click(screen.getByRole('button', { name: copy.retry }));
      expect(
        await screen.findByText(copy.memberResourceModelsEmpty),
      ).toBeVisible();
      expect(reads).toBe(2);
    },
  );

  it('sends a confirmed account change only to the employee status endpoint', async () => {
    const user = userEvent.setup();
    const writes: unknown[] = [];
    await renderWithApp(<WeKnoraResourceDialog {...alice} canChangeStatus />, {
      ...app,
      fetch: answerApi(async ({ path, method, json }) => {
        if (method === 'POST') {
          writes.push({ path, json });
          return { data: { active: false } };
        }
        return {
          data: { ...account, errorCode: 'WK_PLATFORM_KEY_UNAVAILABLE' },
        };
      }),
    });
    await user.click(
      await screen.findByRole('button', { name: copy.memberResourceDisable }),
    );
    expect(writes).toEqual([]);
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: copy.memberResourceDisable,
      }),
    );
    expect(
      await screen.findByRole('button', { name: copy.memberResourceEnable }),
    ).toBeEnabled();
    expect(writes).toEqual([
      { path: root + 'alice/weknora/status', json: { active: false } },
    ]);
  });

  it('removes the previous employee immediately while loading the next one', async () => {
    let switchTo: (name: string) => void = () => undefined;
    let release: () => void = () => undefined;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    function Employee() {
      const [name, setName] = useState('alice');
      switchTo = setName;
      return (
        <WeKnoraResourceDialog
          {...alice}
          casdoorUserId={'org/' + name}
          displayName={name}
          canChangeStatus={false}
        />
      );
    }
    await renderWithApp(<Employee />, {
      ...app,
      fetch: answerApi(async ({ path }) => {
        if (path === root + 'alice/weknora') return { data: account };
        await waiting;
        return {
          data: { ...account, email: 'bob@example.test', spaceId: '18' },
        };
      }),
    });
    await screen.findByDisplayValue(account.email);
    await act(async () => switchTo('bob'));
    expect(screen.queryByDisplayValue(account.email)).toBeNull();
    expect(screen.queryByText(copy.memberResourceModelsEmpty)).toBeNull();
    expect(screen.getByText(copy.loading)).toBeVisible();
    await act(async () => release());
    expect(await screen.findByDisplayValue('bob@example.test')).toBeVisible();
  });

  it('labels cached token data, retries the right read and refuses an unmasked value', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    await renderWithApp(<NewApiResourceDialog {...alice} />, {
      ...app,
      fetch: answerApi(async ({ path, method }) => {
        calls.push(method + ' ' + path);
        return {
          data: {
            tokenName: 'alice',
            group: 'default',
            ...(calls.length === 1
              ? {
                  errorCode: 'REMOTE_UNKNOWN',
                  maskedKey: 'abc••••1234',
                  models: ['stored'],
                }
              : { maskedKey: 'unmasked-fixture', models: ['fresh'] }),
          },
        };
      }),
    });
    expect(await screen.findByText(copy.memberResourceSnapshot)).toBeVisible();
    expect(screen.getByDisplayValue('abc••••1234')).toBeVisible();
    expect(screen.getByText('stored')).toBeVisible();
    await user.click(screen.getByRole('button', { name: copy.retry }));
    expect(await screen.findByText('fresh')).toBeVisible();
    expect(screen.queryByText('stored')).toBeNull();
    expect(screen.queryByText(copy.memberResourceSnapshot)).toBeNull();
    expect(screen.queryByDisplayValue('unmasked-fixture')).toBeNull();
    expect(calls).toEqual(Array(2).fill('GET ' + root + 'alice/newApi'));
  });

  it('reserves the owner-only warning for all four verified purposes and defaults', () => {
    const steps = [
      { stepKey: 'OCTOP', state: 'SKIPPED' },
      { stepKey: 'CATALOG', state: 'SKIPPED' },
      { stepKey: 'WK_KEY', state: 'BLOCKED', errorCode: 'WAIT_OWNER' },
      ...[
        'WK_USER',
        'WK_SPACE',
        'KEY',
        'MODEL_CHAT',
        'MODEL_VISION',
        'MODEL_EMBEDDING',
        'MODEL_RERANK',
        'DEFAULTS',
      ].map((stepKey) => ({ stepKey, state: 'VERIFIED' })),
    ];
    expect(onlySpaceKeyPending({ status: 'PARTIAL', steps })).toBe(true);
    expect(
      onlySpaceKeyPending({ status: 'PARTIAL', steps: steps.slice(0, -1) }),
    ).toBe(false);
    expect(
      onlySpaceKeyPending({
        status: 'PARTIAL',
        steps: steps.map((s) =>
          s.stepKey === 'MODEL_CHAT' ? { ...s, state: 'BLOCKED' } : s,
        ),
      }),
    ).toBe(false);
    expect(onlySpaceKeyPending({ status: 'PARTIAL' })).toBe(false);
  });

  it('accepts only the independent NEW-API issue receipt', () => {
    expect(
      isNewApiIssueReceipt({
        state: 'VERIFIED',
        action: 'CREATE',
        gatewayId: 'new-api',
      }),
    ).toBe(true);
    expect(
      isNewApiIssueReceipt({
        status: 'PARTIAL',
        steps: [{ stepKey: 'KEY', state: 'VERIFIED' }],
      }),
    ).toBe(false);
  });

  it('trims gateway employee numbers and keeps the original case', () => {
    expect(normalizeGatewayEmployeeNo('  SMC-SZ-HR21079  ')).toBe(
      'SMC-SZ-HR21079',
    );
  });
});

const readySummary = {
  userState: 'USER_READY',
  businessKeyStored: true,
  modelState: 'MODELS_READY',
  confirmedDefaults: 4,
  libraryReady: true,
  needsReconfigure: false,
  lastAction: 'models',
  lastResult: 'CONFIRMED',
  requestId: 'admin-req-1',
  confirmedAt: '2026-12-24T03:00:00.000Z',
};
const ownBase = {
  id: 'kb-example-01',
  name: 'Personal docs',
  type: 'document',
  source: 'own' as const,
  writable: true,
};
const gatewayDialog = {
  open: true,
  casdoorUserId: 'org/alice',
  displayName: 'Alice',
  summary: readySummary,
  hasToken: false,
  configured: true,
  canExecute: false,
  canPreview: true,
  resourceFlagsReady: true,
  onOpenChange: () => undefined,
};

describe('weknora gateway dialog', () => {
  it('hides create when the business key is stored and lists own bases on open', async () => {
    const calls: { method: string; path: string; query?: unknown }[] = [];
    await renderWithApp(<WeKnoraGatewayDialog {...gatewayDialog} />, {
      ...app,
      fetch: answerApi(async ({ method, path, query }) => {
        calls.push({ method, path, query });
        return {
          data: {
            requestId: 'demo-list-01',
            code: 'OK',
            complete: true,
            scope: 'own',
            bases: [ownBase],
          },
        };
      }),
    });
    expect(
      screen.queryByRole('button', { name: copy.memberResourceGatewayEnsure }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', {
        name: copy.memberResourceGatewayRetrieveKey,
      }),
    ).toBeNull();
    expect(await screen.findByText(ownBase.name)).toBeVisible();
    expect(
      screen.getByText(copy.memberResourceGatewayTypeDocument),
    ).toBeVisible();
    expect(screen.getByText(copy.memberResourceGatewayWritable)).toBeVisible();
    expect(screen.queryByText(copy.memberResourceGatewayMcpOk)).toBeNull();
    expect(calls).toEqual([
      {
        method: 'GET',
        path: root + 'alice/weknora/knowledgeBases',
        query: undefined,
      },
    ]);
    expect(JSON.stringify(calls)).not.toContain('wkg_');
  });

  it('verifies MCP once, keeps reconfigure on the original POST, and hides reads without preview', async () => {
    const user = userEvent.setup();
    const calls: {
      method: string;
      path: string;
      query?: unknown;
      json?: unknown;
    }[] = [];
    await renderWithApp(
      <WeKnoraGatewayDialog {...gatewayDialog} canExecute hasToken />,
      {
        ...app,
        fetch: answerApi(async ({ method, path, query, json }) => {
          calls.push({ method, path, query, json });
          if (method === 'POST') {
            return { data: readySummary };
          }
          return {
            data: {
              requestId:
                query?.verify === '1' ? 'demo-verify-01' : 'demo-list-01',
              code: 'OK',
              complete: true,
              scope: 'own',
              bases: [ownBase],
              ...(query?.verify === '1'
                ? {
                    verification: {
                      status: 'PASSED',
                      stage: 'LIST_BASES',
                      protocolVersion: '2025-11-25',
                      checkedAt: '2026-12-24T03:20:18.000Z',
                      durationMs: 286,
                    },
                  }
                : {}),
            },
          };
        }),
      },
    );
    expect(await screen.findByText(ownBase.name)).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: copy.memberResourceGatewayVerify }),
    );
    expect(
      await screen.findByText(copy.memberResourceGatewayMcpOk),
    ).toBeVisible();
    expect(
      screen.getByText(
        copy.memberResourceGatewayOwnCount.replace('{{count}}', '1'),
      ),
    ).toBeVisible();
    expect(
      calls.filter((call) => call.path.endsWith('/knowledgeBases')),
    ).toHaveLength(2);
    expect(
      calls.filter(
        (call) =>
          call.path.endsWith('/knowledgeBases') && call.query?.verify === '1',
      ),
    ).toHaveLength(1);
    await user.click(
      screen.getByRole('button', { name: copy.memberResourceGatewayRemodel }),
    );
    await screen.findByRole('button', {
      name: copy.memberResourceGatewayRemodel,
    });
    const remodel = calls.find((call) => call.path.endsWith('/weknora/models'));
    expect(remodel).toMatchObject({ method: 'POST', json: {} });
    expect(screen.queryByText(copy.memberResourceGatewayMcpOk)).toBeNull();
  });

  it('shows retrieve-key and need-model hints without calling MCP', async () => {
    const calls: string[] = [];
    await renderWithApp(
      <WeKnoraGatewayDialog
        {...gatewayDialog}
        summary={{
          ...readySummary,
          businessKeyStored: false,
          modelState: 'MODELS_READY',
        }}
        canExecute
      />,
      {
        ...app,
        fetch: answerApi(async ({ path }) => {
          calls.push(path);
          return { data: {} };
        }),
      },
    );
    expect(
      screen.getByRole('button', {
        name: copy.memberResourceGatewayRetrieveKey,
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: copy.memberResourceGatewayVerify }),
    ).toBeDisabled();
    expect(
      screen.getByText(copy.memberResourceGatewayVerifyNeedKey),
    ).toBeVisible();
    expect(calls).toEqual([]);
  });

  it('does not treat an auth failure as an empty library or a session expiry', async () => {
    const user = userEvent.setup();
    await renderWithApp(<WeKnoraGatewayDialog {...gatewayDialog} />, {
      ...app,
      fetch: answerApi(async ({ query }) => ({
        data:
          query?.verify === '1'
            ? {
                requestId: 'demo-init-02',
                code: 'MCP_AUTH_REJECTED',
                complete: false,
                verification: {
                  status: 'FAILED',
                  stage: 'INITIALIZE',
                  checkedAt: '2026-12-24T03:20:18.000Z',
                  durationMs: 91,
                },
              }
            : {
                requestId: 'demo-list-01',
                code: 'OK',
                complete: true,
                scope: 'own',
                bases: [ownBase],
              },
      })),
    });
    expect(await screen.findByText(ownBase.name)).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: copy.memberResourceGatewayVerify }),
    );
    expect(
      await screen.findByText(copy.memberResourceGatewayMcpAuthFailed),
    ).toBeVisible();
    expect(
      screen.getAllByText(copy.memberResourceGatewayMcpAuthFailed),
    ).toHaveLength(1);
    expect(screen.getByText(copy.memberResourceGatewayAuthHint)).toBeVisible();
    expect(screen.queryByText(ownBase.name)).toBeNull();
    expect(screen.queryByText(copy.memberResourceGatewayOwnEmpty)).toBeNull();
  });

  it('keeps verify disabled until models are ready and hides create while flags load', async () => {
    const calls: string[] = [];
    const { rerender } = await renderWithApp(
      <WeKnoraGatewayDialog
        {...gatewayDialog}
        resourceFlagsReady={false}
        summary={undefined}
      />,
      {
        ...app,
        fetch: answerApi(async ({ path }) => {
          calls.push(path);
          return { data: {} };
        }),
      },
    );
    expect(
      screen.queryByRole('button', { name: copy.memberResourceGatewayEnsure }),
    ).toBeNull();
    expect(calls).toEqual([]);
    rerender(
      <WeKnoraGatewayDialog
        {...gatewayDialog}
        summary={{
          ...readySummary,
          modelState: 'USER_READY',
        }}
      />,
    );
    expect(
      screen.getByRole('button', { name: copy.memberResourceGatewayVerify }),
    ).toBeDisabled();
    expect(
      screen.getByText(copy.memberResourceGatewayVerifyNeedModels),
    ).toBeVisible();
    expect(calls).toEqual([]);
  });

  it('shows a partial verification without a green passed badge', async () => {
    const user = userEvent.setup();
    await renderWithApp(<WeKnoraGatewayDialog {...gatewayDialog} />, {
      ...app,
      fetch: answerApi(async ({ query }) => ({
        data:
          query?.verify === '1'
            ? {
                requestId: 'partial-01',
                code: 'SCOPE_INCOMPLETE',
                complete: false,
                scope: 'own',
                bases: [ownBase],
                verification: {
                  status: 'PARTIAL',
                  stage: 'LIST_BASES',
                  protocolVersion: '2025-11-25',
                  checkedAt: '2026-12-24T03:20:18.000Z',
                  durationMs: 120,
                },
              }
            : {
                requestId: 'demo-list-01',
                code: 'OK',
                complete: true,
                scope: 'own',
                bases: [ownBase],
              },
      })),
    });
    expect(await screen.findByText(ownBase.name)).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: copy.memberResourceGatewayVerify }),
    );
    expect(
      await screen.findByText(copy.memberResourceGatewayMcpPartial),
    ).toBeVisible();
    expect(screen.getByText(copy.memberResourceGatewayReverify)).toBeVisible();
    expect(screen.queryByText(copy.memberResourceGatewayMcpOk)).toBeNull();
    expect(screen.getByText(ownBase.name)).toBeVisible();
  });

  it('hides verify and the table when preview is missing', async () => {
    const calls: string[] = [];
    await renderWithApp(
      <WeKnoraGatewayDialog {...gatewayDialog} canPreview={false} />,
      {
        ...app,
        fetch: answerApi(async ({ path }) => {
          calls.push(path);
          return { data: {} };
        }),
      },
    );
    expect(
      screen.queryByRole('button', { name: copy.memberResourceGatewayVerify }),
    ).toBeNull();
    expect(screen.queryByText(copy.memberResourceGatewayOwnBases)).toBeNull();
    expect(calls).toEqual([]);
  });
});
