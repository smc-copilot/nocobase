import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import packageMetadata from '../../package.json' with { type: 'json' };
import enUS from '../../client/locales/en-US.js';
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
