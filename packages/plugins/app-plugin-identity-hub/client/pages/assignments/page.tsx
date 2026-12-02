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
  ResourceTable,
} from '../../components/resource-table.js';
import { Button } from '../../components/ui/button.js';
import {
  ASSIGNMENT_SUBJECT_TYPES,
  type AssignmentSubjectType,
  type HubAssignment,
} from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo, useState } from 'react';

export default function AssignmentsPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const client = useHubClient();
  const canManage = useHubManage('identityHub.assignments');
  const apps = useHubResource('iam-apps', (hub) =>
    hub.listApps({ page: 1, pageSize: 100 }),
  );
  const [appId, setAppId] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [roleKey, setRoleKey] = useState('');
  const [subjectType, setSubjectType] =
    useState<AssignmentSubjectType>('person');
  const [subjectId, setSubjectId] = useState('');
  const [reason, setReason] = useState('');
  const roles = useHubResource(`assign-roles:${appId}`, (hub) =>
    appId
      ? hub.listRoles(appId, { page: 1, pageSize: 100 })
      : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 100 }),
  );
  const assignments = useHubResource(`assignments:${appId}`, (hub) =>
    appId
      ? hub.listAssignments(appId, { page: 1, pageSize: 100 })
      : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 100 }),
  );
  const columns = useMemo<ColumnDef<HubAssignment, unknown>[]>(
    () => [
      { accessorKey: 'roleKey', header: t('roles.key') },
      { accessorKey: 'subjectType', header: t('assignments.subjectType') },
      { accessorKey: 'subjectId', header: t('assignments.subjectId') },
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
      { accessorKey: 'source', header: t('assignments.source') },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: t('common.actions'),
              cell: ({ row }: { row: { original: HubAssignment } }) =>
                row.original.status === 'revoked' ? null : (
                  <Button
                    size='sm'
                    variant='destructive'
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      setError(undefined);
                      void client
                        .revokeAssignment(appId, row.original.assignmentId)
                        .then(() => {
                          assignments.reload();
                        })
                        .catch((cause: unknown) => {
                          setError(cause);
                        })
                        .finally(() => {
                          setBusy(false);
                        });
                    }}
                  >
                    {t('assignments.revoke')}
                  </Button>
                ),
            } satisfies ColumnDef<HubAssignment, unknown>,
          ]
        : []),
    ],
    [appId, assignments, busy, canManage, client, t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('assignments.title')}
        description={t('assignments.description')}
        actions={
          canManage && appId ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('assignments.create')}
            </Button>
          ) : null
        }
      />
      <ChoiceField
        label={t('roles.app')}
        value={appId || 'none'}
        options={[
          { value: 'none', label: t('roles.choose') },
          ...(apps.data?.items ?? []).map((app) => ({
            value: app.appId,
            label: app.displayName,
          })),
        ]}
        onChange={(next) => {
          setAppId(next === 'none' ? '' : next);
        }}
      />
      {apps.loading || roles.loading || assignments.loading ? (
        <LoadingText>{t('common.loading')}</LoadingText>
      ) : null}
      <ErrorText
        error={apps.error ?? roles.error ?? assignments.error ?? error}
      />
      {appId ? (
        <ResourceTable
          rows={assignments.data?.items ?? []}
          columns={columns}
          empty={t('common.empty')}
        />
      ) : (
        <p className='text-sm text-muted-foreground'>{t('roles.choose')}</p>
      )}
      <FormDialog
        open={creating}
        title={t('assignments.create')}
        submitLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setCreating(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          try {
            await client.assignRole(appId, {
              roleKey,
              subjectType,
              subjectId: subjectId.trim(),
              reason: blankToNull(reason),
            });
            setCreating(false);
            setSubjectId('');
            setReason('');
            assignments.reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <ChoiceField
          label={t('roles.key')}
          value={roleKey || 'none'}
          options={[
            { value: 'none', label: t('roles.choose') },
            ...(roles.data?.items ?? []).map((role) => ({
              value: role.roleKey,
              label: `${role.displayName} (${role.roleKey})`,
            })),
          ]}
          onChange={(next) => {
            setRoleKey(next === 'none' ? '' : next);
          }}
        />
        <ChoiceField
          label={t('assignments.subjectType')}
          value={subjectType}
          options={ASSIGNMENT_SUBJECT_TYPES.map((value) => ({
            value,
            label: t(`assignments.subjects.${value}`),
          }))}
          onChange={(next) => {
            setSubjectType(next === 'department' ? 'department' : 'person');
          }}
        />
        <TextField
          id='assignment-subject'
          label={t('assignments.subjectId')}
          value={subjectId}
          required
          onChange={setSubjectId}
        />
        <TextField
          id='assignment-reason'
          label={t('assignments.reason')}
          value={reason}
          onChange={setReason}
        />
      </FormDialog>
    </PageContainer>
  );
}
