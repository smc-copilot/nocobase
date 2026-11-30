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
  ORGANIZATION_STATUSES,
  type HubDepartment,
  type HubOrganization,
  type OrganizationStatus as Status,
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
  const [editingDept, setEditingDept] = useState<HubDepartment>();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<Status>('active');
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [deptOwner, setDeptOwner] = useState('');
  const [deptParent, setDeptParent] = useState('');
  const [deptStatus, setDeptStatus] = useState<Status>('active');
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
                    setCode(row.original.code ?? '');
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
      ...(canManage
        ? [
            {
              id: 'actions',
              header: t('common.actions'),
              cell: ({ row }: { row: { original: HubDepartment } }) => (
                <div className='flex flex-wrap gap-1'>
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={() => {
                      setEditingDept(row.original);
                      setDeptName(row.original.displayName);
                      setDeptCode(row.original.code ?? '');
                      setDeptOwner(row.original.ownerPersonId ?? '');
                      setDeptParent(row.original.parentId ?? '');
                      setDeptStatus(row.original.status);
                    }}
                  >
                    {t('common.edit')}
                  </Button>
                  {row.original.status !== 'archived' ? (
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        void client
                          .archiveDepartment(row.original.departmentId)
                          .then(() => {
                            departments.reload();
                          })
                          .finally(() => {
                            setBusy(false);
                          });
                      }}
                    >
                      {t('organizations.archive')}
                    </Button>
                  ) : null}
                </div>
              ),
            } satisfies ColumnDef<HubDepartment, unknown>,
          ]
        : []),
    ],
    [busy, byId, canManage, client, departments, t],
  );
  const statusOptions = ORGANIZATION_STATUSES.map((item) => ({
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
                setCode('');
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
                setDeptCode('');
                setDeptOwner('');
                setDeptParent('');
                setDeptStatus('active');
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
              code: code.trim().length > 0 ? code.trim() : null,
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
        <TextField
          id='org-code'
          label={t('organizations.code')}
          value={code}
          onChange={setCode}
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
              code: code.trim().length > 0 ? code.trim() : null,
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
        <TextField
          id='org-edit-code'
          label={t('organizations.code')}
          value={code}
          onChange={setCode}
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
              code: deptCode.trim().length > 0 ? deptCode.trim() : null,
              ownerPersonId:
                deptOwner.trim().length > 0 ? deptOwner.trim() : null,
              parentId: deptParent.trim().length > 0 ? deptParent.trim() : null,
              status: deptStatus,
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
          id='dept-code'
          label={t('organizations.code')}
          value={deptCode}
          onChange={setDeptCode}
        />
        <TextField
          id='dept-owner'
          label={t('organizations.owner')}
          value={deptOwner}
          onChange={setDeptOwner}
        />
        <TextField
          id='dept-parent'
          label={t('organizations.parent')}
          value={deptParent}
          onChange={setDeptParent}
        />
        <ChoiceField
          label={t('common.status')}
          value={deptStatus}
          options={statusOptions}
          onChange={(next) => {
            setDeptStatus(next as Status);
          }}
        />
      </FormDialog>
      <FormDialog
        open={Boolean(editingDept)}
        title={t('organizations.editDepartment')}
        submitLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setEditingDept(undefined);
        }}
        onSubmit={async () => {
          if (!editingDept) return;
          setBusy(true);
          try {
            await client.updateDepartment(editingDept.departmentId, {
              displayName: deptName.trim(),
              code: deptCode.trim().length > 0 ? deptCode.trim() : null,
              ownerPersonId:
                deptOwner.trim().length > 0 ? deptOwner.trim() : null,
              parentId: deptParent.trim().length > 0 ? deptParent.trim() : null,
              status: deptStatus,
            });
            setEditingDept(undefined);
            departments.reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='dept-edit-name'
          label={t('common.name')}
          value={deptName}
          required
          onChange={setDeptName}
        />
        <TextField
          id='dept-edit-code'
          label={t('organizations.code')}
          value={deptCode}
          onChange={setDeptCode}
        />
        <TextField
          id='dept-edit-owner'
          label={t('organizations.owner')}
          value={deptOwner}
          onChange={setDeptOwner}
        />
        <TextField
          id='dept-edit-parent'
          label={t('organizations.parent')}
          value={deptParent}
          onChange={setDeptParent}
        />
        <ChoiceField
          label={t('common.status')}
          value={deptStatus}
          options={statusOptions}
          onChange={(next) => {
            setDeptStatus(next as Status);
          }}
        />
      </FormDialog>
    </PageContainer>
  );
}
