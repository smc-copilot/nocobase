import { IDENTITY_HUB_NAMESPACE } from '../../namespace.js';
import { RecordStatus } from '../../components/record-status.js';
import { ResourceTable } from '../../components/resource-table.js';
import type { HubMembership } from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo } from 'react';

import { usePersonOutlet } from './context.js';

export default function PersonMembershipsPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const { detail } = usePersonOutlet();
  const columns = useMemo<ColumnDef<HubMembership, unknown>[]>(
    () => [
      { accessorKey: 'deploymentId', header: t('memberships.deployment') },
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
      {
        id: 'reason',
        header: t('memberships.reason'),
        cell: ({ row }) => row.original.reason ?? '—',
      },
    ],
    [t],
  );
  return (
    <ResourceTable
      rows={detail.memberships}
      columns={columns}
      empty={t('common.empty')}
    />
  );
}
