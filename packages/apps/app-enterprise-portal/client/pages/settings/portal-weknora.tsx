import { ApiClientError, useApiClient, useToaster } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import {
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useSearchParams } from 'react-router';

import { Alert, AlertDescription, AlertTitle } from '#components/ui/alert';
import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#components/ui/select';
import { Switch } from '#components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';

import { ConfirmAction, SettingsError, SettingsLoading } from './shared.js';
import { useSettingsData, useSettingsLeave } from './hooks.js';
import { SettingsModulePage } from './settings-module-page.js';
import {
  WEKNORA_CAPABILITY_CATEGORIES,
  buildInstanceConfigBody,
  capabilityLabelKey,
  draftFromConfig,
  emptyWeKnoraDraft,
  hasOverallHealthyFlag,
  isDraftDirty,
  readApplications,
  verdictLabelKey,
  weknoraApplicationsPath,
  weknoraCapabilitiesPath,
  weknoraConfirmIdentityPath,
  weknoraDisableManagementPath,
  weknoraInstanceConfigPath,
  weknoraTestConnectionPath,
  type WeKnoraCapabilityCheck,
  type WeKnoraCapabilityReport,
  type WeKnoraCapabilitiesSnapshot,
  type WeKnoraConfigDraft,
  type WeKnoraInstanceConfig,
} from './portal-weknora-model.js';

const WEKNORA = {
  resource: { type: 'settings', id: 'enterpriseAppPortal.weknora' },
} as const;
const NONE = '__none__';
const APP_PARAM = 'app';

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export default function PortalWeknoraPage(): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const [search, setSearch] = useSearchParams();
  const canConfigure = useCan({
    ...WEKNORA,
    action: 'connectionConfig',
  }).can;
  const [appCode, setAppCode] = useState(() => search.get(APP_PARAM) ?? '');
  const generationRef = useRef(0);
  const [edited, setEdited] = useState<WeKnoraConfigDraft | null>(null);
  const [checksByApp, setChecksByApp] = useState<
    Record<string, readonly WeKnoraCapabilityCheck[]>
  >({});
  const [busy, setBusy] = useState<string>();
  const [conflict, setConflict] = useState<{
    readonly appCode: string;
    readonly message: string;
  } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);

  const applicationsQuery = useSettingsData<{ data: readonly unknown[] }>(
    weknoraApplicationsPath(),
  );
  const applications = useMemo(
    () => readApplications(applicationsQuery.data ?? { data: [] }),
    [applicationsQuery.data],
  );
  const selected = applications.find((row) => row.appCode === appCode);

  const configQuery = useSettingsData<{ data: WeKnoraInstanceConfig }>(
    appCode
      ? weknoraInstanceConfigPath(appCode)
      : `${weknoraApplicationsPath()}/_/instanceConfig`,
    { active: Boolean(appCode) },
  );
  const config =
    configQuery.data?.data && configQuery.data.data.appCode === appCode
      ? configQuery.data.data
      : undefined;

  const capabilitiesQuery = useSettingsData<{
    data: WeKnoraCapabilitiesSnapshot;
  }>(
    appCode
      ? weknoraCapabilitiesPath(appCode)
      : `${weknoraApplicationsPath()}/_/capabilities`,
    { active: Boolean(appCode) },
  );
  const capabilities =
    capabilitiesQuery.data?.data && appCode
      ? capabilitiesQuery.data.data
      : undefined;

  const displayedChecks =
    (appCode && checksByApp[appCode]) || capabilities?.checks || [];
  const draft =
    edited ??
    (config && config.appCode === appCode
      ? draftFromConfig(config)
      : emptyWeKnoraDraft);
  const dirty = isDraftDirty(draft, config);
  useSettingsLeave(dirty, Boolean(busy));

  function selectApplication(next: string): void {
    if (next === appCode) return;
    generationRef.current += 1;
    setAppCode(next);
    setEdited(null);
    setConflict(null);
    setConfirmOpen(false);
    setDisableOpen(false);
    const params = new URLSearchParams(search);
    if (next) params.set(APP_PARAM, next);
    else params.delete(APP_PARAM);
    setSearch(params, { replace: true });
  }

  async function save(): Promise<void> {
    if (!appCode) return;
    const gen = generationRef.current;
    const code = appCode;
    setBusy('save');
    try {
      await api.request<{ data: WeKnoraInstanceConfig }>({
        path: weknoraInstanceConfigPath(code),
        method: 'PUT',
        json: buildInstanceConfigBody(draft, config),
      });
      if (generationRef.current !== gen) return;
      setEdited(null);
      setConflict(null);
      toaster.show({
        type: 'success',
        title: t('settings.portalWeknoraConfigSaved'),
      });
      applicationsQuery.reload();
      configQuery.reload();
    } catch (error) {
      if (generationRef.current !== gen) return;
      if (error instanceof ApiClientError && error.status === 409) {
        setConflict({
          appCode: code,
          message: error.message,
        });
        toaster.show({
          type: 'error',
          title: t('settings.portalWeknoraConflict'),
        });
        return;
      }
      toaster.show({
        type: 'error',
        title: errorMessage(error, t('settings.portalWeknoraConfigFailed')),
      });
    } finally {
      if (generationRef.current === gen) setBusy(undefined);
    }
  }

  async function testConnection(): Promise<void> {
    if (!appCode || dirty) return;
    const gen = generationRef.current;
    const code = appCode;
    setBusy('test');
    try {
      const result = await api.request<{ data: WeKnoraCapabilityReport }>({
        path: weknoraTestConnectionPath(code),
        method: 'POST',
        json: config?.revision ? { revision: config.revision } : {},
      });
      if (generationRef.current !== gen) return;
      if (hasOverallHealthyFlag(result.data)) {
        toaster.show({
          type: 'error',
          title: t('settings.portalWeknoraNoOverallHealthy'),
        });
        return;
      }
      setChecksByApp((current) => ({ ...current, [code]: result.data.checks }));
      toaster.show({
        type: 'success',
        title: t('settings.portalWeknoraCheckDone'),
      });
      capabilitiesQuery.reload();
    } catch (error) {
      if (generationRef.current !== gen) return;
      toaster.show({
        type: 'error',
        title: errorMessage(error, t('settings.portalWeknoraCheckFailed')),
      });
    } finally {
      if (generationRef.current === gen) setBusy(undefined);
    }
  }

  async function confirmIdentity(): Promise<void> {
    if (!config?.instanceId) return;
    const gen = generationRef.current;
    setBusy('confirm');
    try {
      await api.request({
        path: weknoraConfirmIdentityPath(config.instanceId),
        method: 'POST',
        json: {
          revision: config.revision,
          expectedIdentityFingerprint:
            config.confirmedIdentity?.fingerprint ?? '',
          candidateIdentityFingerprint:
            config.candidateIdentity?.fingerprint ?? '',
          reason: t('settings.portalWeknoraConfirmReason'),
          evidenceSummary: t('settings.portalWeknoraConfirmEvidence'),
        },
      });
      if (generationRef.current !== gen) return;
      setConfirmOpen(false);
      toaster.show({
        type: 'success',
        title: t('settings.portalWeknoraConfirmDone'),
      });
      applicationsQuery.reload();
      configQuery.reload();
      capabilitiesQuery.reload();
    } catch (error) {
      if (generationRef.current !== gen) return;
      toaster.show({
        type: 'error',
        title: errorMessage(error, t('settings.portalWeknoraConfirmFailed')),
      });
    } finally {
      if (generationRef.current === gen) setBusy(undefined);
    }
  }

  async function disableManagement(): Promise<void> {
    if (!config?.instanceId || config.revision == null) return;
    const gen = generationRef.current;
    setBusy('disable');
    try {
      await api.request({
        path: weknoraDisableManagementPath(config.instanceId),
        method: 'POST',
        json: {
          revision: config.revision,
          reason: t('settings.portalWeknoraDisableReason'),
        },
      });
      if (generationRef.current !== gen) return;
      setDisableOpen(false);
      toaster.show({
        type: 'success',
        title: t('settings.portalWeknoraDisableDone'),
      });
      applicationsQuery.reload();
      configQuery.reload();
    } catch (error) {
      if (generationRef.current !== gen) return;
      toaster.show({
        type: 'error',
        title: errorMessage(error, t('settings.portalWeknoraDisableFailed')),
      });
    } finally {
      if (generationRef.current === gen) setBusy(undefined);
    }
  }

  async function reloadLatest(): Promise<void> {
    const gen = generationRef.current;
    configQuery.reload();
    if (generationRef.current === gen) setConflict(null);
  }

  return (
    <SettingsModulePage
      title={t('settings.portalWeknora')}
      description={t('settings.portalWeknoraDescription')}
    >
      {applicationsQuery.error ? (
        <SettingsError error={applicationsQuery.error} />
      ) : applicationsQuery.loading && applications.length === 0 ? (
        <SettingsLoading />
      ) : (
        <div className='grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]'>
          <section className='space-y-3'>
            <h2 className='font-heading text-sm font-semibold'>
              {t('settings.portalWeknoraApplications')}
            </h2>
            {applications.length === 0 ? (
              <p className='text-sm text-muted-foreground'>
                {t('settings.portalWeknoraEmptyApplications')}
              </p>
            ) : (
              <ul className='space-y-1'>
                {applications.map((application) => (
                  <li key={application.appCode}>
                    <Button
                      variant={
                        application.appCode === appCode ? 'secondary' : 'ghost'
                      }
                      className='w-full justify-start'
                      onClick={() => selectApplication(application.appCode)}
                    >
                      <span className='truncate'>{application.name}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className='min-w-0 space-y-4'>
            {!selected ? (
              <p className='text-sm text-muted-foreground'>
                {t('settings.portalWeknoraSelectApplication')}
              </p>
            ) : (
              <InstancePanel
                t={t}
                canConfigure={canConfigure}
                busy={busy}
                selected={selected}
                config={config}
                configLoading={configQuery.loading}
                configError={configQuery.error}
                capabilities={capabilities}
                capabilitiesError={capabilitiesQuery.error}
                draft={draft}
                dirty={dirty}
                conflict={conflict?.appCode === appCode ? conflict : null}
                setDraft={setEdited}
                checks={displayedChecks}
                onSave={() => void save()}
                onTest={() => void testConnection()}
                onReloadLatest={() => void reloadLatest()}
                onConfirm={() => setConfirmOpen(true)}
                onDisable={() => setDisableOpen(true)}
              />
            )}
          </section>
        </div>
      )}
      <ConfirmAction
        open={confirmOpen}
        title={t('settings.portalWeknoraConfirmTitle')}
        description={t('settings.portalWeknoraConfirmHint')}
        confirmLabel={t('settings.portalWeknoraConfirm')}
        busy={busy === 'confirm'}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void confirmIdentity()}
      />
      <ConfirmAction
        open={disableOpen}
        title={t('settings.portalWeknoraDisableTitle')}
        description={t('settings.portalWeknoraDisableHint')}
        confirmLabel={t('settings.portalWeknoraDisable')}
        busy={busy === 'disable'}
        onCancel={() => setDisableOpen(false)}
        onConfirm={() => void disableManagement()}
      />
    </SettingsModulePage>
  );
}

function InstancePanel({
  t,
  canConfigure,
  busy,
  selected,
  config,
  configLoading,
  configError,
  capabilities,
  capabilitiesError,
  draft,
  dirty,
  conflict,
  setDraft,
  checks,
  onSave,
  onTest,
  onReloadLatest,
  onConfirm,
  onDisable,
}: {
  readonly t: (key: string, options?: Record<string, unknown>) => string;
  readonly canConfigure: boolean;
  readonly busy: string | undefined;
  readonly selected: {
    readonly appCode: string;
    readonly name: string;
    readonly writeFrozen: boolean;
    readonly freezeReason: string | null;
    readonly adopted: boolean;
  };
  readonly config: WeKnoraInstanceConfig | undefined;
  readonly configLoading: boolean;
  readonly configError: unknown;
  readonly capabilities: WeKnoraCapabilitiesSnapshot | undefined;
  readonly capabilitiesError: unknown;
  readonly draft: WeKnoraConfigDraft;
  readonly dirty: boolean;
  readonly conflict: { readonly message: string } | null;
  readonly setDraft: (draft: WeKnoraConfigDraft) => void;
  readonly checks: readonly WeKnoraCapabilityCheck[];
  readonly onSave: () => void;
  readonly onTest: () => void;
  readonly onReloadLatest: () => void;
  readonly onConfirm: () => void;
  readonly onDisable: () => void;
}): ReactElement {
  const refs = config?.availableCredentialRefs;
  const frozen = config?.writeFrozen ?? selected.writeFrozen;
  const freezeReason = config?.freezeReason ?? selected.freezeReason;
  if (configError) return <SettingsError error={configError} />;
  if (configLoading && !config) return <SettingsLoading />;
  const checkDisabled =
    Boolean(busy) || dirty || (!selected.adopted && !config?.instanceId);
  return (
    <div className='space-y-4'>
      {!canConfigure ? (
        <Alert>
          <AlertTitle>{t('settings.portalWeknoraReadOnly')}</AlertTitle>
        </Alert>
      ) : null}
      {frozen ? (
        <Alert variant='destructive'>
          <AlertTitle>{t('settings.portalWeknoraFrozen')}</AlertTitle>
          <AlertDescription>
            {t('settings.portalWeknoraFrozenHint', {
              reason: freezeReason ?? 'unknown',
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      {conflict ? (
        <Alert variant='destructive'>
          <AlertTitle>{t('settings.portalWeknoraConflict')}</AlertTitle>
          <AlertDescription>
            {t('settings.portalWeknoraConflictHint', {
              revision: config?.revision ?? '-',
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      <p className='text-sm text-muted-foreground'>
        {t('settings.portalWeknoraSavedTarget', {
          url: config?.apiBaseUrl ?? t('settings.portalWeknoraNotSaved'),
          revision: config?.revision ?? '-',
          space:
            config?.probeTenantId ?? t('settings.portalWeknoraNoProbeSpace'),
        })}
      </p>
      <div className='grid gap-3 sm:grid-cols-2'>
        <Field label={t('settings.portalWeknoraDeploymentKey')}>
          <Input
            value={draft.deploymentKey}
            disabled={!canConfigure || Boolean(config?.instanceId)}
            autoComplete='off'
            onChange={(event) =>
              setDraft({ ...draft, deploymentKey: event.target.value })
            }
          />
        </Field>
        <Field label={t('settings.portalWeknoraExpectedVersion')}>
          <Input
            value={draft.expectedVersion}
            disabled={!canConfigure}
            autoComplete='off'
            onChange={(event) =>
              setDraft({ ...draft, expectedVersion: event.target.value })
            }
          />
        </Field>
        <Field
          label={t('settings.portalWeknoraApiBaseUrl')}
          className='sm:col-span-2'
        >
          <Input
            value={draft.apiBaseUrl}
            disabled={!canConfigure}
            autoComplete='off'
            onChange={(event) =>
              setDraft({ ...draft, apiBaseUrl: event.target.value })
            }
          />
        </Field>
        <Field
          label={t('settings.portalWeknoraProbeTenant')}
          className='sm:col-span-2'
        >
          <Input
            value={draft.probeTenantId}
            disabled={!canConfigure}
            autoComplete='off'
            onChange={(event) =>
              setDraft({ ...draft, probeTenantId: event.target.value })
            }
          />
          <p className='mt-1 text-sm text-muted-foreground'>
            {t('settings.portalWeknoraProbeTenantHint')}
          </p>
        </Field>
        <RefSelect
          label={t('settings.portalWeknoraPlatformKeyRef')}
          value={draft.platformApiKeyRef}
          options={refs?.platformApiKeyRefs ?? []}
          disabled={!canConfigure}
          noneLabel={t('settings.portalWeknoraRefNone')}
          onChange={(platformApiKeyRef) =>
            setDraft({ ...draft, platformApiKeyRef })
          }
        />
        <RefSelect
          label={t('settings.portalWeknoraSystemAdminRef')}
          value={draft.systemAdminCredentialRef}
          options={refs?.systemAdminCredentialRefs ?? []}
          disabled={!canConfigure}
          noneLabel={t('settings.portalWeknoraRefNone')}
          onChange={(systemAdminCredentialRef) =>
            setDraft({ ...draft, systemAdminCredentialRef })
          }
        />
        <RefSelect
          label={t('settings.portalWeknoraTenantOperatorRef')}
          value={draft.tenantOperatorCredentialRef}
          options={refs?.tenantOperatorCredentialRefs ?? []}
          disabled={!canConfigure}
          noneLabel={t('settings.portalWeknoraRefNone')}
          onChange={(tenantOperatorCredentialRef) =>
            setDraft({ ...draft, tenantOperatorCredentialRef })
          }
        />
        <div className='flex items-center justify-between gap-3 rounded-lg border p-3 sm:col-span-2'>
          <div>
            <Label htmlFor='weknora-management-enabled'>
              {t('settings.portalWeknoraManagementEnabled')}
            </Label>
            <p className='text-sm text-muted-foreground'>
              {t('settings.portalWeknoraManagementEnabledHint')}
            </p>
          </div>
          <Switch
            id='weknora-management-enabled'
            checked={draft.managementEnabled}
            disabled={!canConfigure}
            onCheckedChange={(managementEnabled) =>
              setDraft({ ...draft, managementEnabled })
            }
          />
        </div>
      </div>
      {canConfigure ? (
        <div className='flex flex-wrap gap-2'>
          <Button onClick={onSave} disabled={Boolean(busy)}>
            {t('settings.portalWeknoraSave')}
          </Button>
          <Button variant='outline' onClick={onTest} disabled={checkDisabled}>
            {t('settings.portalWeknoraTestConnection')}
          </Button>
          {dirty ? (
            <p className='self-center text-sm text-muted-foreground'>
              {t('settings.portalWeknoraSaveBeforeCheck')}
            </p>
          ) : null}
          {conflict ? (
            <Button
              variant='outline'
              onClick={onReloadLatest}
              disabled={Boolean(busy)}
            >
              {t('settings.portalWeknoraReloadLatest')}
            </Button>
          ) : null}
          {frozen && config?.instanceId ? (
            <Button
              variant='outline'
              onClick={onConfirm}
              disabled={Boolean(busy)}
            >
              {t('settings.portalWeknoraConfirm')}
            </Button>
          ) : null}
          {config?.instanceId ? (
            <Button
              variant='outline'
              onClick={onDisable}
              disabled={Boolean(busy)}
            >
              {t('settings.portalWeknoraDisable')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className='space-y-2'>
        <h3 className='font-heading text-sm font-semibold'>
          {t('settings.portalWeknoraChecks')}
        </h3>
        <p className='text-sm text-muted-foreground'>
          {t('settings.portalWeknoraChecksHint')}
        </p>
        {capabilitiesError ? (
          <SettingsError error={capabilitiesError} />
        ) : (
          <p className='text-sm text-muted-foreground'>
            {t('settings.portalWeknoraCurrentness', {
              currentness: capabilities?.currentness ?? 'absent',
              checkedAt: capabilities?.checkedAt ?? '-',
            })}
          </p>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('settings.portalWeknoraCheckCategory')}</TableHead>
              <TableHead>{t('settings.portalWeknoraCheckVerdict')}</TableHead>
              <TableHead>{t('settings.portalWeknoraCheckSummary')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {WEKNORA_CAPABILITY_CATEGORIES.map((category) => {
              const check = checks.find((entry) => entry.category === category);
              return (
                <TableRow key={category}>
                  <TableCell>{t(capabilityLabelKey(category))}</TableCell>
                  <TableCell>
                    <Badge variant='outline'>
                      {t(verdictLabelKey(check?.verdict ?? 'unknown'))}
                    </Badge>
                    {check?.writeAccess === 'pendingExecutionVerification' ? (
                      <span className='mt-1 block text-xs text-muted-foreground'>
                        {t('settings.portalWeknoraWritePending')}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {check?.summary ?? t('settings.portalWeknoraCheckPending')}
                    {check?.reasonCode ? (
                      <span className='mt-1 block text-xs'>
                        {check.reasonCode}
                      </span>
                    ) : null}
                    {check?.subItems?.map((sub) => (
                      <span key={sub.id} className='mt-1 block text-xs'>
                        {sub.id}: {t(verdictLabelKey(sub.verdict))} —{' '}
                        {sub.summary}
                      </span>
                    ))}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function Field({
  label,
  className,
  children,
}: {
  readonly label: string;
  readonly className?: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div className={className}>
      <Label className='mb-1.5 block'>{label}</Label>
      {children}
    </div>
  );
}

function RefSelect({
  label,
  value,
  options,
  disabled,
  noneLabel,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly string[];
  readonly disabled: boolean;
  readonly noneLabel: string;
  readonly onChange: (value: string) => void;
}): ReactElement {
  return (
    <Field label={label}>
      <Select
        value={value || NONE}
        disabled={disabled}
        onValueChange={(next) =>
          onChange(next === NONE || next == null ? '' : next)
        }
      >
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{noneLabel}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
