import { IDENTITY_HUB_NAMESPACE } from '../../namespace.js';
import { useHubClient } from '../../hooks/use-hub.js';
import { blankToNull } from '../../lib/subject.js';
import { TextField } from '../../components/fields.js';
import { FormDialog } from '../../components/form-dialog.js';
import { ErrorText } from '../../components/resource-table.js';
import { Button } from '../../components/ui/button.js';
import { useTranslation } from '@nocobase/i18n/client';
import { type ReactElement, useState } from 'react';

import { usePersonOutlet } from './context.js';

function Row({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string | null;
}): ReactElement {
  return (
    <div className='grid gap-1 border-b py-3 sm:grid-cols-3'>
      <dt className='text-sm text-muted-foreground'>{label}</dt>
      <dd className='text-sm sm:col-span-2'>
        {value && value.length > 0 ? value : '—'}
      </dd>
    </div>
  );
}

export default function PersonBasicsPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const client = useHubClient();
  const { detail, reload, canManage } = usePersonOutlet();
  const person = detail.person;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [displayName, setDisplayName] = useState(person.displayName);
  const [legalName, setLegalName] = useState(person.legalName ?? '');
  const [employeeNo, setEmployeeNo] = useState(person.employeeNo ?? '');
  const [merging, setMerging] = useState(false);
  const [survivor, setSurvivor] = useState('');
  const [mergeReason, setMergeReason] = useState('');
  const [username, setUsername] = useState(person.username ?? '');
  const [email, setEmail] = useState(person.email ?? '');
  const [mobile, setMobile] = useState(person.mobile ?? '');
  const act = async (
    action: 'disablePerson' | 'enablePerson' | 'archivePerson',
  ) => {
    setBusy(true);
    setError(undefined);
    try {
      await client[action](person.personId);
      reload();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className='space-y-4'>
      <div className='flex flex-wrap gap-2'>
        {canManage ? (
          <Button
            variant='outline'
            onClick={() => {
              setDisplayName(person.displayName);
              setLegalName(person.legalName ?? '');
              setEmployeeNo(person.employeeNo ?? '');
              setUsername(person.username ?? '');
              setEmail(person.email ?? '');
              setMobile(person.mobile ?? '');
              setEditing(true);
            }}
          >
            {t('common.edit')}
          </Button>
        ) : null}
        {canManage &&
        person.status !== 'disabled' &&
        person.status !== 'archived' ? (
          <Button
            variant='outline'
            disabled={busy}
            onClick={() => {
              void act('disablePerson');
            }}
          >
            {t('persons.disable')}
          </Button>
        ) : null}
        {canManage && person.status === 'disabled' ? (
          <Button
            variant='outline'
            disabled={busy}
            onClick={() => {
              void act('enablePerson');
            }}
          >
            {t('persons.enable')}
          </Button>
        ) : null}
        {canManage && person.status !== 'archived' ? (
          <Button
            variant='destructive'
            disabled={busy}
            onClick={() => {
              void act('archivePerson');
            }}
          >
            {t('persons.archive')}
          </Button>
        ) : null}
        {canManage && person.status !== 'archived' ? (
          <Button
            variant='outline'
            disabled={busy}
            onClick={() => {
              setSurvivor('');
              setMergeReason('');
              setMerging(true);
            }}
          >
            {t('persons.merge')}
          </Button>
        ) : null}
      </div>
      <ErrorText error={error} />
      <dl>
        <Row label={t('common.id')} value={person.personId} />
        <Row label={t('persons.displayName')} value={person.displayName} />
        <Row label={t('persons.legalName')} value={person.legalName} />
        <Row label={t('persons.employeeNo')} value={person.employeeNo} />
        <Row label={t('persons.username')} value={person.username} />
        <Row label={t('common.email')} value={person.email} />
        <Row label={t('persons.mobile')} value={person.mobile} />
        <Row label={t('persons.organization')} value={person.organizationId} />
        <Row label={t('persons.department')} value={person.departmentId} />
      </dl>
      <FormDialog
        open={editing}
        title={t('common.edit')}
        submitLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setEditing(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          try {
            await client.updatePerson(person.personId, {
              displayName: displayName.trim(),
              legalName: blankToNull(legalName),
              employeeNo: blankToNull(employeeNo),
              username: blankToNull(username),
              email: blankToNull(email),
              mobile: blankToNull(mobile),
            });
            setEditing(false);
            reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='edit-name'
          label={t('persons.displayName')}
          value={displayName}
          required
          onChange={setDisplayName}
        />
        <TextField
          id='edit-legal-name'
          label={t('persons.legalName')}
          value={legalName}
          onChange={setLegalName}
        />
        <TextField
          id='edit-employee'
          label={t('persons.employeeNo')}
          value={employeeNo}
          onChange={setEmployeeNo}
        />
        <TextField
          id='edit-username'
          label={t('persons.username')}
          value={username}
          onChange={setUsername}
        />
        <TextField
          id='edit-email'
          label={t('common.email')}
          value={email}
          onChange={setEmail}
        />
        <TextField
          id='edit-mobile'
          label={t('persons.mobile')}
          value={mobile}
          onChange={setMobile}
        />
      </FormDialog>
      <FormDialog
        open={merging}
        title={t('persons.merge')}
        submitLabel={t('persons.merge')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setMerging(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          try {
            await client.mergePerson(person.personId, {
              survivorPersonId: survivor.trim(),
              reason: blankToNull(mergeReason),
            });
            setMerging(false);
            reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='merge-survivor'
          label={t('persons.survivor')}
          value={survivor}
          required
          onChange={setSurvivor}
        />
        <TextField
          id='merge-reason'
          label={t('persons.mergeReason')}
          value={mergeReason}
          onChange={setMergeReason}
        />
      </FormDialog>
    </section>
  );
}
