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
import {
  ErrorText,
  LoadingText,
  ResourceTable,
} from '../../components/resource-table.js';
import { Button } from '../../components/ui/button.js';
import type { HubPolicy } from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import type { ColumnDef } from '@tanstack/react-table';
import { type ReactElement, useMemo, useState } from 'react';

export default function PoliciesPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const client = useHubClient();
  const canManage = useHubManage('identityHub.policies');
  const apps = useHubResource('iam-apps', (hub) =>
    hub.listApps({ page: 1, pageSize: 100 }),
  );
  const [appId, setAppId] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [deploymentId, setDeploymentId] = useState('');
  const [reason, setReason] = useState('');
  const deployments = useHubResource(`policy-deployments:${appId}`, (hub) =>
    appId
      ? hub.listDeployments(appId, { page: 1, pageSize: 100 })
      : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 100 }),
  );
  const policies = useHubResource(`policies:${appId}`, (hub) =>
    appId
      ? hub.listPolicies(appId, { page: 1, pageSize: 50 })
      : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 50 }),
  );
  const columns = useMemo<ColumnDef<HubPolicy, unknown>[]>(
    () => [
      { accessorKey: 'policyRevision', header: t('policies.revision') },
      { accessorKey: 'deploymentId', header: t('policies.deployment') },
      { accessorKey: 'manifestVersion', header: t('policies.manifest') },
      { accessorKey: 'policyDigest', header: t('policies.digest') },
      { accessorKey: 'publishedAt', header: t('policies.publishedAt') },
    ],
    [t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('policies.title')}
        description={t('policies.description')}
        actions={
          canManage && appId ? (
            <Button
              onClick={() => {
                setPublishing(true);
              }}
            >
              {t('policies.publish')}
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
      {apps.loading || deployments.loading || policies.loading ? (
        <LoadingText>{t('common.loading')}</LoadingText>
      ) : null}
      <ErrorText
        error={apps.error ?? deployments.error ?? policies.error ?? error}
      />
      {appId ? (
        <ResourceTable
          rows={policies.data?.items ?? []}
          columns={columns}
          empty={t('common.empty')}
        />
      ) : (
        <p className='text-sm text-muted-foreground'>{t('roles.choose')}</p>
      )}
      <FormDialog
        open={publishing}
        title={t('policies.publish')}
        submitLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onClose={() => {
          setPublishing(false);
        }}
        onSubmit={async () => {
          setBusy(true);
          setError(undefined);
          try {
            await client.publishPolicy(appId, {
              deploymentId: deploymentId || undefined,
              reason: blankToNull(reason),
            });
            setPublishing(false);
            setReason('');
            policies.reload();
          } catch (cause) {
            setError(cause);
            throw cause;
          } finally {
            setBusy(false);
          }
        }}
      >
        <ChoiceField
          label={t('policies.deployment')}
          value={deploymentId || 'all'}
          options={[
            { value: 'all', label: t('policies.allDeployments') },
            ...(deployments.data?.items ?? []).map((deployment) => ({
              value: deployment.deploymentId,
              label: `${deployment.environment} (${deployment.deploymentId})`,
            })),
          ]}
          onChange={(next) => {
            setDeploymentId(next === 'all' ? '' : next);
          }}
        />
        <TextField
          id='policy-reason'
          label={t('policies.reason')}
          value={reason}
          onChange={setReason}
        />
      </FormDialog>
    </PageContainer>
  );
}
