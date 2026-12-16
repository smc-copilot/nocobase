import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useEffect, useState, type ReactElement } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { memberUserPath } from './paths.js';

interface NewApiDetail {
  readonly tokenName: string | null;
  readonly maskedKey: string | null;
  readonly group: string | null;
  readonly models: readonly string[];
  readonly errorCode?: string;
}

export function NewApiResourceDialog({
  open,
  casdoorUserId,
  displayName,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly casdoorUserId: string;
  readonly displayName: string;
  readonly onOpenChange: (open: boolean) => void;
}): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const [detail, setDetail] = useState<NewApiDetail>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void api
      .request<{ data?: NewApiDetail }>({
        path: memberUserPath(casdoorUserId, 'newApi'),
      })
      .then((response) => {
        if (!cancelled) setDetail(response.data);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(
            reason instanceof Error
              ? reason.message
              : t('settings.memberResourceLoadFailed'),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api, casdoorUserId, open, t]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('settings.memberResourceNewApiTitle')}</DialogTitle>
          <DialogDescription>{displayName}</DialogDescription>
        </DialogHeader>
        {error ? <p className='text-sm text-destructive'>{error}</p> : null}
        <div className='space-y-3'>
          <div className='space-y-1'>
            <Label>{t('settings.memberResourceKeyName')}</Label>
            <Input readOnly value={detail?.tokenName ?? ''} />
          </div>
          <div className='space-y-1'>
            <Label>{t('settings.memberResourceApiKey')}</Label>
            <Input readOnly value={detail?.maskedKey ?? ''} />
          </div>
          <div className='space-y-1'>
            <Label>{t('settings.memberResourceGroup')}</Label>
            <Input readOnly value={detail?.group ?? ''} />
          </div>
          <div className='space-y-1'>
            <Label>{t('settings.memberResourceModels')}</Label>
            {(detail?.models.length ?? 0) === 0 ? (
              <p className='text-sm text-muted-foreground'>
                {t('settings.memberResourceModelsEmpty')}
              </p>
            ) : (
              <ul className='space-y-1 text-sm'>
                {detail?.models.map((model) => (
                  <li key={model}>{model}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
