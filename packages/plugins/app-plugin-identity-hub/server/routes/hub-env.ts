import type { AuthEnv } from '@nocobase/app-plugin-authentication';
import type { AuthorizationEnv } from '@nocobase/app-plugin-authorization';

import type { DeploymentView } from '../services/apps.js';

export type HubEnv = {
  Variables: AuthEnv['Variables'] &
    AuthorizationEnv['Variables'] & {
      hubDeployment?: DeploymentView;
      hubActorId?: string | null;
    };
};
