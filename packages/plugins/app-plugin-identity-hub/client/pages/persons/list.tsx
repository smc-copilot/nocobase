import { IDENTITY_HUB_NAMESPACE } from '../../namespace.js';
import {
  useHubClient,
  useHubManage,
  useHubResource,
} from '../../hooks/use-hub.js';
import { blankToNull } from '../../lib/subject.js';
import { PageContainer } from '../../components/page-container.js';
import { PageHeader } from '../../components/page-header.js';
import { ChoiceField, FilterBar, TextField } from '../../components/fields.js';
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
  PERSON_STATUSES,
  type HubPerson,
  type PersonStatus,
} from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useCallback, useMemo, useState } from 'react';
import { Link, Outlet } from 'react-router';

const PAGE_SIZE = 20;

function includes(value: string | null, query: string): boolean {
  if (!query) return true;
  return (value ?? '').toLowerCase().includes(query);
}

function PersonActions({
  person,
  busy,
  onDisable,
  onEnable,
  onArchive,
}: {
  readonly person: HubPerson;
  readonly busy: boolean;
  readonly onDisable: () => void;
  readonly onEnable: () => void;
  readonly onArchive: () => void;
}): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  return (
    <div className='flex flex-wrap gap-1'>
      {person.status !== 'disabled' && person.status !== 'archived' ? (
        <Button size='sm' variant='outline' disabled={busy} onClick={onDisable}>
          {t('persons.disable')}
        </Button>
      ) : null}
      {person.status === 'disabled' ? (
        <Button size='sm' variant='outline' disabled={busy} onClick={onEnable}>
          {t('persons.enable')}
        </Button>
      ) : null}
      {person.status !== 'archived' ? (
        <Button
          size='sm'
          variant='destructive'
          disabled={busy}
          onClick={onArchive}
        >
          {t('persons.archive')}
        </Button>
      ) : null}
    </div>
  );
}

export default function PersonsPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const client = useHubClient();
  const canManage = useHubManage('identityHub.persons');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('all');
  const [name, setName] = useState('');
  const [employeeNo, setEmployeeNo] = useState('');
  const [email, setEmail] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [createEmployeeNo, setCreateEmployeeNo] = useState('');
  const [username, setUsername] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [actionError, setActionError] = useState<unknown>();
  const resource = useHubResource(`persons:${page}:${status}`, (hub) =>
    hub.listPersons({
      page,
      pageSize: PAGE_SIZE,
      ...(status === 'all' ? {} : { status: status as PersonStatus }),
    }),
  );
  const rows = useMemo(() => {
    const nameQuery = name.trim().toLowerCase();
    const employeeQuery = employeeNo.trim().toLowerCase();
    const emailQuery = email.trim().toLowerCase();
    return (resource.data?.items ?? []).filter(
      (person) =>
        (includes(person.displayName, nameQuery) ||
          includes(person.username, nameQuery)) &&
        includes(person.employeeNo, employeeQuery) &&
        includes(person.email, emailQuery),
    );
  }, [email, employeeNo, name, resource.data]);
  const { reload } = resource;
  const act = useCallback(
    async (
      personId: string,
      action: 'disablePerson' | 'enablePerson' | 'archivePerson',
    ) => {
      setBusy(true);
      setActionError(undefined);
      try {
        await client[action](personId);
        reload();
      } catch (cause) {
        setActionError(cause);
      } finally {
        setBusy(false);
      }
    },
    [client, reload],
  );
  const columns = useMemo<ColumnDef<HubPerson, unknown>[]>(
    () => [
      {
        id: 'displayName',
        header: t('persons.displayName'),
        cell: ({ row }) => (
          <Link
            className='font-medium text-primary underline-offset-4 hover:underline'
            to={row.original.personId}
          >
            {row.original.displayName}
          </Link>
        ),
      },
      {
        id: 'employeeNo',
        header: t('persons.employeeNo'),
        cell: ({ row }) => row.original.employeeNo ?? '—',
      },
      {
        id: 'email',
        header: t('common.email'),
        cell: ({ row }) => row.original.email ?? '—',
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
              cell: ({ row }: { row: { original: HubPerson } }) => (
                <PersonActions
                  person={row.original}
                  busy={busy}
                  onDisable={() => {
                    void act(row.original.personId, 'disablePerson');
                  }}
                  onEnable={() => {
                    void act(row.original.personId, 'enablePerson');
                  }}
                  onArchive={() => {
                    void act(row.original.personId, 'archivePerson');
                  }}
                />
              ),
            } satisfies ColumnDef<HubPerson, unknown>,
          ]
        : []),
    ],
    [act, busy, canManage, t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('persons.title')}
        description={t('persons.description')}
        actions={
          canManage ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('persons.create')}
            </Button>
          ) : null
        }
      />
      <p className='text-sm text-muted-foreground'>{t('persons.filterHint')}</p>
      <FilterBar>
        <TextField
          id='person-name'
          label={t('persons.displayName')}
          value={name}
          onChange={setName}
        />
        <TextField
          id='person-employee'
          label={t('persons.employeeNo')}
          value={employeeNo}
          onChange={setEmployeeNo}
        />
        <TextField
          id='person-email'
          label={t('common.email')}
          value={email}
          onChange={setEmail}
        />
        <ChoiceField
          label={t('common.status')}
          value={status}
          options={[
            { value: 'all', label: t('common.all') },
            ...PERSON_STATUSES.map((item) => ({
              value: item,
              label: t(`status.${item}`),
            })),
          ]}
          onChange={(next) => {
            setStatus(next);
            setPage(1);
          }}
        />
      </FilterBar>
      {resource.loading ? (
        <LoadingText>{t('common.loading')}</LoadingText>
      ) : null}
      <ErrorText error={resource.error ?? actionError} />
      <ResourceTable rows={rows} columns={columns} empty={t('common.empty')} />
      <Pager
        page={resource.data?.page ?? page}
        pageSize={resource.data?.pageSize ?? PAGE_SIZE}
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
        title={t('persons.create')}
        submitLabel={t('common.create')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setCreating(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          try {
            await client.createPerson({
              displayName: displayName.trim(),
              legalName: blankToNull(legalName),
              employeeNo: blankToNull(createEmployeeNo),
              username: blankToNull(username),
              email: blankToNull(createEmail),
              mobile: blankToNull(mobile),
            });
            setCreating(false);
            setDisplayName('');
            setLegalName('');
            setCreateEmployeeNo('');
            setUsername('');
            setCreateEmail('');
            setMobile('');
            resource.reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='create-name'
          label={t('persons.displayName')}
          value={displayName}
          required
          onChange={setDisplayName}
        />
        <TextField
          id='create-legal-name'
          label={t('persons.legalName')}
          value={legalName}
          onChange={setLegalName}
        />
        <TextField
          id='create-employee'
          label={t('persons.employeeNo')}
          value={createEmployeeNo}
          onChange={setCreateEmployeeNo}
        />
        <TextField
          id='create-username'
          label={t('persons.username')}
          value={username}
          onChange={setUsername}
        />
        <TextField
          id='create-email'
          label={t('common.email')}
          value={createEmail}
          onChange={setCreateEmail}
        />
        <TextField
          id='create-mobile'
          label={t('persons.mobile')}
          value={mobile}
          onChange={setMobile}
        />
      </FormDialog>
      <Outlet />
    </PageContainer>
  );
}
