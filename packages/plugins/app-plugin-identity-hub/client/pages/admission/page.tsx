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
import type { AdmissionDecision } from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo, useState } from 'react';

const PAGE_SIZE = 20;

export default function AdmissionDecisionsPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const [page, setPage] = useState(1);
  const resource = useHubResource(`admission:${page}`, (client) =>
    client.listAdmissionDecisions({ page, pageSize: PAGE_SIZE }),
  );
  const columns = useMemo<ColumnDef<AdmissionDecision, unknown>[]>(
    () => [
      { accessorKey: 'createdAt', header: t('audit.when') },
      { accessorKey: 'decisionId', header: t('common.id') },
      { accessorKey: 'deploymentId', header: t('admission.deployment') },
      {
        id: 'outcome',
        header: t('admission.outcome'),
        cell: ({ row }) =>
          row.original.outcome === 'approved'
            ? t('admission.outcomes.approved')
            : t('admission.outcomes.rejected'),
      },
      {
        id: 'reason',
        header: t('admission.reason'),
        cell: ({ row }) => row.original.reason ?? '—',
      },
    ],
    [t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('admission.title')}
        description={t('admission.description')}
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
