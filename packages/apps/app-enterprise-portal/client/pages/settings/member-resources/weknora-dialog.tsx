import { useApiClient } from '@nocobase/app-client';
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
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#components/ui/tabs';
import { useListData } from '#hooks/use-list-data';
import { ResourceReadNotice } from './read-notice.js';
import { ConfirmAction } from '../shared.js';
import { memberUserPath } from './paths.js';

interface NamedModel {
  readonly id: string;
  readonly name: string;
  readonly isDefault?: boolean;
}

interface WeKnoraDetail {
  readonly spaceId: string | null;
  readonly email: string | null;
  readonly active: boolean | null;
  readonly models: {
    readonly chat: readonly NamedModel[];
    readonly vision: readonly NamedModel[];
    readonly embedding: readonly NamedModel[];
    readonly rerank: readonly NamedModel[];
  };
  readonly errorCode?: string;
}

const SLOTS = ['chat', 'vision', 'embedding', 'rerank'] as const;

interface WeKnoraDialogProps {
  readonly open: boolean;
  readonly casdoorUserId: string;
  readonly displayName: string;
  readonly canChangeStatus: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

// Scope reads and status confirmations to one employee and one opening.
export function WeKnoraResourceDialog(
  props: WeKnoraDialogProps,
): ReactElement | null {
  return props.open && props.casdoorUserId ? (
    <EmployeeWeKnoraDialog key={props.casdoorUserId} {...props} />
  ) : null;
}

function EmployeeWeKnoraDialog({
  open,
  casdoorUserId,
  displayName,
  canChangeStatus,
  onOpenChange,
}: WeKnoraDialogProps): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const request = useListData<{ data?: WeKnoraDetail }>(
    memberUserPath(casdoorUserId, 'weknora'),
  );
  const detail =
    request.loading || request.error ? undefined : request.data?.data;
  const [error, setError] = useState('');
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [busy, setBusy] = useState(false);

  function modelNotice(): string {
    if (!detail) return t('settings.memberResourceLoadFailed');
    switch (detail.errorCode) {
      case 'WK_PLATFORM_KEY_UNAVAILABLE':
      case 'WK_PLATFORM_KEY_INVALID':
        return t('settings.memberResourcePlatformKey');
      case 'WK_ACCESS_DENIED':
        return t('settings.memberResourceAccessDenied');
      case 'TARGET_MISMATCH':
      case 'SHARED_SPACE':
      case 'SPACE_UNVERIFIED':
      case 'WAIT_SPACE':
        return t('settings.memberResourceSpaceUnverified');
      default:
        if (!detail.spaceId) return t('settings.memberResourceSpaceUnverified');
        if (
          detail.errorCode ||
          !SLOTS.every((slot) => Array.isArray(detail.models?.[slot]))
        )
          return t('settings.memberResourceLoadFailed');
        return '';
    }
  }
  const notice = modelNotice();

  async function setActive(active: boolean): Promise<void> {
    if (!detail || !canChangeStatus || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await api.request<{ data?: { active?: boolean } }>({
        method: 'POST',
        path: memberUserPath(casdoorUserId, 'weknora/status'),
        json: { active },
      });
      if (response.data?.active === active) {
        request.replaceData({ data: { ...detail, active } });
      } else {
        setError(t('settings.memberResourceStatusFailed'));
      }
    } catch {
      setError(t('settings.memberResourceStatusFailed'));
    } finally {
      setBusy(false);
      setConfirmDisable(false);
    }
  }

  const labels: Record<(typeof SLOTS)[number], string> = {
    chat: t('settings.memberResourceModelChat'),
    vision: t('settings.memberResourceModelVision'),
    embedding: t('settings.memberResourceModelEmbedding'),
    rerank: t('settings.memberResourceModelRerank'),
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('settings.memberResourceWeKnoraTitle')}</DialogTitle>
          <DialogDescription>{displayName}</DialogDescription>
        </DialogHeader>
        {error ? (
          <p role='alert' className='text-sm text-destructive'>
            {error}
          </p>
        ) : null}
        {request.loading ? <p role='status'>{t('settings.loading')}</p> : null}
        {detail ? (
          <div className='space-y-3'>
            <div className='space-y-1'>
              <Label>{t('settings.memberResourceSpaceId')}</Label>
              <Input readOnly value={detail.spaceId ?? ''} />
            </div>
            <div className='space-y-1'>
              <Label>{t('settings.memberResourceLogin')}</Label>
              <div className='flex items-center gap-2'>
                <Input readOnly value={detail.email ?? ''} />
                {detail.active === true ? (
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    disabled={!canChangeStatus || busy}
                    onClick={() => setConfirmDisable(true)}
                  >
                    {t('settings.memberResourceDisable')}
                  </Button>
                ) : null}
                {detail.active === false ? (
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    disabled={!canChangeStatus || busy}
                    onClick={() => {
                      void setActive(true);
                    }}
                  >
                    {t('settings.memberResourceEnable')}
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
        {request.loading ? null : notice || !detail ? (
          <ResourceReadNotice
            message={notice}
            reload={request.reload}
            disabled={busy}
          />
        ) : (
          <Tabs defaultValue='chat'>
            <TabsList>
              {SLOTS.map((slot) => (
                <TabsTrigger key={slot} value={slot}>
                  {labels[slot]} {detail.models[slot].length}
                </TabsTrigger>
              ))}
            </TabsList>
            {SLOTS.map((slot) => (
              <TabsContent key={slot} value={slot}>
                {detail.models[slot].length === 0 ? (
                  <p className='py-6 text-center text-sm text-muted-foreground'>
                    {t('settings.memberResourceModelsEmpty')}
                  </p>
                ) : (
                  <ul className='space-y-1 text-sm'>
                    {detail.models[slot].map((model) => (
                      <li key={model.id} className='flex items-center gap-2'>
                        <span>{model.name || model.id}</span>
                        {model.isDefault === true ? (
                          <span className='rounded bg-muted px-2 py-0.5 text-xs'>
                            {t('settings.memberResourceDefault')}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </TabsContent>
            ))}
          </Tabs>
        )}
      </DialogContent>
      <ConfirmAction
        open={confirmDisable}
        title={t('settings.memberResourceDisableTitle')}
        description={t('settings.memberResourceDisableHint')}
        confirmLabel={t('settings.memberResourceDisable')}
        busy={busy}
        onCancel={() => {
          if (!busy) setConfirmDisable(false);
        }}
        onConfirm={() => {
          void setActive(false);
        }}
      />
    </Dialog>
  );
}
