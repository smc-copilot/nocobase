import { useTranslation } from '@nocobase/i18n/client';
import type { ReactElement } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { useListData } from '#hooks/use-list-data';
import { ResourceReadNotice } from './read-notice.js';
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
  const request = useListData<{ data?: NewApiDetail }>(
    memberUserPath(casdoorUserId, 'newApi'),
    { active: open && Boolean(casdoorUserId) },
  );
  const current =
    request.loading || request.error ? undefined : request.data?.data;
  const detail = current && Array.isArray(current.models) ? current : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('settings.memberResourceNewApiTitle')}</DialogTitle>
          <DialogDescription>{displayName}</DialogDescription>
        </DialogHeader>
        {request.loading ? (
          <p role='status'>{t('settings.loading')}</p>
        ) : !detail || detail.errorCode ? (
          <ResourceReadNotice
            message={
              detail
                ? t('settings.memberResourceSnapshot')
                : t('settings.memberResourceLoadFailed')
            }
            reload={request.reload}
          />
        ) : null}
        {detail ? (
          <div className='space-y-3'>
            <div className='space-y-1'>
              <Label>{t('settings.memberResourceKeyName')}</Label>
              <Input readOnly value={detail.tokenName ?? ''} />
            </div>
            <div className='space-y-1'>
              <Label>{t('settings.memberResourceApiKey')}</Label>
              <Input
                readOnly
                value={
                  typeof detail.maskedKey === 'string' &&
                  /^(?:••••••••|.{3}••••.{4})$/u.test(detail.maskedKey)
                    ? detail.maskedKey
                    : t('settings.memberResourceKeyUnavailable')
                }
              />
            </div>
            <div className='space-y-1'>
              <Label>{t('settings.memberResourceGroup')}</Label>
              <Input readOnly value={detail.group ?? ''} />
            </div>
            <div className='space-y-1'>
              <Label>{t('settings.memberResourceModels')}</Label>
              {detail.models.length === 0 ? (
                <p className='text-sm text-muted-foreground'>
                  {detail.errorCode
                    ? t('settings.memberResourceNoSnapshot')
                    : t('settings.memberResourceNoLimits')}
                </p>
              ) : (
                <ul className='space-y-1 text-sm'>
                  {detail.models.map((model) => (
                    <li key={model}>{model}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
