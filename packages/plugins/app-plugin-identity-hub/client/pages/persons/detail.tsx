import { IDENTITY_HUB_NAMESPACE } from '../../namespace.js';
import { useHubManage, useHubResource } from '../../hooks/use-hub.js';
import { PageContainer } from '../../components/page-container.js';
import { PageHeader } from '../../components/page-header.js';
import { ErrorText, LoadingText } from '../../components/resource-table.js';
import { RecordStatus } from '../../components/record-status.js';
import { cn } from 'cn';
import { useTranslation } from '@nocobase/i18n/client';
import type { ReactElement } from 'react';
import {
  NavLink,
  Navigate,
  Outlet,
  useLocation,
  useParams,
  useResolvedPath,
} from 'react-router';

import { type PersonOutlet } from './context.js';

const TABS = ['basics', 'identities', 'memberships', 'audit'] as const;

export default function PersonDetailPage(): ReactElement {
  const { t } = useTranslation(IDENTITY_HUB_NAMESPACE);
  const { personId = '' } = useParams();
  const location = useLocation();
  const parent = useResolvedPath('.').pathname.replace(/\/$/u, '');
  const resource = useHubResource(`person:${personId}`, (client) =>
    client.getPersonDetail(personId),
  );
  const canManage = useHubManage('identityHub.persons');
  const canManageIdentities = useHubManage('identityHub.identities');
  const here = location.pathname.replace(/\/$/u, '');
  if (here === parent) {
    return <Navigate to='basics' replace />;
  }
  const person = resource.data?.person;
  const outlet: PersonOutlet | undefined = resource.data
    ? {
        detail: resource.data,
        reload: resource.reload,
        canManage,
        canManageIdentities,
      }
    : undefined;
  return (
    <PageContainer>
      <PageHeader
        title={person?.displayName ?? t('persons.detail')}
        description={person?.email ?? t('persons.description')}
        actions={
          person ? (
            <RecordStatus
              status={person.status}
              label={t(`status.${person.status}`)}
            />
          ) : null
        }
      />
      <nav className='flex flex-wrap gap-2 border-b'>
        {TABS.map((tab) => (
          <NavLink
            key={tab}
            to={tab}
            className={({ isActive }) =>
              cn(
                '-mb-px border-b-2 px-3 py-2 text-sm',
                isActive
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground',
              )
            }
          >
            {t(`persons.tabs.${tab}`)}
          </NavLink>
        ))}
      </nav>
      {resource.loading ? (
        <LoadingText>{t('common.loading')}</LoadingText>
      ) : null}
      <ErrorText error={resource.error} />
      {outlet ? <Outlet context={outlet} /> : null}
    </PageContainer>
  );
}
