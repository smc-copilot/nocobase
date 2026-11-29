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
import { FormDialog } from '../../components/form-dialog.js';
import { RecordStatus } from '../../components/record-status.js';
import {
  ErrorText,
  LoadingText,
  ResourceTable,
} from '../../components/resource-table.js';
import { Button } from '../../components/ui/button.js';
import type { HubMembership } from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo, useState } from 'react';

export default function MembershipsPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const client = useHubClient();
  const canManage = useHubManage('identityHub.memberships');
  const apps = useHubResource('membership-apps', (hub) =>
    hub.listApps({ page: 1, pageSize: 100 }),
  );
  const [appId, setAppId] = useState('');
  const [deploymentId, setDeploymentId] = useState('');
  const [granting, setGranting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [personId, setPersonId] = useState('');
  const [reason, setReason] = useState('');
  const [grantStatus, setGrantStatus] = useState<'active' | 'invited'>(
    'active',
  );
  const deployments = useHubResource(
    `membership-deployments:${appId}`,
    (hub) =>
      appId
        ? hub.listDeployments(appId, { page: 1, pageSize: 100 })
        : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 100 }),
  );
  const memberships = useHubResource(`memberships:${deploymentId}`, (hub) =>
    deploymentId
      ? hub.listMemberships(deploymentId, { page: 1, pageSize: 100 })
      : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 100 }),
  );
  const columns = useMemo<ColumnDef<HubMembership, unknown>[]>(
    () => [
      { accessorKey: 'personId', header: t('memberships.personId') },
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
      { accessorKey: 'source', header: t('memberships.source') },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: t('common.actions'),
              cell: ({ row }: { row: { original: HubMembership } }) => (
                <div className='flex flex-wrap gap-1'>
                  {row.original.status !== 'suspended' &&
                  row.original.status !== 'revoked' ? (
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        setError(undefined);
                        void client
                          .pauseMembership(
                            row.original.deploymentId,
                            row.original.personId,
                          )
                          .then(() => {
                            memberships.reload();
                          })
                          .catch((cause: unknown) => {
                            setError(cause);
                          })
                          .finally(() => {
                            setBusy(false);
                          });
                      }}
                    >
                      {t('memberships.pause')}
                    </Button>
                  ) : null}
                  {row.original.status !== 'revoked' ? (
                    <Button
                      size='sm'
                      variant='destructive'
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        setError(undefined);
                        void client
                          .revokeMembership(
                            row.original.deploymentId,
                            row.original.personId,
                          )
                          .then(() => {
                            memberships.reload();
                          })
                          .catch((cause: unknown) => {
                            setError(cause);
                          })
                          .finally(() => {
                            setBusy(false);
                          });
                      }}
                    >
                      {t('memberships.revoke')}
                    </Button>
                  ) : null}
                </div>
              ),
            } satisfies ColumnDef<HubMembership, unknown>,
          ]
        : []),
    ],
    [busy, canManage, client, memberships, t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('memberships.title')}
        description={t('memberships.description')}
        actions={
          canManage && deploymentId ? (
            <Button
              onClick={() => {
                setGranting(true);
              }}
            >
              {t('memberships.grant')}
            </Button>
          ) : null
        }
      />
      <div className='grid gap-3 sm:grid-cols-2'>
        <ChoiceField
          label={t('memberships.app')}
          value={appId || 'none'}
          options={[
            { value: 'none', label: t('memberships.choose') },
            ...(apps.data?.items ?? []).map((app) => ({
              value: app.appId,
              label: app.displayName,
            })),
          ]}
          onChange={(next) => {
            setAppId(next === 'none' ? '' : next);
            setDeploymentId('');
          }}
        />
        <ChoiceField
          label={t('memberships.deployment')}
          value={deploymentId || 'none'}
          options={[
            { value: 'none', label: t('memberships.choose') },
            ...(deployments.data?.items ?? []).map((deployment) => ({
              value: deployment.deploymentId,
              label: deployment.environment,
            })),
          ]}
          onChange={(next) => {
            setDeploymentId(next === 'none' ? '' : next);
          }}
        />
      </div>
      {apps.loading || deployments.loading || memberships.loading ? (
        <LoadingText>{t('common.loading')}</LoadingText>
      ) : null}
      <ErrorText
        error={apps.error ?? deployments.error ?? memberships.error ?? error}
      />
      {deploymentId ? (
        <ResourceTable
          rows={memberships.data?.items ?? []}
          columns={columns}
          empty={t('common.empty')}
        />
      ) : (
        <p className='text-sm text-muted-foreground'>
          {t('memberships.choose')}
        </p>
      )}
      <FormDialog
        open={granting}
        title={t('memberships.grant')}
        submitLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setGranting(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          try {
            await client.grantMembership(deploymentId, {
              personId: personId.trim(),
              status: grantStatus,
              reason: blankToNull(reason),
            });
            setGranting(false);
            setPersonId('');
            setReason('');
            memberships.reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='grant-person'
          label={t('memberships.personId')}
          value={personId}
          required
          onChange={setPersonId}
        />
        <ChoiceField
          label={t('common.status')}
          value={grantStatus}
          options={[
            { value: 'active', label: t('status.active') },
            { value: 'invited', label: t('status.invited') },
          ]}
          onChange={(next) => {
            setGrantStatus(next === 'invited' ? 'invited' : 'active');
          }}
        />
        <TextField
          id='grant-reason'
          label={t('memberships.reason')}
          value={reason}
          onChange={setReason}
        />
      </FormDialog>
    </PageContainer>
  );
}
