import type { PersonDetail } from '../../identity-hub-client.js';
import { useOutletContext } from 'react-router';

export interface PersonOutlet {
  readonly detail: PersonDetail;
  readonly reload: () => void;
  readonly canManage: boolean;
  readonly canManageIdentities: boolean;
}

export function usePersonOutlet(): PersonOutlet {
  const value = useOutletContext<PersonOutlet | undefined>();
  if (!value) {
    throw new Error('Person detail is unavailable.');
  }
  return value;
}
