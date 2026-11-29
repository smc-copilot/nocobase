import { IDENTITY_HUB_NAMESPACE } from '../../namespace.js';
import {
  useHubClient,
  useHubManage,
  useHubResource,
} from '../../hooks/use-hub.js';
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
import {
  RECORD_STATUSES,
  type HubDepartment,
  type HubOrganization,
  type RecordStatus as Status,
} from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo, useState } from 'react';

const PAGE_SIZE = 100;

function depthOf(
  department: HubDepartment,
  byId: ReadonlyMap<string, HubDepartment>,
): number {
  let depth = 0;
  let parent = department.parentId;
  const seen = new Set<string>([department.departmentId]);
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    depth += 1;
    parent = byId.get(parent)?.parentId ?? null;
    if (depth > 8) break;
  }
  return depth;
}

export default function OrganizationsPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const client = useHubClient();
  const canManage = useHubManage('identityHub.organizations');
  const [selected, setSelected] = useState<string>();
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [editing, setEditing] = useState<HubOrganization>();
  const [creatingDept, setCreatingDept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [status, setStatus] = useState<Status>('active');
  const [deptName, setDeptName] = useState('');
  const [deptParent, setDeptParent] = useState('');
  const orgs = useHubResource('organizations', (hub) =>
    hub.listOrganizations({ page: 1, pageSize: PAGE_SIZE }),
  );
  const departments = useHubResource(`departments:${selected ?? ''}`, (hub) =>
    selected
      ? hub.listDepartments({
          organizationId: selected,
          page: 1,
          pageSize: PAGE_SIZE,
        })
      : Promise.resolve({
          items: [],
          total: 0,
          page: 1,
          pageSize: PAGE_SIZE,
        }),
  );
  const byId = useMemo(() => {
    const map = new Map<string, HubDepartment>();
    for (const department of departments.data?.items ?? []) {
      map.set(department.departmentId, department);
    }
    return map;
  }, [departments.data]);
  const orgColumns = useMemo<ColumnDef<HubOrganization, unknown>[]>(
    () => [
      {
        id: 'name',
        header: t('common.name'),
        cell: ({ row }) => (
          <button
            type='button'
            className='font-medium text-primary underline-offset-4 hover:underline'
            onClick={() => {
              setSelected(row.original.organizationId);
            }}
          >
            {row.original.displayName}
          </button>
        ),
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
              cell: ({ row }: { row: { original: HubOrganization } }) => (
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => {
                    setEditing(row.original);
                    setName(row.original.displayName);
                    setStatus(row.original.status);
                  }}
                >
                  {t('common.edit')}
                </Button>
              ),
            } satisfies ColumnDef<HubOrganization, unknown>,
          ]
        : []),
    ],
    [canManage, t],
  );
  const deptColumns = useMemo<ColumnDef<HubDepartment, unknown>[]>(
    () => [
      {
        id: 'name',
        header: t('common.name'),
        cell: ({ row }) => {
          const pads = ['pl-0', 'pl-4', 'pl-8', 'pl-12', 'pl-16'] as const;
          const depth = Math.min(depthOf(row.original, byId), pads.length - 1);
          return (
            <span className={pads[depth]}>{row.original.displayName}</span>
          );
        },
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
    [byId, t],
  );
  const statusOptions = RECORD_STATUSES.map((item) => ({
    value: item,
    label: t(`status.${item}`),
  }));
  return (
    <PageContainer>
      <PageHeader
        title={t('organizations.title')}
        description={t('organizations.description')}
        actions={
          canManage ? (
            <Button
              onClick={() => {
                setName('');
                setStatus('active');
                setCreatingOrg(true);
              }}
            >
              {t('organizations.create')}
            </Button>
          ) : null
        }
      />
      {orgs.loading ? <LoadingText>{t('common.loading')}</LoadingText> : null}
      <ErrorText error={orgs.error ?? departments.error} />
      <ResourceTable
        rows={orgs.data?.items ?? []}
        columns={orgColumns}
        empty={t('common.empty')}
      />
      <section className='space-y-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h2 className='text-lg font-medium'>
            {t('organizations.departments')}
          </h2>
          {canManage && selected ? (
            <Button
              variant='outline'
              onClick={() => {
                setDeptName('');
                setDeptParent('');
                setCreatingDept(true);
              }}
            >
              {t('organizations.createDepartment')}
            </Button>
          ) : null}
        </div>
        {selected ? (
          <ResourceTable
            rows={departments.data?.items ?? []}
            columns={deptColumns}
            empty={t('common.empty')}
          />
        ) : (
          <p className='text-sm text-muted-foreground'>
            {t('organizations.select')}
          </p>
        )}
      </section>
      <FormDialog
        open={creatingOrg}
        title={t('organizations.create')}
        submitLabel={t('common.create')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setCreatingOrg(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          try {
            await client.createOrganization({
              displayName: name.trim(),
              status,
            });
            setCreatingOrg(false);
            orgs.reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='org-name'
          label={t('common.name')}
          value={name}
          required
          onChange={setName}
        />
        <ChoiceField
          label={t('common.status')}
          value={status}
          options={statusOptions}
          onChange={(next) => {
            setStatus(next as Status);
          }}
        />
      </FormDialog>
      <FormDialog
        open={Boolean(editing)}
        title={t('common.edit')}
        submitLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setEditing(undefined);
        }}
        onSubmit={async () => {
          if (!editing) return;
          setBusy(true);
          try {
            await client.updateOrganization(editing.organizationId, {
              displayName: name.trim(),
              status,
            });
            setEditing(undefined);
            orgs.reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='org-edit-name'
          label={t('common.name')}
          value={name}
          required
          onChange={setName}
        />
        <ChoiceField
          label={t('common.status')}
          value={status}
          options={statusOptions}
          onChange={(next) => {
            setStatus(next as Status);
          }}
        />
      </FormDialog>
      <FormDialog
        open={creatingDept}
        title={t('organizations.createDepartment')}
        submitLabel={t('common.create')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setCreatingDept(false);
        }}
        onSubmit={async () => {
          if (!selected) return;
          setBusy(true);
          try {
            await client.createDepartment({
              organizationId: selected,
              displayName: deptName.trim(),
              parentId: deptParent.trim().length > 0 ? deptParent.trim() : null,
            });
            setCreatingDept(false);
            departments.reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='dept-name'
          label={t('common.name')}
          value={deptName}
          required
          onChange={setDeptName}
        />
        <TextField
          id='dept-parent'
          label={t('organizations.parent')}
          value={deptParent}
          onChange={setDeptParent}
        />
      </FormDialog>
    </PageContainer>
  );
}
