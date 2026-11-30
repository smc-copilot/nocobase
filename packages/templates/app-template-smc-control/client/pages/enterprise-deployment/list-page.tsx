import { ApiClientError, createUuid, useApiClient } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { Link } from 'react-router';

import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';

import {
  formField,
  runtimeFromOperation,
  type DeploymentBinding,
  type DeploymentOperation,
  type PublisherAssignment,
  type RuntimeLabel,
} from './model.js';

const RESOURCE = {
  resource: { type: 'enterpriseDeployment', id: 'enterpriseDeployment' },
} as const;

const RUNTIMES: readonly RuntimeLabel[] = [
  'unknown',
  'queued',
  'starting',
  'running',
  'stopped',
  'failed',
  'waiting',
  'degraded',
];

interface ListedBinding extends DeploymentBinding {
  readonly runtime: RuntimeLabel;
  readonly operator: string | null;
  readonly version: string | null;
  readonly deployedAt: string | null;
  readonly publishers: readonly string[];
}

export default function EnterpriseDeploymentsPage(): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const manage = useCan({ ...RESOURCE, action: 'manage' });
  const [rows, setRows] = useState<ListedBinding[] | undefined>();
  const [error, setError] = useState<unknown>();
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [reload, setReload] = useState(0);
  const [app, setApp] = useState('');
  const [environment, setEnvironment] = useState('');
  const [runtime, setRuntime] = useState('');
  const [bindingStatus, setBindingStatus] = useState('');
  const [publisher, setPublisher] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api
      .request<{ data: DeploymentBinding[] }>({
        path: 'enterpriseDeployment/bindings',
        query: { page: 1, pageSize: 50 },
        signal: controller.signal,
      })
      .then(async ({ data }) => {
        const listed = await Promise.all(
          data.map(async (binding) => {
            const operations = await api
              .request<{ data: DeploymentOperation[] }>({
                path: `enterpriseDeployment/bindings/${binding.bindingId}/operations`,
                query: { page: 1, pageSize: 1 },
                signal: controller.signal,
              })
              .then((page) => page.data)
              .catch(() => [] as DeploymentOperation[]);
            const publishers = await api
              .request<{ data: PublisherAssignment[] }>({
                path: `enterpriseDeployment/bindings/${binding.bindingId}/publishers`,
                signal: controller.signal,
              })
              .then((page) => page.data.map((item) => item.userId))
              .catch(() => [] as string[]);
            const latest = operations[0];
            const version = latest?.externalRefs.releaseId;
            return {
              ...binding,
              runtime: runtimeFromOperation(latest),
              operator: latest?.actorId ?? null,
              version: typeof version === 'string' ? version : null,
              deployedAt: latest?.createdAt ?? null,
              publishers,
            };
          }),
        );
        if (!controller.signal.aborted) setRows(listed);
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) setError(caught);
      });
    return () => controller.abort();
  }, [api, reload]);

  const status = error instanceof ApiClientError ? error.status : undefined;
  const filtered = (rows ?? []).filter((row) => {
    if (app && !row.logicalAppId.toLowerCase().includes(app.toLowerCase())) {
      return false;
    }
    if (environment && row.environmentId !== environment) return false;
    if (bindingStatus && row.status !== bindingStatus) return false;
    if (runtime && row.runtime !== runtime) return false;
    if (
      publisher &&
      !row.publishers.some((userId) =>
        userId.toLowerCase().includes(publisher.toLowerCase()),
      )
    ) {
      return false;
    }
    return true;
  });

  const createBinding = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const identityMode = formField(form, 'identityMode', 'enterprise');
    const hubDeploymentId = formField(form, 'hubDeploymentId').trim();
    const releaseAppId = formField(form, 'releaseAppId').trim();
    if (identityMode === 'enterprise' && !hubDeploymentId) {
      setNotice(undefined);
      setFormError(t('enterpriseDeployment.form.hubDeploymentRequired'));
      return;
    }
    setFormError(undefined);
    setError(undefined);
    void api
      .request({
        method: 'POST',
        path: 'enterpriseDeployment/bindings',
        headers: { 'idempotency-key': createUuid() },
        json: {
          appId: formField(form, 'appId').trim(),
          environmentId: formField(form, 'environmentId').trim(),
          identityMode,
          publicBaseUrl: formField(form, 'publicBaseUrl').trim(),
          ...(hubDeploymentId ? { hubDeploymentId } : {}),
          ...(releaseAppId ? { releaseAppId } : {}),
        },
      })
      .then(
        () => {
          setNotice('created');
          setFormError(undefined);
          setReload((value) => value + 1);
        },
        () => {
          setNotice(undefined);
          setFormError(t('enterpriseDeployment.failed'));
        },
      );
  };

  return (
    <PageContainer className='flex flex-col gap-4'>
      <PageHeader
        title={t('enterpriseDeployment.title')}
        description={t('enterpriseDeployment.description')}
      />
      {manage.can ? (
        <form
          className='flex flex-wrap items-end gap-2'
          onSubmit={createBinding}
        >
          <label className='flex flex-col gap-1 text-sm'>
            {t('enterpriseDeployment.form.appId')}
            <Input name='appId' required />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            {t('enterpriseDeployment.form.environmentId')}
            <Input name='environmentId' required />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            {t('enterpriseDeployment.form.identityMode')}
            <select
              name='identityMode'
              className='h-8 rounded-lg border border-input bg-transparent px-2 text-sm'
              defaultValue='enterprise'
            >
              <option value='enterprise'>enterprise</option>
              <option value='local'>local</option>
            </select>
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            {t('enterpriseDeployment.form.publicBaseUrl')}
            <Input name='publicBaseUrl' type='url' required />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            {t('enterpriseDeployment.form.hubDeploymentId')}
            <Input name='hubDeploymentId' />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            {t('enterpriseDeployment.releaseApp')}
            <Input name='releaseAppId' />
          </label>
          <Button type='submit'>
            {t('enterpriseDeployment.actions.create')}
          </Button>
          {formError ? <p role='alert'>{formError}</p> : null}
        </form>
      ) : null}
      {notice ? (
        <p role='status'>{t(`enterpriseDeployment.notices.${notice}`)}</p>
      ) : null}
      <div className='grid gap-3 sm:grid-cols-5'>
        <label className='flex flex-col gap-1 text-sm'>
          {t('enterpriseDeployment.app')}
          <Input value={app} onChange={(event) => setApp(event.target.value)} />
        </label>
        <label className='flex flex-col gap-1 text-sm'>
          {t('enterpriseDeployment.environment')}
          <Input
            value={environment}
            onChange={(event) => setEnvironment(event.target.value)}
          />
        </label>
        <label className='flex flex-col gap-1 text-sm'>
          {t('enterpriseDeployment.runtimeStatus')}
          <select
            className='h-8 rounded-lg border border-input bg-transparent px-2 text-sm'
            value={runtime}
            onChange={(event) => setRuntime(event.target.value)}
          >
            <option value=''>{t('enterpriseDeployment.all')}</option>
            {RUNTIMES.map((item) => (
              <option key={item} value={item}>
                {t(`enterpriseDeployment.runtime.${item}`)}
              </option>
            ))}
          </select>
        </label>
        <label className='flex flex-col gap-1 text-sm'>
          {t('enterpriseDeployment.bindingStatus')}
          <select
            className='h-8 rounded-lg border border-input bg-transparent px-2 text-sm'
            value={bindingStatus}
            onChange={(event) => setBindingStatus(event.target.value)}
          >
            <option value=''>{t('enterpriseDeployment.all')}</option>
            {(['pending', 'active', 'disabled', 'needsReview'] as const).map(
              (item) => (
                <option key={item} value={item}>
                  {t(`enterpriseDeployment.binding.${item}`)}
                </option>
              ),
            )}
          </select>
        </label>
        <label className='flex flex-col gap-1 text-sm'>
          {t('enterpriseDeployment.publisher')}
          <Input
            value={publisher}
            onChange={(event) => setPublisher(event.target.value)}
          />
        </label>
      </div>
      {status === 403 ? (
        <p role='alert'>{t('enterpriseDeployment.forbidden')}</p>
      ) : error ? (
        <p role='alert'>{t('enterpriseDeployment.failed')}</p>
      ) : rows === undefined ? (
        <p role='status'>{t('enterpriseDeployment.loading')}</p>
      ) : filtered.length === 0 ? (
        <p>{t('enterpriseDeployment.empty')}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('enterpriseDeployment.app')}</TableHead>
              <TableHead>{t('enterpriseDeployment.environment')}</TableHead>
              <TableHead>{t('enterpriseDeployment.releaseApp')}</TableHead>
              <TableHead>{t('enterpriseDeployment.host')}</TableHead>
              <TableHead>{t('enterpriseDeployment.currentVersion')}</TableHead>
              <TableHead>{t('enterpriseDeployment.runtimeStatus')}</TableHead>
              <TableHead>{t('enterpriseDeployment.bindingStatus')}</TableHead>
              <TableHead>{t('enterpriseDeployment.lastDeployment')}</TableHead>
              <TableHead>{t('enterpriseDeployment.operator')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((row) => (
              <TableRow key={row.bindingId}>
                <TableCell>
                  <Link to={`/enterprise-deployments/${row.bindingId}`}>
                    {row.logicalAppId}
                  </Link>
                </TableCell>
                <TableCell>{row.environmentId}</TableCell>
                <TableCell>{row.releaseAppId ?? '—'}</TableCell>
                <TableCell>{row.hostScopeId}</TableCell>
                <TableCell>{row.version ?? '—'}</TableCell>
                <TableCell>
                  {t(`enterpriseDeployment.runtime.${row.runtime}`)}
                </TableCell>
                <TableCell>
                  {t(`enterpriseDeployment.binding.${row.status}`)}
                </TableCell>
                <TableCell>{row.deployedAt ?? '—'}</TableCell>
                <TableCell>{row.operator ?? '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </PageContainer>
  );
}
