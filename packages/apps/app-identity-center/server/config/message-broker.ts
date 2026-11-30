import { IDENTITY_HUB_PUBLISHER } from '@nocobase/app-plugin-identity-hub/server';
import {
  defineAppConfig,
  type AppConfigFactory,
} from '@nocobase/app-server/config';
import {
  validateAppMessageBrokerConfig,
  type AppMessageBrokerConfig,
} from '@nocobase/app-server/message-broker';

/**
 * In-process broker for development and tests. Replace the backend here to integrate with a real middleware.
 * Identity Hub publishes lifecycle events on `identity-hub`.
 */
const messageBroker: AppConfigFactory<AppMessageBrokerConfig> = defineAppConfig(
  {
    defaults: () => ({
      default: 'memory',
      backends: {
        memory: {
          adapter: 'inMemory',
          publishers: {
            [IDENTITY_HUB_PUBLISHER]: { topic: IDENTITY_HUB_PUBLISHER },
          },
        },
      },
    }),
    validate: validateAppMessageBrokerConfig,
  },
);

export default messageBroker;
