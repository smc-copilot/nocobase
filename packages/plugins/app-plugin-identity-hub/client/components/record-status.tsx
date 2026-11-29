import type { ReactElement } from 'react';

import { StatusBadge } from './status-badge.js';

function toneOf(status: string): 'neutral' | 'info' | 'warning' | 'success' {
  if (status === 'active' || status === 'resolved' || status === 'enabled') {
    return 'success';
  }
  if (
    status === 'disabled' ||
    status === 'revoked' ||
    status === 'rejected' ||
    status === 'archived'
  ) {
    return 'warning';
  }
  if (
    status === 'pending' ||
    status === 'invited' ||
    status === 'open' ||
    status === 'suspended'
  ) {
    return 'info';
  }
  return 'neutral';
}

export function RecordStatus({
  status,
  label,
}: {
  readonly status: string;
  readonly label: string;
}): ReactElement {
  return <StatusBadge tone={toneOf(status)}>{label}</StatusBadge>;
}
