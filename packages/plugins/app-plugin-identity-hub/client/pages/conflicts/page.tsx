import { IDENTITY_HUB_NAMESPACE } from '../../namespace.js';
import {
  useHubClient,
  useHubManage,
  useHubResource,
} from '../../hooks/use-hub.js';
import { PageContainer } from '../../components/page-container.js';
import { PageHeader } from '../../components/page-header.js';
import { ChoiceField } from '../../components/fields.js';
import { RecordStatus } from '../../components/record-status.js';
import {
  ErrorText,
  LoadingText,
  Pager,
  ResourceTable,
} from '../../components/resource-table.js';
import { Button } from '../../components/ui/button.js';
import {
  CONFLICT_STATUSES,
  type ConflictStatus,
  type HubConflict,
} from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useCallback, useMemo, useState } from 'react';

const PAGE_SIZE = 20;

export default function ConflictsPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const client = useHubClient();
  const canManage = useHubManage('identityHub.conflicts');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('open');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const resource = useHubResource(`conflicts:${page}:${status}`, (hub) =>
    hub.listConflicts({
      page,
      pageSize: PAGE_SIZE,
      ...(status === 'all' ? {} : { status: status as ConflictStatus }),
    }),
  );
  const { reload } = resource;
  const resolve = useCallback(
    (conflictId: string, next: 'resolved' | 'rejected') => {
      setBusy(true);
      setError(undefined);
      void client
        .resolveConflict(conflictId, next)
        .then(() => {
          reload();
        })
        .catch((cause: unknown) => {
          setError(cause);
        })
        .finally(() => {
          setBusy(false);
        });
    },
    [client, reload],
  );
  const columns = useMemo<ColumnDef<HubConflict, unknown>[]>(
    () => [
      { accessorKey: 'conflictType', header: t('conflicts.type') },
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
      {
        id: 'person',
        header: t('audit.person'),
        cell: ({ row }) => row.original.personId ?? '—',
      },
      { accessorKey: 'createdAt', header: t('audit.when') },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: t('common.actions'),
              cell: ({ row }: { row: { original: HubConflict } }) =>
                row.original.status === 'open' ? (
                  <div className='flex flex-wrap gap-1'>
                    <Button
                      size='sm'
                      disabled={busy}
                      onClick={() => {
                        resolve(row.original.conflictId, 'resolved');
                      }}
                    >
                      {t('conflicts.resolve')}
                    </Button>
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={busy}
                      onClick={() => {
                        resolve(row.original.conflictId, 'rejected');
                      }}
                    >
                      {t('conflicts.reject')}
                    </Button>
                  </div>
                ) : (
                  '—'
                ),
            } satisfies ColumnDef<HubConflict, unknown>,
          ]
        : []),
    ],
    [busy, canManage, resolve, t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('conflicts.title')}
        description={t('conflicts.description')}
      />
      <ChoiceField
        label={t('common.status')}
        value={status}
        options={[
          { value: 'all', label: t('common.all') },
          ...CONFLICT_STATUSES.map((item) => ({
            value: item,
            label: t(`status.${item}`),
          })),
        ]}
        onChange={(next) => {
          setStatus(next);
          setPage(1);
        }}
      />
      {resource.loading ? (
        <LoadingText>{t('common.loading')}</LoadingText>
      ) : null}
      <ErrorText error={resource.error ?? error} />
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
    </PageContainer>
  );
}
