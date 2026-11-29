import { IDENTITY_HUB_NAMESPACE } from '../../namespace.js';
import { useHubClient, useHubResource } from '../../hooks/use-hub.js';
import { blankToNull, maskSubject } from '../../lib/subject.js';
import { ChoiceField, TextField } from '../../components/fields.js';
import { FormDialog } from '../../components/form-dialog.js';
import { RecordStatus } from '../../components/record-status.js';
import { ErrorText, ResourceTable } from '../../components/resource-table.js';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '../../components/ui/alert.js';
import { Button } from '../../components/ui/button.js';
import type {
  BrokerAccount,
  PersonIdentity,
} from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo, useState } from 'react';

import { usePersonOutlet } from './context.js';

export default function PersonIdentitiesPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const client = useHubClient();
  const { detail, reload, canManage, canManageIdentities } = usePersonOutlet();
  const providers = useHubResource('broker-providers', (hub) =>
    hub.listProviders({ page: 1, pageSize: 100 }),
  );
  const brokers = (providers.data?.items ?? []).filter(
    (provider) => provider.providerType === 'casdoor' && provider.enabled,
  );
  const [linking, setLinking] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [brokerId, setBrokerId] = useState('');
  const [accountEmail, setAccountEmail] = useState('');
  const [accountUsername, setAccountUsername] = useState('');
  const [account, setAccount] = useState<BrokerAccount>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [providerId, setProviderId] = useState('');
  const [subject, setSubject] = useState('');
  const [issuer, setIssuer] = useState('');
  const [externalId, setExternalId] = useState('');
  const columns = useMemo<ColumnDef<PersonIdentity, unknown>[]>(
    () => [
      { accessorKey: 'providerId', header: t('identities.provider') },
      {
        id: 'subject',
        header: t('identities.subject'),
        cell: ({ row }) =>
          maskSubject(row.original.subject, canManageIdentities),
      },
      {
        id: 'status',
        header: t('common.status'),
        cell: ({ row }) => (
          <RecordStatus
            status={row.original.status}
            label={t(`status.${row.original.status}`)}
          />
        ),
      },
      ...(canManageIdentities
        ? [
            {
              id: 'actions',
              header: t('common.actions'),
              cell: ({ row }: { row: { original: PersonIdentity } }) => (
                <Button
                  size='sm'
                  variant='outline'
                  disabled={busy || row.original.status === 'unlinked'}
                  onClick={() => {
                    setBusy(true);
                    setError(undefined);
                    void client
                      .unlinkIdentity({
                        providerId: row.original.providerId,
                        identityId: row.original.identityId,
                      })
                      .then(() => {
                        reload();
                      })
                      .catch((cause: unknown) => {
                        setError(cause);
                      })
                      .finally(() => {
                        setBusy(false);
                      });
                  }}
                >
                  {t('identities.unlink')}
                </Button>
              ),
            } satisfies ColumnDef<PersonIdentity, unknown>,
          ]
        : []),
    ],
    [busy, canManageIdentities, client, reload, t],
  );
  return (
    <section className='space-y-4'>
      <p className='text-sm text-muted-foreground'>{t('identities.masked')}</p>
      {canManage || canManageIdentities ? (
        <div className='flex flex-wrap gap-2'>
          {canManage ? (
            <Button
              onClick={() => {
                setBrokerId(brokers[0]?.providerId ?? '');
                setAccountEmail(detail.person.email ?? '');
                setAccountUsername(detail.person.username ?? '');
                setInviting(true);
              }}
            >
              {t('broker.invite')}
            </Button>
          ) : null}
          {canManageIdentities ? (
            <Button
              variant='outline'
              onClick={() => {
                setLinking(true);
              }}
            >
              {t('identities.link')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {account ? (
        <Alert>
          <AlertTitle>
            {t('broker.accountReady', {
              outcome: t(`broker.outcomes.${account.outcome}`),
            })}
          </AlertTitle>
          <AlertDescription>
            <span className='font-mono'>
              {maskSubject(account.brokerSubject, canManageIdentities)}
            </span>
            {canManage ? (
              <span className='mt-2 block'>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    setError(undefined);
                    const action =
                      account.status === 'disabled'
                        ? client.enableBrokerAccount(account.mappingId)
                        : client.disableBrokerAccount(account.mappingId);
                    void action
                      .then((next) => {
                        setAccount({
                          ...account,
                          ...next,
                          outcome: account.outcome,
                        });
                      })
                      .catch((cause: unknown) => {
                        setError(cause);
                      })
                      .finally(() => {
                        setBusy(false);
                      });
                  }}
                >
                  {account.status === 'disabled'
                    ? t('broker.enable')
                    : t('broker.disable')}
                </Button>
              </span>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      <ErrorText error={error} />
      <ResourceTable
        rows={detail.identities}
        columns={columns}
        empty={t('common.empty')}
      />
      <FormDialog
        open={linking}
        title={t('identities.link')}
        submitLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setLinking(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          try {
            await client.linkIdentity({
              personId: detail.person.personId,
              providerId: providerId.trim(),
              subject: subject.trim(),
              issuer: blankToNull(issuer),
              externalId: blankToNull(externalId),
            });
            setLinking(false);
            setProviderId('');
            setSubject('');
            setIssuer('');
            setExternalId('');
            reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='link-provider'
          label={t('identities.provider')}
          value={providerId}
          required
          onChange={setProviderId}
        />
        <TextField
          id='link-subject'
          label={t('identities.subject')}
          value={subject}
          required
          onChange={setSubject}
        />
        <TextField
          id='link-issuer'
          label={t('identities.issuer')}
          value={issuer}
          onChange={setIssuer}
        />
        <TextField
          id='link-external'
          label={t('identities.externalId')}
          value={externalId}
          onChange={setExternalId}
        />
      </FormDialog>
      <FormDialog
        open={inviting}
        title={t('broker.invite')}
        description={t('broker.inviteHelp')}
        submitLabel={t('broker.invite')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setInviting(false);
        }}
        onSubmit={async () => {
          if (!brokerId) {
            throw new Error(t('broker.noBroker'));
          }
          setBusy(true);
          try {
            const created = await client.createBrokerAccount(
              detail.person.personId,
              {
                brokerId,
                email: blankToNull(accountEmail),
                username: blankToNull(accountUsername),
              },
            );
            setAccount(created);
            setInviting(false);
            reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        {brokers.length === 0 ? (
          <p className='text-sm text-muted-foreground'>
            {t('broker.noBroker')}
          </p>
        ) : (
          <ChoiceField
            label={t('broker.broker')}
            value={brokerId}
            options={brokers.map((provider) => ({
              value: provider.providerId,
              label: provider.displayName,
            }))}
            onChange={setBrokerId}
          />
        )}
        <TextField
          id='broker-email'
          label={t('common.email')}
          value={accountEmail}
          onChange={setAccountEmail}
        />
        <TextField
          id='broker-username'
          label={t('broker.username')}
          value={accountUsername}
          onChange={setAccountUsername}
        />
      </FormDialog>
    </section>
  );
}
