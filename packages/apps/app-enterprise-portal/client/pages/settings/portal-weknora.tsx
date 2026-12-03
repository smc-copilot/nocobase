import { useApiClient, useToaster } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMemo, useState, type ReactElement } from 'react';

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

import { SettingsError, SettingsLoading } from './shared.js';
import { useSettingsData } from './hooks.js';
import { SettingsModulePage } from './settings-module-page.js';
import {
  WEKNORA_CAPABILITY_CATEGORIES,
  buildInstanceConfigBody,
  capabilityLabelKey,
  draftFromConfig,
  emptyWeKnoraDraft,
  hasOverallHealthyFlag,
  readApplications,
  verdictLabelKey,
  weknoraApplicationsPath,
  weknoraCapabilitiesPath,
  weknoraInstanceConfigPath,
  weknoraTestConnectionPath,
  type WeKnoraCapabilityCheck,
  type WeKnoraCapabilityReport,
  type WeKnoraConfigDraft,
  type WeKnoraInstanceConfig,
} from './portal-weknora-model.js';

const WEKNORA = {
  resource: { type: 'settings', id: 'enterpriseAppPortal.weknora' },
} as const;
const NONE = '__none__';

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export default function PortalWeknoraPage(): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const canConfigure = useCan({
    ...WEKNORA,
    action: 'connectionConfig',
  }).can;
  const [appCode, setAppCode] = useState('');
  const [edited, setEdited] = useState<WeKnoraConfigDraft | null>(null);
  const [checks, setChecks] = useState<readonly WeKnoraCapabilityCheck[]>([]);
  const [busy, setBusy] = useState<string>();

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
  const config = configQuery.data?.data;

  const capabilitiesQuery = useSettingsData<{
    data: { checks?: readonly WeKnoraCapabilityCheck[] };
  }>(
    appCode
      ? weknoraCapabilitiesPath(appCode)
      : `${weknoraApplicationsPath()}/_/capabilities`,
    { active: Boolean(appCode) },
  );

  const displayedChecks =
    checks.length > 0 ? checks : (capabilitiesQuery.data?.data.checks ?? []);
  const draft =
    edited ??
    (config && config.appCode === appCode
      ? draftFromConfig(config)
      : emptyWeKnoraDraft);

  function selectApplication(next: string): void {
    setAppCode(next);
    setChecks([]);
    setEdited(null);
  }

  async function save(): Promise<void> {
    if (!appCode) return;
    setBusy('save');
    try {
      await api.request<{ data: WeKnoraInstanceConfig }>({
        path: weknoraInstanceConfigPath(appCode),
        method: 'PUT',
        json: buildInstanceConfigBody(draft, config?.revision ?? null),
      });
      setEdited(null);
      toaster.show({
        type: 'success',
        title: t('settings.portalWeknoraConfigSaved'),
      });
      applicationsQuery.reload();
      configQuery.reload();
    } catch (error) {
      toaster.show({
        type: 'error',
        title: errorMessage(error, t('settings.portalWeknoraConfigFailed')),
      });
    } finally {
      setBusy(undefined);
    }
  }

  async function testConnection(): Promise<void> {
    if (!appCode) return;
    setBusy('test');
    try {
      const result = await api.request<{ data: WeKnoraCapabilityReport }>({
        path: weknoraTestConnectionPath(appCode),
        method: 'POST',
        json: {},
      });
      if (hasOverallHealthyFlag(result.data)) {
        toaster.show({
          type: 'error',
          title: t('settings.portalWeknoraNoOverallHealthy'),
        });
        return;
      }
      setChecks(result.data.checks);
      toaster.show({
        type: 'success',
        title: t('settings.portalWeknoraCheckDone'),
      });
      capabilitiesQuery.reload();
    } catch (error) {
      toaster.show({
        type: 'error',
        title: errorMessage(error, t('settings.portalWeknoraCheckFailed')),
      });
    } finally {
      setBusy(undefined);
    }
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
                draft={draft}
                setDraft={setEdited}
                checks={displayedChecks}
                onSave={() => void save()}
                onTest={() => void testConnection()}
              />
            )}
          </section>
        </div>
      )}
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
  draft,
  setDraft,
  checks,
  onSave,
  onTest,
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
  readonly draft: WeKnoraConfigDraft;
  readonly setDraft: (draft: WeKnoraConfigDraft) => void;
  readonly checks: readonly WeKnoraCapabilityCheck[];
  readonly onSave: () => void;
  readonly onTest: () => void;
}): ReactElement {
  const refs = config?.availableCredentialRefs;
  const frozen = config?.writeFrozen ?? selected.writeFrozen;
  const freezeReason = config?.freezeReason ?? selected.freezeReason;
  if (configError) return <SettingsError error={configError} />;
  if (configLoading && !config) return <SettingsLoading />;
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
      <div className='grid gap-3 sm:grid-cols-2'>
        <Field label={t('settings.portalWeknoraDeploymentKey')}>
          <Input
            value={draft.deploymentKey}
            disabled={!canConfigure}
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
          <Button
            variant='outline'
            onClick={onTest}
            disabled={
              Boolean(busy) || (!selected.adopted && !config?.instanceId)
            }
          >
            {t('settings.portalWeknoraTestConnection')}
          </Button>
        </div>
      ) : null}
      <div className='space-y-2'>
        <h3 className='font-heading text-sm font-semibold'>
          {t('settings.portalWeknoraChecks')}
        </h3>
        <p className='text-sm text-muted-foreground'>
          {t('settings.portalWeknoraChecksHint')}
        </p>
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
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {check?.summary ?? t('settings.portalWeknoraCheckPending')}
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
  readonly children: ReactElement;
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
