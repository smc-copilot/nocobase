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
  RECORD_STATUSES,
  type HubApp,
  type RecordStatus as Status,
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
        id: 'status',
        header: t('common.status'),
        cell: ({ row }) => (
          <RecordStatus
            status={row.original.status}
            label={t(`status.${row.original.status}`)}
          />
        ),
      },
    ],
    [t],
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
      <Outlet />
    </PageContainer>
  );
}
