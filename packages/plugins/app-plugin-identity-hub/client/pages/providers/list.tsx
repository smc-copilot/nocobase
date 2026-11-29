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
  PROVIDER_TYPES,
  type HubProvider,
  type ProviderType,
} from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo, useState } from 'react';
import { Link, Outlet } from 'react-router';

const PAGE_SIZE = 20;

export default function ProvidersPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const client = useHubClient();
  const canManage = useHubManage('identityHub.providers');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [providerId, setProviderId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [providerType, setProviderType] = useState<ProviderType>('oidc');
  const [issuer, setIssuer] = useState('');
  const resource = useHubResource(`providers:${page}`, (hub) =>
    hub.listProviders({ page, pageSize: PAGE_SIZE }),
  );
  const columns = useMemo<ColumnDef<HubProvider, unknown>[]>(
    () => [
      {
        id: 'name',
        header: t('common.name'),
        cell: ({ row }) => (
          <Link
            className='font-medium text-primary underline-offset-4 hover:underline'
            to={row.original.providerId}
          >
            {row.original.displayName}
          </Link>
        ),
      },
      { accessorKey: 'providerType', header: t('providers.type') },
      {
        id: 'enabled',
        header: t('providers.enabled'),
        cell: ({ row }) => (
          <RecordStatus
            status={row.original.enabled ? 'enabled' : 'disabled'}
            label={t(`status.${row.original.enabled ? 'enabled' : 'disabled'}`)}
          />
        ),
      },
    ],
    [t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('providers.title')}
        description={t('providers.description')}
        actions={
          canManage ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('providers.create')}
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
        title={t('providers.create')}
        submitLabel={t('common.create')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setCreating(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          try {
            await client.createProvider({
              providerId: providerId.trim(),
              displayName: displayName.trim(),
              providerType,
              issuer: blankToNull(issuer),
              enabled: true,
            });
            setCreating(false);
            setProviderId('');
            setDisplayName('');
            setIssuer('');
            resource.reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='provider-id'
          label={t('common.id')}
          value={providerId}
          required
          onChange={setProviderId}
        />
        <TextField
          id='provider-name'
          label={t('common.name')}
          value={displayName}
          required
          onChange={setDisplayName}
        />
        <ChoiceField
          label={t('providers.type')}
          value={providerType}
          options={PROVIDER_TYPES.map((item) => ({ value: item, label: item }))}
          onChange={(next) => {
            setProviderType(next as ProviderType);
          }}
        />
        <TextField
          id='provider-issuer'
          label={t('providers.issuer')}
          value={issuer}
          onChange={setIssuer}
        />
      </FormDialog>
      <Outlet />
    </PageContainer>
  );
}
