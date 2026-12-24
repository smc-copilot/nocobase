import {
  ApiClientError,
  createUuid,
  useApiClient,
  useToaster,
} from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMemo, useRef, useState, type ReactElement } from 'react';

import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { Alert, AlertTitle } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#components/ui/dropdown-menu';
import { Input } from '#components/ui/input';
import { RadioGroup, RadioGroupItem } from '#components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { announceDataChange } from '#hooks/use-data-changes';
import { ChevronDownIcon } from 'lucide-react';
import { SettingsError, SettingsLoading } from './shared.js';
import { useSettingsData } from './hooks.js';
import { PortalAgentGrantInstallDialog } from './portal-agent-grant-install-dialog.js';
import { usePolledAgentGrantOperation } from './portal-agent-grant-polling.js';
import { AgentGrantResultAlert } from './portal-agent-grant-result.js';
import {
  agentGrantApplicationsPath,
  agentGrantConfigureWeKnoraMcpPath,
  agentGrantOperationPath,
  agentGrantReconcilePath,
  agentGrantResultKind,
  expertStatusText,
  operationNeedsOctopRefresh,
  selectAgentGrantApplications,
  type AgentGrantOperation,
  type EmployeeSyncFilter,
} from './portal-agent-grants-model.js';
import {
  formatTimestamp,
  readApplications,
  readOperation,
} from './portal-agent-grants-parsers.js';
import {
  AGENT_GRANT_FILTER_ALL,
  agentGrantUserKey,
  agentGrantUsersPath,
  filterAgentGrantUsers,
  formatDepartments,
  formatGroupLabel,
  readAgentGrantUsers,
  uniqueDepartments,
} from './portal-agent-users-model.js';
import { isNewApiIssueReceipt } from './member-resources/feedback.js';
import { ResourceReadNotice } from './member-resources/read-notice.js';
import { NewApiResourceDialog } from './member-resources/new-api-dialog.js';
import {
  memberNewApiIssuePath,
  memberUsersPath,
} from './member-resources/paths.js';
import { WeKnoraGatewayDialog } from './member-resources/weknora-gateway-dialog.js';
import {
  weknoraGatewayEntryLabel,
  weknoraGatewayReadyToRead,
  type WeKnoraGatewaySummary,
} from './member-resources/gateway-identity.js';

const MEMBER_RESOURCES = {
  resource: { type: 'settings', id: 'enterpriseAppPortal.memberResources' },
} as const;

const AGENT_GRANTS = {
  resource: { type: 'settings', id: 'enterpriseAppPortal.agentGrants' },
} as const;

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function syncLabel(
  employee: {
    readonly accountExists: boolean;
    readonly disabled: boolean;
    readonly syncedAt: string | null;
  },
  t: (key: string) => string,
): string {
  if (!employee.accountExists) {
    return t('settings.portalAgentGrantsUnsynced');
  }
  if (employee.disabled) {
    return t('settings.portalAgentGrantsAccountDisabled');
  }
  if (employee.syncedAt) return formatTimestamp(employee.syncedAt);
  return t('settings.portalAgentGrantsAccountExistsShort');
}

export default function PortalAgentUsersPage(): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const canConfigure = useCan({ ...AGENT_GRANTS, action: 'configure' }).can;
  const canPreviewResources = useCan({
    ...MEMBER_RESOURCES,
    action: 'preview',
  }).can;
  const canChangeResourceStatus = useCan({
    ...MEMBER_RESOURCES,
    action: 'execute',
  }).can;
  const canIssueNewApi = canChangeResourceStatus;
  const issueLocksRef = useRef(new Set<string>());
  const pendingIssueKeysRef = useRef(new Map<string, string>());
  const [issuingUserId, setIssuingUserId] = useState('');

  const [syncFilter, setSyncFilter] = useState<EmployeeSyncFilter>('all');
  const [appFilter, setAppFilter] = useState(AGENT_GRANT_FILTER_ALL);
  const [departmentFilter, setDepartmentFilter] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [operation, setOperation] = useState<AgentGrantOperation>();
  const flags = useSettingsData<{
    data?: Record<
      string,
      {
        weknora?: string;
        newApi?: string;
        weknoraGateway?: WeKnoraGatewaySummary;
      }
    >;
    meta?: { gatewayConfigured?: boolean };
  }>(memberUsersPath(), {
    active: canPreviewResources,
    scopes: ['memberResources/users'],
  });
  const resourceFlags =
    flags.loading || flags.error ? {} : (flags.data?.data ?? {});
  const [gatewayUserId, setGatewayUserId] = useState('');
  const [newApiUserId, setNewApiUserId] = useState('');
  const mcpLocksRef = useRef(new Set<string>());
  const [pushingMcpKey, setPushingMcpKey] = useState('');

  const usersQuery = useSettingsData<{ data: readonly unknown[] }>(
    agentGrantUsersPath(),
  );
  const applicationsQuery = useSettingsData<{ data: readonly unknown[] }>(
    agentGrantApplicationsPath(),
  );

  const users = useMemo(
    () => readAgentGrantUsers(usersQuery.data ?? { data: [] }),
    [usersQuery.data],
  );
  const instances = useMemo(
    () =>
      selectAgentGrantApplications(
        readApplications(applicationsQuery.data ?? { data: [] }),
      ),
    [applicationsQuery.data],
  );
  const departments = useMemo(() => uniqueDepartments(users), [users]);

  const filtered = useMemo(
    () =>
      filterAgentGrantUsers(users, {
        appCode: appFilter,
        departments: departmentFilter,
        sync: syncFilter,
        query,
      }),
    [appFilter, departmentFilter, query, syncFilter, users],
  );
  const selected = filtered.find(
    (row) => agentGrantUserKey(row) === selectedKey,
  );

  usePolledAgentGrantOperation(operation, setOperation);

  const resourceFlagsReady =
    canPreviewResources &&
    !flags.loading &&
    !flags.error &&
    flags.data?.data !== undefined;

  async function pushOctopMcp(employee: {
    readonly appCode: string;
    readonly appName: string;
    readonly id: string;
    readonly octopUserId: string | null;
  }): Promise<void> {
    const key = agentGrantUserKey(employee);
    if (!canConfigure || mcpLocksRef.current.has(key)) return;
    mcpLocksRef.current.add(key);
    setPushingMcpKey(key);
    try {
      await api.request({
        method: 'POST',
        path: agentGrantConfigureWeKnoraMcpPath(employee.appCode, employee.id),
        json: { expectedOctopUserId: employee.octopUserId },
      });
      toaster.show({
        type: 'success',
        title: t('settings.memberResourceOctopMcpPushed', {
          instance: employee.appName,
        }),
      });
    } catch (error) {
      const unknown =
        error instanceof ApiClientError &&
        error.reason === 'OCTOP_WEKNORA_MCP_OUTCOME_UNKNOWN';
      toaster.show({
        type: 'error',
        title: unknown
          ? t('settings.memberResourceOctopMcpUnknown')
          : errorMessage(error, t('settings.memberResourceOctopMcpFailed')),
      });
    } finally {
      mcpLocksRef.current.delete(key);
      setPushingMcpKey((current) => (current === key ? '' : current));
    }
  }

  async function issueNewApi(casdoorUserId: string): Promise<void> {
    if (!canIssueNewApi) return;
    if (issueLocksRef.current.has(casdoorUserId)) return;
    issueLocksRef.current.add(casdoorUserId);
    setIssuingUserId(casdoorUserId);
    const idemKey =
      pendingIssueKeysRef.current.get(casdoorUserId) ?? createUuid();
    pendingIssueKeysRef.current.set(casdoorUserId, idemKey);
    try {
      const response = await api.request<{ data?: unknown }>({
        method: 'POST',
        path: memberNewApiIssuePath(casdoorUserId),
        headers: { 'idempotency-key': idemKey },
        json: {},
      });
      announceDataChange({ scopes: ['memberResources/users'] });
      if (!isNewApiIssueReceipt(response.data)) {
        toaster.show({
          type: 'warning',
          title: t('settings.memberResourceKeyPending'),
        });
        return;
      }
      pendingIssueKeysRef.current.delete(casdoorUserId);
      toaster.show({
        type: 'success',
        title:
          response.data.action === 'REUSE'
            ? t('settings.memberResourceKeyReused')
            : t('settings.memberResourceKeyCreated'),
      });
    } catch (error) {
      const reason = error instanceof ApiClientError ? error.reason : undefined;
      const unknown =
        error instanceof ApiClientError &&
        (error.status === 503 ||
          reason === 'REMOTE_UNKNOWN' ||
          reason === 'SECRET_UNAVAILABLE' ||
          reason === 'KEY_PERSIST_UNCONFIRMED');
      if (!unknown) pendingIssueKeysRef.current.delete(casdoorUserId);
      if (unknown) {
        announceDataChange({ scopes: ['memberResources/users'] });
      }
      toaster.show({
        type: unknown ? 'warning' : 'error',
        title: unknown
          ? t('settings.memberResourceKeyPending')
          : reason === 'RESOURCE_BUSY' || reason === 'IDEMPOTENCY_CONFLICT'
            ? t('settings.memberResourceKeyBusy')
            : reason === 'CONFIG_MISSING' ||
                reason === 'MODEL_MISSING' ||
                reason === 'ISSUE_POLICY_BLOCKED' ||
                reason === 'GROUP_MISSING'
              ? t('settings.memberResourceKeyConfigFailed')
              : errorMessage(error, t('settings.portalAgentGrantsFillFailed')),
      });
    } finally {
      issueLocksRef.current.delete(casdoorUserId);
      setIssuingUserId((current) => (current === casdoorUserId ? '' : current));
    }
  }

  const instanceItems = useMemo(
    () => [
      {
        value: AGENT_GRANT_FILTER_ALL,
        label: t('settings.portalAgentUsersInstanceAll'),
      },
      ...instances.map((instance) => ({
        value: instance.appCode,
        label: instance.name,
      })),
    ],
    [instances, t],
  );
  const departmentTriggerLabel =
    departmentFilter.length === 0
      ? t('settings.portalAgentUsersDepartmentAll')
      : t('settings.portalAgentUsersDepartmentSelected', {
          count: departmentFilter.length,
        });

  function toggleDepartment(groupId: string, checked: boolean): void {
    setDepartmentFilter((current) => {
      if (checked) {
        return current.includes(groupId) ? current : [...current, groupId];
      }
      return current.filter((id) => id !== groupId);
    });
  }

  function selectRow(key: string): void {
    setSelectedKey(key);
    setDialogOpen(false);
  }

  async function refreshOperation(): Promise<void> {
    if (!operation) return;
    if (operationNeedsOctopRefresh(agentGrantResultKind(operation))) {
      await reconcileOperation();
      return;
    }
    try {
      const response = await api.request<unknown>({
        path: agentGrantOperationPath(operation.id),
      });
      setOperation(readOperation(response));
    } catch (error) {
      toaster.show({
        type: 'error',
        title: errorMessage(error, t('settings.portalAgentGrantsFailed')),
      });
    }
  }

  async function reconcileOperation(): Promise<void> {
    if (!operation) return;
    try {
      const response = await api.request<unknown>({
        method: 'POST',
        path: agentGrantReconcilePath(operation.id),
      });
      setOperation(readOperation(response));
      usersQuery.reload();
    } catch (error) {
      toaster.show({
        type: 'error',
        title: errorMessage(error, t('settings.portalAgentGrantsFailed')),
      });
    }
  }

  if (usersQuery.loading) return <SettingsLoading />;
  if (usersQuery.error) {
    return (
      <SettingsError
        error={usersQuery.error}
        retry={() => usersQuery.reload()}
      />
    );
  }

  const primaryLabel = selected?.accountExists
    ? t('settings.portalAgentGrantsInstallExperts')
    : t('settings.portalAgentUsersInitialize');
  const canOpen = Boolean(selected) && !selected?.disabled && canConfigure;

  return (
    <PageContainer>
      <PageHeader
        title={t('settings.portalAgentUsers')}
        description={t('settings.portalAgentUsersDescription')}
      />
      {canPreviewResources &&
      !flags.loading &&
      (flags.error || !flags.data?.data) ? (
        <ResourceReadNotice
          message={t('settings.memberResourceLoadFailed')}
          reload={flags.reload}
        />
      ) : null}
      {!canConfigure ? (
        <Alert className='mb-4'>
          <AlertTitle>{t('settings.portalAgentGrantsReadOnly')}</AlertTitle>
        </Alert>
      ) : null}

      <div className='mb-3 flex flex-wrap items-center justify-between gap-2'>
        <h2 className='text-sm font-medium'>
          {t('settings.portalAgentUsersCount', { count: filtered.length })}
        </h2>
        <div className='flex flex-wrap items-center justify-end gap-2'>
          <div
            className='inline-flex rounded-md border p-0.5'
            role='group'
            aria-label={t('settings.portalAgentUsersSyncFilter')}
          >
            {(
              [
                ['all', 'settings.portalAgentUsersSyncAll'],
                ['unsynced', 'settings.portalAgentUsersSyncUnsynced'],
                ['synced', 'settings.portalAgentUsersSyncSynced'],
              ] as const
            ).map(([value, labelKey]) => (
              <Button
                key={value}
                type='button'
                size='sm'
                variant={syncFilter === value ? 'secondary' : 'ghost'}
                className='h-7 px-2.5'
                onClick={() => setSyncFilter(value)}
              >
                {t(labelKey)}
              </Button>
            ))}
          </div>
          <Select
            items={instanceItems}
            value={appFilter}
            onValueChange={(value) => {
              const next = String(value ?? '');
              if (next) setAppFilter(next);
            }}
          >
            <SelectTrigger
              className='w-44'
              aria-label={t('settings.portalAgentUsersInstance')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {instanceItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-9 w-44 justify-between font-normal'
                  aria-label={t('settings.portalAgentUsersDepartment')}
                />
              }
            >
              <span className='truncate'>{departmentTriggerLabel}</span>
              <ChevronDownIcon className='size-4 opacity-50' />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align='end'
              className='max-h-72 w-56 overflow-y-auto'
            >
              <DropdownMenuGroup>
                {departmentFilter.length > 0 ? (
                  <>
                    <DropdownMenuItem onClick={() => setDepartmentFilter([])}>
                      {t('settings.portalAgentUsersDepartmentClear')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                ) : null}
                {departments.map((group) => (
                  <DropdownMenuCheckboxItem
                    key={group}
                    checked={departmentFilter.includes(group)}
                    onCheckedChange={(checked) =>
                      toggleDepartment(group, checked === true)
                    }
                  >
                    {formatGroupLabel(group)}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Input
            className='w-48'
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('settings.portalAgentUsersSearch')}
            aria-label={t('settings.portalAgentUsersSearch')}
          />
          <Button
            type='button'
            disabled={!canOpen}
            onClick={() => setDialogOpen(true)}
          >
            {primaryLabel}
          </Button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className='text-sm text-muted-foreground'>
          {t('settings.portalAgentUsersEmpty')}
        </p>
      ) : (
        <div className='max-h-[70vh] overflow-auto rounded-md border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className='w-10' />
                <TableHead>
                  {t('settings.portalAgentUsersColumnUser')}
                </TableHead>
                <TableHead>
                  {t('settings.portalAgentUsersColumnEmail')}
                </TableHead>
                <TableHead>
                  {t('settings.portalAgentUsersColumnAccount')}
                </TableHead>
                <TableHead>
                  {t('settings.portalAgentUsersColumnDepartment')}
                </TableHead>
                <TableHead>
                  {t('settings.portalAgentUsersColumnInstance')}
                </TableHead>
                <TableHead>
                  {t('settings.portalAgentUsersColumnSync')}
                </TableHead>
                <TableHead>
                  {t('settings.portalAgentUsersColumnExperts')}
                </TableHead>
                <TableHead className='w-40'>
                  {t('settings.portalAgentUsersColumnActions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((employee) => {
                const key = agentGrantUserKey(employee);
                const rowSelected = key === selectedKey;
                return (
                  <TableRow
                    key={key}
                    data-state={rowSelected ? 'selected' : undefined}
                    className='cursor-pointer'
                    onClick={() => selectRow(key)}
                  >
                    <TableCell>
                      <RadioGroup value={selectedKey}>
                        <RadioGroupItem value={key} />
                      </RadioGroup>
                    </TableCell>
                    <TableCell className='font-medium'>
                      {employee.displayName}
                    </TableCell>
                    <TableCell className='text-muted-foreground'>
                      {employee.email || '—'}
                    </TableCell>
                    <TableCell>{employee.name}</TableCell>
                    <TableCell>{formatDepartments(employee.groups)}</TableCell>
                    <TableCell>
                      <div className='font-medium'>{employee.appName}</div>
                      <div className='text-xs text-muted-foreground'>
                        {employee.appCode}
                      </div>
                    </TableCell>
                    <TableCell>{syncLabel(employee, t)}</TableCell>
                    <TableCell>
                      {employee.experts.length > 0 ? (
                        <ul className='space-y-1 text-xs'>
                          {employee.experts.map((expert) => (
                            <li key={expert.agentId}>
                              {expert.name || expert.agentId} ({expert.agentId}){' '}
                              ·{' '}
                              {expertStatusText(
                                expert,
                                t('settings.portalAgentGrantsBootstrapPending'),
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : employee.accountExists ? (
                        t('settings.portalAgentGrantsNoExperts')
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>
                      <div className='flex flex-wrap gap-1'>
                        {resourceFlagsReady ? (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            onClick={(event) => {
                              event.stopPropagation();
                              setGatewayUserId(employee.id);
                            }}
                          >
                            {weknoraGatewayEntryLabel(
                              resourceFlags[employee.id]?.weknoraGateway,
                              t,
                            )}
                          </Button>
                        ) : null}
                        {resourceFlagsReady ? (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            disabled={
                              !canConfigure ||
                              pushingMcpKey === key ||
                              !employee.accountExists ||
                              employee.disabled ||
                              !employee.octopUserId ||
                              !weknoraGatewayReadyToRead({
                                canPreview: canPreviewResources,
                                resourceFlagsReady,
                                configured:
                                  flags.data?.meta?.gatewayConfigured === true,
                                summary:
                                  resourceFlags[employee.id]?.weknoraGateway,
                              })
                            }
                            title={
                              !employee.accountExists || !employee.octopUserId
                                ? t('settings.memberResourceOctopMcpUnsynced')
                                : employee.disabled
                                  ? t('settings.memberResourceOctopMcpDisabled')
                                  : !weknoraGatewayReadyToRead({
                                        canPreview: canPreviewResources,
                                        resourceFlagsReady,
                                        configured:
                                          flags.data?.meta
                                            ?.gatewayConfigured === true,
                                        summary:
                                          resourceFlags[employee.id]
                                            ?.weknoraGateway,
                                      })
                                    ? t(
                                        'settings.memberResourceOctopMcpNeedGateway',
                                      )
                                    : undefined
                            }
                            onClick={(event) => {
                              event.stopPropagation();
                              void pushOctopMcp(employee);
                            }}
                          >
                            {pushingMcpKey === key
                              ? t('settings.memberResourceOctopMcpPushing')
                              : t('settings.memberResourceOctopMcp')}
                          </Button>
                        ) : null}
                        {resourceFlagsReady &&
                        resourceFlags[employee.id]?.newApi === 'issued' ? (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            onClick={(event) => {
                              event.stopPropagation();
                              setNewApiUserId(employee.id);
                            }}
                          >
                            {t('settings.memberResourceNewApi')}
                          </Button>
                        ) : null}
                        {resourceFlagsReady &&
                        canIssueNewApi &&
                        resourceFlags[employee.id]?.newApi !== 'issued' ? (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            disabled={issuingUserId === employee.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              void issueNewApi(employee.id);
                            }}
                          >
                            {t('settings.memberResourceCreateNewApi')}
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <div className='mt-4'>
        <AgentGrantResultAlert
          operation={operation}
          onRefresh={() => void refreshOperation()}
          onReconcile={() => void reconcileOperation()}
        />
      </div>

      {selected ? (
        <PortalAgentGrantInstallDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          appCode={selected.appCode}
          employee={selected}
          onCompleted={(created) => {
            setOperation(created);
            usersQuery.reload();
          }}
        />
      ) : null}
      <WeKnoraGatewayDialog
        open={canPreviewResources && gatewayUserId !== ''}
        casdoorUserId={gatewayUserId}
        displayName={
          users.find((row) => row.id === gatewayUserId)?.displayName ?? ''
        }
        summary={resourceFlags[gatewayUserId]?.weknoraGateway}
        hasToken={resourceFlags[gatewayUserId]?.newApi === 'issued'}
        configured={flags.data?.meta?.gatewayConfigured === true}
        canExecute={canChangeResourceStatus}
        canPreview={canPreviewResources}
        resourceFlagsReady={resourceFlagsReady}
        onOpenChange={(open) => {
          if (!open) setGatewayUserId('');
        }}
      />
      <NewApiResourceDialog
        open={canPreviewResources && newApiUserId !== ''}
        casdoorUserId={newApiUserId}
        displayName={
          users.find((row) => row.id === newApiUserId)?.displayName ?? ''
        }
        onOpenChange={(open) => {
          if (!open) setNewApiUserId('');
        }}
      />
    </PageContainer>
  );
}
