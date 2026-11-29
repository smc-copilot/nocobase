import { IDENTITY_HUB_NAMESPACE } from '../../namespace.js';
import { ResourceTable } from '../../components/resource-table.js';
import type { AuditEvent } from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo } from 'react';

import { usePersonOutlet } from './context.js';

export default function PersonAuditPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const { detail } = usePersonOutlet();
  const columns = useMemo<ColumnDef<AuditEvent, unknown>[]>(
    () => [
      { accessorKey: 'action', header: t('audit.action') },
      { accessorKey: 'result', header: t('audit.result') },
      {
        id: 'actor',
        header: t('audit.actor'),
        cell: ({ row }) => row.original.actorId ?? '—',
      },
      { accessorKey: 'createdAt', header: t('audit.when') },
    ],
    [t],
  );
  return (
    <ResourceTable
      rows={detail.auditEvents}
      columns={columns}
      empty={t('common.empty')}
    />
  );
}
