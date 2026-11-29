import type { FormEvent, ReactElement, ReactNode } from 'react';
import { useState } from 'react';

import { Button } from './ui/button.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog.js';
import { ErrorText } from './resource-table.js';

export function FormDialog({
  open,
  title,
  description,
  submitLabel,
  cancelLabel,
  busy,
  onClose,
  onSubmit,
  children,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly description?: string;
  readonly submitLabel: string;
  readonly cancelLabel: string;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSubmit: () => Promise<void>;
  readonly children: ReactNode;
}): ReactElement {
  const [error, setError] = useState<unknown>();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(undefined);
    void onSubmit().catch((cause: unknown) => {
      setError(cause);
    });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) {
          setError(undefined);
          onClose();
        }
      }}
    >
      <DialogContent>
        <form className='grid gap-4' onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? (
              <DialogDescription>{description}</DialogDescription>
            ) : null}
          </DialogHeader>
          {children}
          <ErrorText error={error} />
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              disabled={busy}
              onClick={onClose}
            >
              {cancelLabel}
            </Button>
            <Button type='submit' disabled={busy}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
