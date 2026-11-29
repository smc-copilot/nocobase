import {
  defineAppConfig,
  type AppConfigFactory,
} from '@nocobase/app-server/config';

export interface EnterpriseDeploymentAppConfig {
  readonly hubUrl: string;
  readonly bridgeKey: string;
}

/**
 * ControlBridge client settings. Prefer env overrides at install time:
 * `ENTERPRISE_DEPLOYMENT_HUB_URL` and `ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY`.
 * Credentials stay separate from human sessions and deployment keys.
 */
const enterpriseDeployment: AppConfigFactory<EnterpriseDeploymentAppConfig> =
  defineAppConfig((_runtime) => ({
    hubUrl: process.env.ENTERPRISE_DEPLOYMENT_HUB_URL?.trim() ?? '',
    bridgeKey: process.env.ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY?.trim() ?? '',
  }));

export default enterpriseDeployment;
