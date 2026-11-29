import { useApiClient } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from 'react';

import { IdentityHubClient } from '../identity-hub-client.js';

export function useHubClient(): IdentityHubClient {
  const api = useApiClient();
  return useMemo(() => new IdentityHubClient(api), [api]);
}

/** Whether the viewer may change the named Identity Hub settings item. */
export function useHubManage(id: string): boolean {
  return useCan({
    resource: { type: 'settings', id },
    action: 'manage',
  }).can;
}

export interface ResourceState<T> {
  readonly data: T | undefined;
  readonly error: unknown;
  readonly loading: boolean;
  readonly reload: () => void;
}

/**
 * Loads one request whenever `key` or a reload changes. Stale responses are ignored.
 * `load` is read through `useEffectEvent`, so callers can pass an inline function.
 */
export function useHubResource<T>(
  key: string,
  load: (client: IdentityHubClient) => Promise<T>,
): ResourceState<T> {
  const client = useHubClient();
  const loadLatest = useEffectEvent(load);
  const [revision, setRevision] = useState(0);
  const requestKey = `${key}\n${revision}`;
  const [state, setState] = useState<{
    readonly key: string;
    readonly data?: T;
    readonly error?: unknown;
  }>({ key: '' });
  const reload = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);
  useEffect(() => {
    let current = true;
    void loadLatest(client).then(
      (data) => {
        if (current) setState({ key: requestKey, data });
      },
      (error: unknown) => {
        if (current) setState({ key: requestKey, error });
      },
    );
    return () => {
      current = false;
    };
  }, [client, requestKey]);
  const fresh = state.key === requestKey;
  return {
    data: fresh ? state.data : undefined,
    error: fresh ? state.error : undefined,
    loading: !fresh,
    reload,
  };
}
