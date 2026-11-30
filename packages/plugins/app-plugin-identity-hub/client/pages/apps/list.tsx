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
  Pager,
  ResourceTable,
} from '../../components/resource-table.js';
import { Button } from '../../components/ui/button.js';
import {
  APP_KINDS,
  REGISTRY_STATUSES,
  type AppKind,
  type HubApp,
  type RegistryStatus as Status,
} from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo, useState } from 'react';
import { Link, Outlet } from 'react-router';

const PAGE_SIZE = 20;

export default function AppsPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const client = useHubClient();
  const canManage = useHubManage('identityHub.apps');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [appId, setAppId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [packageName, setPackageName] = useState('');
  const [owner, setOwner] = useState('');
  const [appKind, setAppKind] = useState('');
  const [repository, setRepository] = useState('');
  const [releaseEligible, setReleaseEligible] = useState('true');
  const [status, setStatus] = useState<Status>('active');
  const resource = useHubResource(`apps:${page}`, (hub) =>
    hub.listApps({ page, pageSize: PAGE_SIZE }),
  );
  const columns = useMemo<ColumnDef<HubApp, unknown>[]>(
    () => [
      {
        id: 'name',
        header: t('common.name'),
        cell: ({ row }) => (
          <Link
            className='font-medium text-primary underline-offset-4 hover:underline'
            to={row.original.appId}
          >
            {row.original.displayName}
          </Link>
        ),
      },
      {
        id: 'package',
        header: t('apps.packageName'),
        cell: ({ row }) => row.original.packageName ?? '—',
      },
      {
        id: 'kind',
        header: t('apps.appKind'),
        cell: ({ row }) => row.original.appKind ?? '—',
      },
      {
        id: 'repository',
        header: t('apps.repository'),
        cell: ({ row }) => row.original.repository ?? '—',
      },
      {
        id: 'release',
        header: t('apps.releaseEligible'),
        cell: ({ row }) => (row.original.releaseEligible ? 'yes' : 'no'),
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
              cell: ({ row }: { row: { original: HubApp } }) => (
                <div className='flex flex-wrap gap-1'>
                  {row.original.status === 'active' ? (
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        void client
                          .suspendApp(row.original.appId)
                          .then(() => {
                            resource.reload();
                          })
                          .finally(() => {
                            setBusy(false);
                          });
                      }}
                    >
                      {t('apps.suspend')}
                    </Button>
                  ) : null}
                  {row.original.status === 'active' ||
                  row.original.status === 'suspended' ||
                  row.original.status === 'retiring' ? (
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        void client
                          .retireApp(row.original.appId)
                          .then(() => {
                            resource.reload();
                          })
                          .finally(() => {
                            setBusy(false);
                          });
                      }}
                    >
                      {t('apps.retire')}
                    </Button>
                  ) : null}
                </div>
              ),
            } satisfies ColumnDef<HubApp, unknown>,
          ]
        : []),
    ],
    [busy, canManage, client, resource, t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('apps.title')}
        description={t('apps.description')}
        actions={
          canManage ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('apps.create')}
            </Button>
          ) : null
        }
      />
      {resource.loading ? (
        <LoadingText>{t('common.loading')}</LoadingText>
      ) : null}
      <ErrorText error={resource.error} />
      <ResourceTable
        rows={resource.data?.items ?? []}
        columns={columns}
        empty={t('common.empty')}
      />
      <Pager
        page={resource.data?.page ?? page}
        pageSize={PAGE_SIZE}
        total={resource.data?.total ?? 0}
        previousLabel={t('common.previous')}
        nextLabel={t('common.next')}
        pageLabel={t('common.page', {
          page: resource.data?.page ?? page,
          pages: Math.max(
            1,
            Math.ceil((resource.data?.total ?? 0) / PAGE_SIZE),
          ),
        })}
        onPage={setPage}
      />
      <FormDialog
        open={creating}
        title={t('apps.create')}
        submitLabel={t('common.create')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setCreating(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          try {
            await client.createApp({
              appId: appId.trim(),
              displayName: displayName.trim(),
              packageName: blankToNull(packageName),
              owner: blankToNull(owner),
              appKind: appKind ? (appKind as AppKind) : null,
              repository: blankToNull(repository),
              releaseEligible: releaseEligible === 'true',
              status,
            });
            setCreating(false);
            setAppId('');
            setDisplayName('');
            setPackageName('');
            setOwner('');
            resource.reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='app-id'
          label={t('common.id')}
          value={appId}
          required
          onChange={setAppId}
        />
        <TextField
          id='app-name'
          label={t('common.name')}
          value={displayName}
          required
          onChange={setDisplayName}
        />
        <TextField
          id='app-package'
          label={t('apps.packageName')}
          value={packageName}
          onChange={setPackageName}
        />
        <TextField
          id='app-owner'
          label={t('apps.owner')}
          value={owner}
          onChange={setOwner}
        />
        <ChoiceField
          label={t('apps.appKind')}
          value={appKind}
          options={[
            { value: '', label: '—' },
            ...APP_KINDS.map((item) => ({ value: item, label: item })),
          ]}
          onChange={setAppKind}
        />
        <TextField
          id='app-repository'
          label={t('apps.repository')}
          value={repository}
          onChange={setRepository}
        />
        <ChoiceField
          label={t('apps.releaseEligible')}
          value={releaseEligible}
          options={[
            { value: 'true', label: 'yes' },
            { value: 'false', label: 'no' },
          ]}
          onChange={setReleaseEligible}
        />
        <ChoiceField
          label={t('common.status')}
          value={status}
          options={REGISTRY_STATUSES.map((item) => ({
            value: item,
            label: t(`status.${item}`),
          }))}
          onChange={(next) => {
            setStatus(next as Status);
          }}
        />
      </FormDialog>
      <Outlet />
    </PageContainer>
  );
}
