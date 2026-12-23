import {
  ApiClientError,
  createUuid,
  useApiClient,
  useToaster,
} from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useState, type ReactElement } from 'react';

import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { announceDataChange } from '#hooks/use-data-changes';
import type { WeKnoraGatewaySummary } from './gateway-identity.js';
import { memberUserPath } from './paths.js';

export function WeKnoraGatewayDialog({
  open,
  casdoorUserId,
  displayName,
  summary,
  hasToken,
  configured,
  canExecute,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly casdoorUserId: string;
  readonly displayName: string;
  readonly summary: WeKnoraGatewaySummary | undefined;
  readonly hasToken: boolean;
  readonly configured: boolean;
  readonly canExecute: boolean;
  readonly onOpenChange: (open: boolean) => void;
}): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const [busy, setBusy] = useState<'ensure' | 'models' | ''>('');

  async function run(action: 'ensure' | 'models'): Promise<void> {
    if (!canExecute || !configured || busy) return;
    setBusy(action);
    try {
      await api.request({
        method: 'POST',
        path: memberUserPath(casdoorUserId, `weknora/${action}`),
        headers: { 'idempotency-key': createUuid() },
        json: {},
      });
      announceDataChange({ scopes: ['memberResources/users'] });
    } catch (error) {
      const detail =
        error instanceof ApiClientError
          ? [error.reason, error.message].filter(Boolean).join(': ')
          : error instanceof Error
            ? error.message
            : t('settings.memberResourceGatewayFailed');
      toaster.show({
        type: 'error',
        title: detail,
      });
    } finally {
      setBusy('');
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('settings.memberResourceGatewayTitle')}</DialogTitle>
          <DialogDescription>{displayName}</DialogDescription>
        </DialogHeader>
        <div className='space-y-3 text-sm'>
          {!configured ? (
            <p>{t('settings.memberResourceGatewayUnconfigured')}</p>
          ) : null}
          <p>
            {summary?.businessKeyStored
              ? t('settings.memberResourceGatewayUserReady')
              : t('settings.memberResourceGatewayUserMissing')}
          </p>
          <p>
            {summary?.modelState === 'MODELS_READY'
              ? t('settings.memberResourceGatewayModelsReady')
              : t('settings.memberResourceGatewayModelsMissing')}
          </p>
          {summary?.confirmedAt ? (
            <p className='text-muted-foreground'>
              {t('settings.memberResourceGatewayConfirmedAt', {
                time: summary.confirmedAt,
              })}
            </p>
          ) : null}
          {summary?.requestId ? (
            <p className='text-muted-foreground'>{summary.requestId}</p>
          ) : null}
          {!hasToken ? (
            <p>{t('settings.memberResourceGatewayNeedToken')}</p>
          ) : null}
          <div className='flex flex-wrap gap-2'>
            <Button
              type='button'
              disabled={!canExecute || !configured || busy !== ''}
              onClick={() => void run('ensure')}
            >
              {t('settings.memberResourceGatewayEnsure')}
            </Button>
            <Button
              type='button'
              variant='outline'
              disabled={!canExecute || !configured || !hasToken || busy !== ''}
              onClick={() => void run('models')}
            >
              {summary?.modelState === 'MODELS_READY'
                ? t('settings.memberResourceGatewayRemodel')
                : t('settings.memberResourceGatewayModels')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
