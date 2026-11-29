import { ApiClientError, useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useEffect, useState, type ReactElement } from 'react';

const namespace = '@nocobase/app-plugin-enterprise-identity-client';

interface BindingView {
  readonly personId: string;
  readonly deploymentId: string;
  readonly appId: string;
  readonly status: string;
  readonly personRevision: number;
  readonly membershipRevision: number;
}

/** Personal settings page for the signed-in user's person binding. */
export function IdentityPage(): ReactElement {
  const { t } = useTranslation(namespace);
  const api = useApiClient();
  const [binding, setBinding] = useState<BindingView | null>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    void api
      .request<{ data: BindingView }>({ path: 'identityClient/me' })
      .then(({ data }) => {
        if (current) setBinding(data);
      })
      .catch((error: unknown) => {
        if (!current) return;
        if (error instanceof ApiClientError && error.status === 404) {
          setBinding(null);
          return;
        }
        setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [api]);

  return (
    <section className='mx-auto flex max-w-lg flex-col gap-4 p-6'>
      <h1 className='text-xl font-semibold'>{t('identity.title')}</h1>
      <p className='text-sm text-muted-foreground'>
        {t('identity.description')}
      </p>
      {failed ? <p>{t('identity.loadError')}</p> : null}
      {binding === undefined && !failed ? <p>{t('identity.loading')}</p> : null}
      {binding === null ? <p>{t('identity.unbound')}</p> : null}
      {binding ? (
        <dl className='grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm'>
          <dt>{t('identity.person')}</dt>
          <dd>{binding.personId}</dd>
          <dt>{t('identity.deployment')}</dt>
          <dd>{binding.deploymentId}</dd>
          <dt>{t('identity.app')}</dt>
          <dd>{binding.appId}</dd>
          <dt>{t('identity.status')}</dt>
          <dd>{binding.status}</dd>
          <dt>{t('identity.personRevision')}</dt>
          <dd>{binding.personRevision}</dd>
          <dt>{t('identity.membershipRevision')}</dt>
          <dd>{binding.membershipRevision}</dd>
        </dl>
      ) : null}
    </section>
  );
}

export default IdentityPage;
