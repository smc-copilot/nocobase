import { useTranslation } from '@nocobase/i18n/client';
import type { ReactElement } from 'react';
import { Button } from '#components/ui/button';

export function ResourceReadNotice({
  message,
  reload,
  disabled,
}: {
  readonly message: string;
  readonly reload: () => void;
  readonly disabled?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <div
      role='alert'
      className='flex items-center justify-between gap-2 text-sm'
    >
      <span>{message}</span>
      <Button
        type='button'
        size='sm'
        variant='outline'
        disabled={disabled}
        onClick={reload}
      >
        {t('settings.retry')}
      </Button>
    </div>
  );
}
