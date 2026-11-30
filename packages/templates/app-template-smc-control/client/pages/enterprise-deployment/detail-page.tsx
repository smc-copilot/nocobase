import {
  ApiClientError,
  createUuid,
  useApiClient,
  usePageBreadcrumb,
} from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { useParams } from 'react-router';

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
  textRef,
  type DeploymentBinding,
  type DeploymentOperation,
  type PublisherAssignment,
} from './model.js';

const RESOURCE = {
  resource: { type: 'enterpriseDeployment', id: 'enterpriseDeployment' },
} as const;

export default function EnterpriseDeploymentDetailPage(): ReactElement {
  const { bindingId = '' } = useParams();
  const { t } = useTranslation();
  const api = useApiClient();
  const operate = useCan({ ...RESOURCE, action: 'operate' });
  const manage = useCan({ ...RESOURCE, action: 'manage' });
  const [binding, setBinding] = useState<DeploymentBinding | undefined>();
  const [operations, setOperations] = useState<DeploymentOperation[]>([]);
  const [publishers, setPublishers] = useState<
    PublisherAssignment[] | 'hidden'
  >([]);
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState<string | undefined>();

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    Promise.all([
      api.request<{ data: DeploymentBinding }>({
        path: `enterpriseDeployment/bindings/${bindingId}`,
        signal,
      }),
      api.request<{ data: DeploymentOperation[] }>({
        path: `enterpriseDeployment/bindings/${bindingId}/operations`,
        query: { page: 1, pageSize: 20 },
        signal,
      }),
      api
        .request<{ data: PublisherAssignment[] }>({
          path: `enterpriseDeployment/bindings/${bindingId}/publishers`,
          signal,
        })
        .then((page) => page.data)
        .catch((caught: unknown) => {
          if (caught instanceof ApiClientError && caught.status === 403) {
            return 'hidden' as const;
          }
          throw caught;
        }),
    ])
      .then(([bindingPage, operationPage, publisherPage]) => {
        if (signal.aborted) return;
        setBinding(bindingPage.data);
        setOperations(operationPage.data);
        setPublishers(publisherPage);
      })
      .catch((caught: unknown) => {
        if (!signal.aborted) setError(caught);
      });
    return () => controller.abort();
  }, [api, bindingId]);

  const latest = operations[0];
  const runtime = runtimeFromOperation(latest);
  const status = error instanceof ApiClientError ? error.status : undefined;
  usePageBreadcrumb([
    { label: t('enterpriseDeployment.title'), to: '/enterprise-deployments' },
    {
      label: binding?.logicalAppId ?? t('enterpriseDeployment.detail'),
    },
  ]);

  const run = (type: 'deploy' | 'upgrade' | 'rollback' | 'restart') => {
    return (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const releaseId = formField(form, 'releaseId');
      const checksum = formField(form, 'checksum');
      const sourceCommit = formField(form, 'sourceCommit');
      const target = formField(form, 'target');
      const parameters =
        type === 'restart'
          ? { reason: 'restart', runtimeRevision: binding?.lifecycleRevision }
          : type === 'rollback'
            ? { targetReleaseExecutionId: target }
            : { releaseId, checksum, sourceCommit };
      setNotice(undefined);
      void api
        .request({
          method: 'POST',
          path: `enterpriseDeployment/bindings/${bindingId}/operations`,
          headers: { 'idempotency-key': createUuid() },
          json: {
            type,
            expectedRevision: binding?.lifecycleRevision ?? 1,
            parameters,
          },
        })
        .then(
          () => setNotice(type),
          (caught: unknown) => setError(caught),
        );
    };
  };

  const assign = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void api
      .request({
        method: 'POST',
        path: `enterpriseDeployment/bindings/${bindingId}/publishers`,
        json: {
          userId: formField(form, 'userId'),
          role: formField(form, 'role', 'publisher'),
        },
      })
      .then(
        () => setNotice('assign'),
        (caught: unknown) => setError(caught),
      );
  };

  const recover = (operationId: string) => {
    setNotice(undefined);
    void api
      .request({
        method: 'POST',
        path: `enterpriseDeployment/operations/${operationId}/reconcile`,
        headers: { 'idempotency-key': createUuid() },
        json: { reason: 'manual recovery' },
      })
      .then(
        () => setNotice('recovered'),
        (caught: unknown) => setError(caught),
      );
  };

  const retry = (operationId: string) => {
    if (!binding) return;
    setNotice(undefined);
    void api
      .request({
        method: 'POST',
        path: `enterpriseDeployment/operations/${operationId}/retry`,
        headers: { 'idempotency-key': createUuid() },
        json: {
          expectedRevision: binding.lifecycleRevision,
          reason: 'safe retry',
        },
      })
      .then(
        () => setNotice('retried'),
        (caught: unknown) => setError(caught),
      );
  };

  return (
    <PageContainer className='flex flex-col gap-6'>
      <PageHeader
        title={binding?.logicalAppId ?? t('enterpriseDeployment.detail')}
      />
      {status === 403 ? (
        <p role='alert'>{t('enterpriseDeployment.forbidden')}</p>
      ) : error ? (
        <p role='alert'>{t('enterpriseDeployment.failed')}</p>
      ) : binding === undefined ? (
        <p role='status'>{t('enterpriseDeployment.loading')}</p>
      ) : (
        <>
          <section className='flex flex-col gap-2'>
            <h2 className='text-base font-medium'>
              {t('enterpriseDeployment.sections.app')}
            </h2>
            <p>
              {t('enterpriseDeployment.app')}: {binding.logicalAppId}
            </p>
            <p>
              {t('enterpriseDeployment.releaseApp')}:{' '}
              {binding.releaseAppId ?? '—'}
            </p>
          </section>
          <section className='flex flex-col gap-2'>
            <h2 className='text-base font-medium'>
              {t('enterpriseDeployment.sections.environment')}
            </h2>
            <p>
              {t('enterpriseDeployment.environment')}: {binding.environmentId}
            </p>
            <p>
              {t('enterpriseDeployment.hubDeployment')}:{' '}
              {binding.hubDeploymentId ?? '—'}
            </p>
            <p>
              {t('enterpriseDeployment.bindingStatus')}:{' '}
              {t(`enterpriseDeployment.binding.${binding.status}`)}
            </p>
          </section>
          <section className='flex flex-col gap-2'>
            <h2 className='text-base font-medium'>
              {t('enterpriseDeployment.sections.publishers')}
            </h2>
            {publishers === 'hidden' || !manage.can ? (
              <p>{t('enterpriseDeployment.publishersHidden')}</p>
            ) : (
              <>
                <ul>
                  {publishers.map((publisher) => (
                    <li key={publisher.assignmentId}>
                      {publisher.userId} ({publisher.role})
                    </li>
                  ))}
                </ul>
                <form
                  className='flex flex-wrap items-end gap-2'
                  onSubmit={assign}
                >
                  <label className='flex flex-col gap-1 text-sm'>
                    {t('enterpriseDeployment.form.userId')}
                    <Input name='userId' required />
                  </label>
                  <label className='flex flex-col gap-1 text-sm'>
                    {t('enterpriseDeployment.form.role')}
                    <select
                      name='role'
                      className='h-8 rounded-lg border border-input bg-transparent px-2 text-sm'
                      defaultValue='publisher'
                    >
                      <option value='publisher'>
                        {t('enterpriseDeployment.roles.publisher')}
                      </option>
                      <option value='observer'>
                        {t('enterpriseDeployment.roles.observer')}
                      </option>
                    </select>
                  </label>
                  <Button type='submit'>
                    {t('enterpriseDeployment.actions.assign')}
                  </Button>
                </form>
              </>
            )}
          </section>
          <section className='flex flex-col gap-2'>
            <h2 className='text-base font-medium'>
              {t('enterpriseDeployment.sections.timeline')}
            </h2>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    {t('enterpriseDeployment.columns.operation')}
                  </TableHead>
                  <TableHead>
                    {t('enterpriseDeployment.columns.release')}
                  </TableHead>
                  <TableHead>
                    {t('enterpriseDeployment.columns.decision')}
                  </TableHead>
                  <TableHead>
                    {t('enterpriseDeployment.columns.publisher')}
                  </TableHead>
                  <TableHead>
                    {t('enterpriseDeployment.columns.approver')}
                  </TableHead>
                  <TableHead>
                    {t('enterpriseDeployment.columns.started')}
                  </TableHead>
                  <TableHead>
                    {t('enterpriseDeployment.columns.step')}
                  </TableHead>
                  <TableHead>
                    {t('enterpriseDeployment.columns.health')}
                  </TableHead>
                  <TableHead>
                    {t('enterpriseDeployment.columns.state')}
                  </TableHead>
                  <TableHead>
                    {t('enterpriseDeployment.columns.error')}
                  </TableHead>
                  <TableHead>
                    {t('enterpriseDeployment.columns.attempt')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {operations.map((operation) => (
                  <TableRow key={operation.operationId}>
                    <TableCell>{operation.operationId}</TableCell>
                    <TableCell>
                      {textRef(operation.externalRefs, 'releaseId') ?? '—'}
                    </TableCell>
                    <TableCell>
                      {textRef(operation.externalRefs, 'decisionId') ?? '—'}
                    </TableCell>
                    <TableCell>{operation.actorId ?? '—'}</TableCell>
                    <TableCell>
                      {textRef(operation.externalRefs, 'approverId') ?? '—'}
                    </TableCell>
                    <TableCell>{operation.createdAt}</TableCell>
                    <TableCell>{operation.step}</TableCell>
                    <TableCell>
                      {t(
                        `enterpriseDeployment.runtime.${runtimeFromOperation(operation)}`,
                      )}
                    </TableCell>
                    <TableCell>{operation.state}</TableCell>
                    <TableCell>{operation.error?.reason ?? '—'}</TableCell>
                    <TableCell>{operation.attempt}</TableCell>
                    <TableCell>
                      {operate.can && operation.error?.retryable ? (
                        <Button
                          type='button'
                          variant='outline'
                          onClick={() => retry(operation.operationId)}
                        >
                          {t('enterpriseDeployment.actions.retry')}
                        </Button>
                      ) : null}
                      {manage.can && operation.state === 'needsReview' ? (
                        <Button
                          type='button'
                          variant='outline'
                          onClick={() => recover(operation.operationId)}
                        >
                          {t('enterpriseDeployment.actions.recover')}
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {operate.can ? (
              <form
                className='flex flex-wrap items-end gap-2'
                onSubmit={(event) => {
                  const native = event.nativeEvent;
                  const submitter =
                    'submitter' in native ? native.submitter : null;
                  const value =
                    submitter instanceof HTMLButtonElement
                      ? submitter.value
                      : 'deploy';
                  const type =
                    value === 'upgrade' || value === 'rollback'
                      ? value
                      : 'deploy';
                  void run(type)(event);
                }}
              >
                <label className='flex flex-col gap-1 text-sm'>
                  {t('enterpriseDeployment.form.releaseId')}
                  <Input name='releaseId' />
                </label>
                <label className='flex flex-col gap-1 text-sm'>
                  {t('enterpriseDeployment.form.checksum')}
                  <Input name='checksum' />
                </label>
                <label className='flex flex-col gap-1 text-sm'>
                  {t('enterpriseDeployment.form.sourceCommit')}
                  <Input name='sourceCommit' />
                </label>
                <label className='flex flex-col gap-1 text-sm'>
                  {t('enterpriseDeployment.actions.rollback')}
                  <Input name='target' />
                </label>
                <Button type='submit' value='deploy'>
                  {t('enterpriseDeployment.actions.deploy')}
                </Button>
                <Button type='submit' value='upgrade' variant='outline'>
                  {t('enterpriseDeployment.actions.upgrade')}
                </Button>
                <Button type='submit' value='rollback' variant='outline'>
                  {t('enterpriseDeployment.actions.rollback')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => {
                    void api
                      .request({
                        method: 'POST',
                        path: `enterpriseDeployment/bindings/${bindingId}/operations`,
                        headers: { 'idempotency-key': createUuid() },
                        json: {
                          type: 'restart',
                          expectedRevision: binding.lifecycleRevision,
                          parameters: { reason: 'restart' },
                        },
                      })
                      .then(
                        () => setNotice('restart'),
                        (caught: unknown) => setError(caught),
                      );
                  }}
                >
                  {t('enterpriseDeployment.actions.restart')}
                </Button>
              </form>
            ) : null}
            {notice ? (
              <p role='status'>{t(`enterpriseDeployment.notices.${notice}`)}</p>
            ) : null}
          </section>
          <section className='flex flex-col gap-2'>
            <h2 className='text-base font-medium'>
              {t('enterpriseDeployment.sections.runtime')}
            </h2>
            <p>
              {t('enterpriseDeployment.host')}: {binding.hostScopeId}
            </p>
            <p>
              {t('enterpriseDeployment.runtimeStatus')}:{' '}
              {t(`enterpriseDeployment.runtime.${runtime}`)}
            </p>
            <p>
              {t('enterpriseDeployment.currentVersion')}:{' '}
              {latest
                ? (textRef(latest.externalRefs, 'releaseId') ?? '—')
                : '—'}
            </p>
          </section>
        </>
      )}
    </PageContainer>
  );
}
