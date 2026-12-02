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
import { Label } from '../../components/ui/label.js';
import { Textarea } from '../../components/ui/textarea.js';
import { Button } from '../../components/ui/button.js';
import type { HubRole } from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo, useState } from 'react';

export default function RolesPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const client = useHubClient();
  const canManage = useHubManage('identityHub.roles');
  const apps = useHubResource('iam-apps', (hub) =>
    hub.listApps({ page: 1, pageSize: 100 }),
  );
  const [appId, setAppId] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [roleKey, setRoleKey] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [permissionsText, setPermissionsText] = useState(
    '[{"resourceKey":"records","actionKey":"read"}]',
  );
  const [packageName, setPackageName] = useState('');
  const [appVersion, setAppVersion] = useState('0.0.0');
  const [manifestVersion, setManifestVersion] = useState('1');
  const [manifestText, setManifestText] = useState(
    '[{"resource":"records","name":"Records","actions":[{"key":"read","name":"Read"}]}]',
  );
  const [registering, setRegistering] = useState(false);
  const manifest = useHubResource(`manifest:${appId}`, (hub) =>
    appId ? hub.getManifest(appId).catch(() => null) : Promise.resolve(null),
  );
  const roles = useHubResource(`roles:${appId}`, (hub) =>
    appId
      ? hub.listRoles(appId, { page: 1, pageSize: 100 })
      : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 100 }),
  );
  const columns = useMemo<ColumnDef<HubRole, unknown>[]>(
    () => [
      { accessorKey: 'roleKey', header: t('roles.key') },
      { accessorKey: 'displayName', header: t('common.name') },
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
      {
        id: 'permissions',
        header: t('roles.permissions'),
        cell: ({ row }) =>
          row.original.permissions
            .map((item) => `${item.resourceKey}:${item.actionKey}`)
            .join(', ') || '—',
      },
    ],
    [t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('roles.title')}
        description={t('roles.description')}
        actions={
          canManage && appId ? (
            <div className='flex flex-wrap gap-2'>
              <Button
                variant='outline'
                onClick={() => {
                  setRegistering(true);
                  setPackageName(
                    apps.data?.items.find((item) => item.appId === appId)
                      ?.packageName ?? '',
                  );
                }}
              >
                {t('roles.registerManifest')}
              </Button>
              <Button
                onClick={() => {
                  setCreating(true);
                }}
              >
                {t('roles.create')}
              </Button>
            </div>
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
      {apps.loading || manifest.loading || roles.loading ? (
        <LoadingText>{t('common.loading')}</LoadingText>
      ) : null}
      <ErrorText error={apps.error ?? manifest.error ?? roles.error ?? error} />
      {appId ? (
        <p className='text-sm text-muted-foreground'>
          {manifest.data
            ? t('roles.manifestVersion', {
                version: manifest.data.manifestVersion,
              })
            : t('roles.noManifest')}
        </p>
      ) : (
        <p className='text-sm text-muted-foreground'>{t('roles.choose')}</p>
      )}
      {appId ? (
        <ResourceTable
          rows={roles.data?.items ?? []}
          columns={columns}
          empty={t('common.empty')}
        />
      ) : null}
      <FormDialog
        open={registering}
        title={t('roles.registerManifest')}
        submitLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setRegistering(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          setError(undefined);
          try {
            const permissions = JSON.parse(manifestText) as unknown;
            if (!Array.isArray(permissions)) {
              throw new Error(t('roles.jsonArray'));
            }
            await client.registerManifest(appId, {
              packageName: packageName.trim(),
              appVersion: appVersion.trim() || '0.0.0',
              manifestVersion: Number(manifestVersion),
              permissions: permissions as never,
            });
            setRegistering(false);
            manifest.reload();
          } catch (cause) {
            setError(cause);
            throw cause;
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='manifest-package'
          label={t('apps.packageName')}
          value={packageName}
          required
          onChange={setPackageName}
        />
        <TextField
          id='manifest-app-version'
          label={t('roles.appVersion')}
          value={appVersion}
          onChange={setAppVersion}
        />
        <TextField
          id='manifest-version'
          label={t('roles.manifestVersionLabel')}
          value={manifestVersion}
          required
          onChange={setManifestVersion}
        />
        <div className='grid gap-1.5'>
          <Label htmlFor='manifest-json'>{t('roles.manifestJson')}</Label>
          <Textarea
            id='manifest-json'
            value={manifestText}
            onChange={(event) => {
              setManifestText(event.target.value);
            }}
          />
        </div>
      </FormDialog>
      <FormDialog
        open={creating}
        title={t('roles.create')}
        submitLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setCreating(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          setError(undefined);
          try {
            const permissions = JSON.parse(permissionsText) as unknown;
            if (!Array.isArray(permissions) || permissions.length === 0) {
              throw new Error(t('roles.jsonArray'));
            }
            await client.createRole(appId, {
              roleKey: roleKey.trim(),
              displayName: displayName.trim(),
              permissions: permissions as never,
            });
            setCreating(false);
            setRoleKey('');
            setDisplayName('');
            roles.reload();
          } catch (cause) {
            setError(cause);
            throw cause;
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField
          id='role-key'
          label={t('roles.key')}
          value={roleKey}
          required
          onChange={setRoleKey}
        />
        <TextField
          id='role-name'
          label={t('common.name')}
          value={displayName}
          required
          onChange={setDisplayName}
        />
        <div className='grid gap-1.5'>
          <Label htmlFor='role-permissions'>{t('roles.permissionsJson')}</Label>
          <Textarea
            id='role-permissions'
            value={permissionsText}
            onChange={(event) => {
              setPermissionsText(event.target.value);
            }}
          />
        </div>
      </FormDialog>
    </PageContainer>
  );
}
