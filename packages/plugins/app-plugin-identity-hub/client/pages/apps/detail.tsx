import { IDENTITY_HUB_NAMESPACE } from '../../namespace.js';
import {
  useHubClient,
  useHubManage,
  useHubResource,
} from '../../hooks/use-hub.js';
import { blankToNull } from '../../lib/subject.js';
import { PageContainer } from '../../components/page-container.js';
import { PageHeader } from '../../components/page-header.js';
import { ChoiceField, TextField } from '../../components/fields.js';
import { Label } from '../../components/ui/label.js';
import { Textarea } from '../../components/ui/textarea.js';
import { FormDialog } from '../../components/form-dialog.js';
import { RecordStatus } from '../../components/record-status.js';
import {
  ErrorText,
  LoadingText,
  ResourceTable,
} from '../../components/resource-table.js';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '../../components/ui/alert.js';
import { Button } from '../../components/ui/button.js';
import {
  RECORD_STATUSES,
  type HubDeployment,
  type RecordStatus as Status,
  type RegisteredOidcClient,
} from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo, useState } from 'react';
import { useParams } from 'react-router';

export default function AppDetailPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const { appId = '' } = useParams();
  const client = useHubClient();
  const canManage = useHubManage('identityHub.apps');
  const app = useHubResource(`app:${appId}`, (hub) => hub.getApp(appId));
  const deployments = useHubResource(`deployments:${appId}`, (hub) =>
    hub.listDeployments(appId, { page: 1, pageSize: 50 }),
  );
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<HubDeployment>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [apiKey, setApiKey] = useState<string>();
  const [registered, setRegistered] = useState<RegisteredOidcClient>();
  const [registering, setRegistering] = useState<HubDeployment>();
  const [brokerId, setBrokerId] = useState('');
  const [redirects, setRedirects] = useState('');
  const [postLogout, setPostLogout] = useState('');
  const providers = useHubResource('deployment-brokers', (hub) =>
    hub.listProviders({ page: 1, pageSize: 100 }),
  );
  const brokers = useMemo(
    () =>
      (providers.data?.items ?? []).filter(
        (provider) => provider.providerType === 'casdoor' && provider.enabled,
      ),
    [providers.data],
  );
  const [environment, setEnvironment] = useState('');
  const [origin, setOrigin] = useState('');
  const [status, setStatus] = useState<Status>('active');
  const columns = useMemo<ColumnDef<HubDeployment, unknown>[]>(
    () => [
      { accessorKey: 'environment', header: t('apps.environment') },
      {
        id: 'origin',
        header: t('apps.origin'),
        cell: ({ row }) => row.original.publicOrigin ?? '—',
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
      ...(canManage
        ? [
            {
              id: 'actions',
              header: t('common.actions'),
              cell: ({ row }: { row: { original: HubDeployment } }) => (
                <div className='flex flex-wrap gap-1'>
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={() => {
                      setEditing(row.original);
                      setEnvironment(row.original.environment);
                      setOrigin(row.original.publicOrigin ?? '');
                      setStatus(row.original.status);
                    }}
                  >
                    {t('common.edit')}
                  </Button>
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={busy}
                    onClick={() => {
                      setRegistering(row.original);
                      setBrokerId(brokers[0]?.providerId ?? '');
                      setRedirects(row.original.redirectUris.join('\n'));
                      setPostLogout(
                        row.original.postLogoutRedirectUris.join('\n'),
                      );
                      setError(undefined);
                    }}
                  >
                    {t('broker.registerClient')}
                  </Button>
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      setError(undefined);
                      void client
                        .rotateDeploymentKey(row.original.deploymentId)
                        .then((result) => {
                          setApiKey(result.apiKey);
                        })
                        .catch((cause: unknown) => {
                          setError(cause);
                        })
                        .finally(() => {
                          setBusy(false);
                        });
                    }}
                  >
                    {t('apps.rotateKey')}
                  </Button>
                </div>
              ),
            } satisfies ColumnDef<HubDeployment, unknown>,
          ]
        : []),
    ],
    [brokers, busy, canManage, client, t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={app.data?.displayName ?? t('apps.detail')}
        description={app.data?.packageName ?? t('apps.description')}
        actions={
          canManage ? (
            <Button
              onClick={() => {
                setEnvironment('');
                setOrigin('');
                setStatus('active');
                setCreating(true);
              }}
            >
              {t('apps.createDeployment')}
            </Button>
          ) : null
        }
      />
      {app.loading || deployments.loading ? (
        <LoadingText>{t('common.loading')}</LoadingText>
      ) : null}
      <ErrorText error={app.error ?? deployments.error ?? error} />
      {apiKey ? (
        <Alert>
          <AlertTitle>{t('apps.rotateKey')}</AlertTitle>
          <AlertDescription>
            {t('apps.keyOnce')}
            <span className='mt-2 block font-mono break-all'>{apiKey}</span>
          </AlertDescription>
        </Alert>
      ) : null}
      {registered ? (
        <Alert>
          <AlertTitle>{t('broker.registerClient')}</AlertTitle>
          <AlertDescription>
            {t('broker.secretOnce')}
            <span className='mt-2 block font-mono break-all'>
              {t('broker.clientId')}: {registered.clientId}
            </span>
            <span className='mt-2 block font-mono break-all'>
              {registered.clientSecret}
            </span>
            <span className='mt-2 block font-mono break-all'>
              {t('broker.secretRef')}: {registered.clientSecretRef}
            </span>
          </AlertDescription>
        </Alert>
      ) : null}
      <h2 className='text-lg font-medium'>{t('apps.deployments')}</h2>
      <ResourceTable
        rows={deployments.data?.items ?? []}
        columns={columns}
        empty={t('common.empty')}
      />
      <FormDialog
        open={creating || Boolean(editing)}
        title={editing ? t('common.edit') : t('apps.createDeployment')}
        submitLabel={editing ? t('common.save') : t('common.create')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setCreating(false);
          setEditing(undefined);
        }}
        onSubmit={async () => {
          setBusy(true);
          try {
            if (editing) {
              await client.updateDeployment(editing.deploymentId, {
                environment: environment.trim(),
                publicOrigin: blankToNull(origin),
                status,
              });
            } else {
              await client.createDeployment(appId, {
                environment: environment.trim(),
                publicOrigin: blankToNull(origin),
                status,
              });
            }
            setCreating(false);
            setEditing(undefined);
            deployments.reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='deployment-env'
          label={t('apps.environment')}
          value={environment}
          required
          onChange={setEnvironment}
        />
        <TextField
          id='deployment-origin'
          label={t('apps.origin')}
          value={origin}
          onChange={setOrigin}
        />
        <ChoiceField
          label={t('common.status')}
          value={status}
          options={RECORD_STATUSES.map((item) => ({
            value: item,
            label: t(`status.${item}`),
          }))}
          onChange={(next) => {
            setStatus(next as Status);
          }}
        />
      </FormDialog>
      <FormDialog
        open={Boolean(registering)}
        title={t('broker.registerClient')}
        description={t('broker.registerHelp')}
        submitLabel={t('broker.registerClient')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setRegistering(undefined);
        }}
        onSubmit={async () => {
          if (!registering) return;
          if (!brokerId) {
            throw new Error(t('broker.noBroker'));
          }
          const redirectUris = linesOf(redirects);
          if (redirectUris.length === 0) {
            throw new Error(t('broker.redirectUris'));
          }
          setBusy(true);
          try {
            const result = await client.registerDeploymentClient(
              registering.deploymentId,
              {
                brokerId,
                redirectUris,
                postLogoutRedirectUris: linesOf(postLogout),
              },
            );
            setRegistered(result);
            setRegistering(undefined);
            deployments.reload();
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
        <div className='grid gap-1.5'>
          <Label htmlFor='oidc-redirects'>{t('broker.redirectUris')}</Label>
          <Textarea
            id='oidc-redirects'
            required
            value={redirects}
            onChange={(event) => {
              setRedirects(event.target.value);
            }}
          />
          <p className='text-xs text-muted-foreground'>
            {t('broker.redirectHelp')}
          </p>
        </div>
        <div className='grid gap-1.5'>
          <Label htmlFor='oidc-logout'>{t('broker.postLogout')}</Label>
          <Textarea
            id='oidc-logout'
            value={postLogout}
            onChange={(event) => {
              setPostLogout(event.target.value);
            }}
          />
        </div>
      </FormDialog>
    </PageContainer>
  );
}

function linesOf(value: string): string[] {
  return value
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}
