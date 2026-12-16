import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useEffect, useState, type ReactElement } from 'react';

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
import { ConfirmAction } from '../shared.js';
import { memberUserPath } from './paths.js';

interface NamedModel {
  readonly id: string;
  readonly name: string;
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

export function WeKnoraResourceDialog({
  open,
  casdoorUserId,
  displayName,
  canChangeStatus,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly casdoorUserId: string;
  readonly displayName: string;
  readonly canChangeStatus: boolean;
  readonly onOpenChange: (open: boolean) => void;
}): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const [detail, setDetail] = useState<WeKnoraDetail>();
  const [error, setError] = useState('');
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void api
      .request<{ data?: WeKnoraDetail }>({
        path: memberUserPath(casdoorUserId, 'weknora'),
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

  async function setActive(active: boolean): Promise<void> {
    setBusy(true);
    setError('');
    try {
      await api.request({
        method: 'POST',
        path: memberUserPath(casdoorUserId, 'weknora/status'),
        json: { active },
      });
      setDetail((current) => (current ? { ...current, active } : current));
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : t('settings.memberResourceLoadFailed'),
      );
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
        {error ? <p className='text-sm text-destructive'>{error}</p> : null}
        <div className='space-y-3'>
          <div className='space-y-1'>
            <Label>{t('settings.memberResourceSpaceId')}</Label>
            <Input readOnly value={detail?.spaceId ?? ''} />
          </div>
          <div className='space-y-1'>
            <Label>{t('settings.memberResourceLogin')}</Label>
            <div className='flex items-center gap-2'>
              <Input readOnly value={detail?.email ?? ''} />
              {detail?.active === true ? (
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
              {detail?.active === false ? (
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
          <Tabs defaultValue='chat'>
            <TabsList>
              {SLOTS.map((slot) => (
                <TabsTrigger key={slot} value={slot}>
                  {labels[slot]} {detail?.models[slot].length ?? 0}
                </TabsTrigger>
              ))}
            </TabsList>
            {SLOTS.map((slot) => (
              <TabsContent key={slot} value={slot}>
                {(detail?.models[slot].length ?? 0) === 0 ? (
                  <p className='py-6 text-center text-sm text-muted-foreground'>
                    {t('settings.memberResourceModelsEmpty')}
                  </p>
                ) : (
                  <ul className='space-y-1 text-sm'>
                    {detail?.models[slot].map((model) => (
                      <li key={model.id}>{model.name || model.id}</li>
                    ))}
                  </ul>
                )}
              </TabsContent>
            ))}
          </Tabs>
        </div>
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
