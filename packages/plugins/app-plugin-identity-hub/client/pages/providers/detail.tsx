import { IDENTITY_HUB_NAMESPACE } from '../../namespace.js';
import {
  useHubClient,
  useHubManage,
  useHubResource,
} from '../../hooks/use-hub.js';
import { PageContainer } from '../../components/page-container.js';
import { PageHeader } from '../../components/page-header.js';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '../../components/ui/alert.js';
import { Button } from '../../components/ui/button.js';
import { ErrorText, LoadingText } from '../../components/resource-table.js';
import { RecordStatus } from '../../components/record-status.js';
import type { ProviderHealth } from '../../identity-hub-client.js';
import { useTranslation } from '@nocobase/i18n/client';
import { type ReactElement, useState } from 'react';
import { useParams } from 'react-router';

export default function ProviderDetailPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const { providerId = '' } = useParams();
  const client = useHubClient();
  const canManage = useHubManage('identityHub.providers');
  const resource = useHubResource(`provider:${providerId}`, (hub) =>
    hub.getProvider(providerId),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [health, setHealth] = useState<ProviderHealth>();
  const provider = resource.data;
  return (
    <PageContainer>
      <PageHeader
        title={provider?.displayName ?? t('providers.detail')}
        description={provider?.providerType ?? t('providers.description')}
        actions={
          canManage ? (
            <Button
              disabled={busy || !provider}
              onClick={() => {
                setBusy(true);
                setError(undefined);
                void client
                  .testProvider(providerId)
                  .then((result) => {
                    setHealth(result);
                    resource.reload();
                  })
                  .catch((cause: unknown) => {
                    setError(cause);
                  })
                  .finally(() => {
                    setBusy(false);
                  });
              }}
            >
              {t('providers.test')}
            </Button>
          ) : null
        }
      />
      {resource.loading ? (
        <LoadingText>{t('common.loading')}</LoadingText>
      ) : null}
      <ErrorText error={resource.error ?? error} />
      {health ? (
        <Alert variant={health.ok ? 'default' : 'destructive'}>
          <AlertTitle>
            {health.ok ? t('providers.testOk') : t('providers.testFailed')}
          </AlertTitle>
          <AlertDescription>
            {health.detail ?? health.checkedAt}
          </AlertDescription>
        </Alert>
      ) : null}
      {provider ? (
        <dl className='grid gap-3 text-sm'>
          <div>
            <dt className='text-muted-foreground'>{t('common.id')}</dt>
            <dd>{provider.providerId}</dd>
          </div>
          <div>
            <dt className='text-muted-foreground'>{t('providers.issuer')}</dt>
            <dd>{provider.issuer ?? '—'}</dd>
          </div>
          <div>
            <dt className='text-muted-foreground'>{t('providers.enabled')}</dt>
            <dd>
              <RecordStatus
                status={provider.enabled ? 'enabled' : 'disabled'}
                label={t(`status.${provider.enabled ? 'enabled' : 'disabled'}`)}
              />
            </dd>
          </div>
        </dl>
      ) : null}
    </PageContainer>
  );
}
