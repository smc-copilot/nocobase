import { resolveAppUrl } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import type { ReactElement } from 'react';

const namespace = '@nocobase/app-plugin-enterprise-identity-client';

/** Full-page navigation to the OIDC start route. */
export function LoginPage(): ReactElement {
  const { t } = useTranslation(namespace);
  return (
    <section className='mx-auto flex max-w-lg flex-col gap-4 p-6'>
      <h1 className='text-xl font-semibold'>{t('login.title')}</h1>
      <p className='text-sm text-muted-foreground'>{t('login.description')}</p>
      <a
        className='inline-flex w-fit rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground'
        href={resolveAppUrl('/api/identityClient/login')}
      >
        {t('login.action')}
      </a>
    </section>
  );
}

export default LoginPage;
