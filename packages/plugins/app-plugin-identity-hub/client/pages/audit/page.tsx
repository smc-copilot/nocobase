import { IDENTITY_HUB_NAMESPACE } from '../../namespace.js';
import { useHubResource } from '../../hooks/use-hub.js';
import { PageContainer } from '../../components/page-container.js';
import { PageHeader } from '../../components/page-header.js';
import {
  ErrorText,
  LoadingText,
  Pager,
  ResourceTable,
} from '../../components/resource-table.js';
import type { AuditEvent } from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo, useState } from 'react';

const PAGE_SIZE = 20;

export default function AuditPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const [page, setPage] = useState(1);
  const resource = useHubResource(`audit:${page}`, (client) =>
    client.listAudit({ page, pageSize: PAGE_SIZE }),
  );
  const columns = useMemo<ColumnDef<AuditEvent, unknown>[]>(
    () => [
      { accessorKey: 'createdAt', header: t('audit.when') },
      { accessorKey: 'action', header: t('audit.action') },
      { accessorKey: 'result', header: t('audit.result') },
      {
        id: 'actor',
        header: t('audit.actor'),
        cell: ({ row }) => row.original.actorId ?? '—',
      },
      {
        id: 'person',
        header: t('audit.person'),
        cell: ({ row }) => row.original.personId ?? '—',
      },
    ],
    [t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('audit.title')}
        description={t('audit.description')}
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
    </PageContainer>
  );
}
