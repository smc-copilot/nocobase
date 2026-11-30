import {
  defineAppConfig,
  type AppConfigFactory,
} from '@nocobase/app-server/config';

export interface EnterpriseDeploymentAppConfig {
  readonly hubUrl: string;
  /** Legacy alias of the ControlBridge key. Prefer `registryReadKey`. */
  readonly bridgeKey: string;
  /** Credential sent as x-identity-hub-control-bridge-key for registry reads. */
  readonly registryReadKey: string;
  /**
   * Credential for admission.evaluate. Falls back to the legacy bridge key.
   * Prefer this over `bridgeKey`. The Hub grants admission only to the
   * admission-scoped key.
   */
  readonly admissionKey: string;
  /**
   * Credential for deployment.writeback. No fallback to the registry or
   * legacy bridge key.
   */
  readonly writebackKey: string;
  /**
   * When true, binding create fails closed if the Hub URL or registry key
   * is unset. Default false so a local checkout can bind without a Hub.
   */
  readonly hubRequired: boolean;
  /** Release environment id → Hub environment (`dev`, `test`, `staging`, `prod`). */
  readonly environmentMap: Readonly<Record<string, string>>;
}

const HUB_URL = 'ENTERPRISE_DEPLOYMENT_HUB_URL';
const BRIDGE_KEY = 'ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY';
const REGISTRY_READ_KEY = 'ENTERPRISE_DEPLOYMENT_HUB_REGISTRY_READ_KEY';
const ADMISSION_KEY = 'ENTERPRISE_DEPLOYMENT_HUB_ADMISSION_KEY';
const WRITEBACK_KEY = 'ENTERPRISE_DEPLOYMENT_HUB_WRITEBACK_KEY';
const HUB_REQUIRED = 'ENTERPRISE_DEPLOYMENT_HUB_REQUIRED';
const ENVIRONMENT_MAP = 'ENTERPRISE_DEPLOYMENT_ENVIRONMENT_MAP';

/**
 * ControlBridge client settings. `registryReadKey` and `admissionKey` fall
 * back to the legacy bridge key. `writebackKey` has no legacy fallback.
 * `environmentMap` is a JSON object and is never inferred from environment
 * names. `hubRequired` is true only for `true` or `1`.
 * `ENTERPRISE_DEPLOYMENT_HUB_WRITEBACK_KEY` is the deployment.writeback
 * credential and is not filled from the registry or legacy key.
 */
const enterpriseDeployment: AppConfigFactory<EnterpriseDeploymentAppConfig> =
  defineAppConfig(() => {
    const bridgeKey = process.env[BRIDGE_KEY]?.trim() ?? '';
    return {
      hubUrl: process.env[HUB_URL]?.trim() ?? '',
      bridgeKey,
      registryReadKey: process.env[REGISTRY_READ_KEY]?.trim() || bridgeKey,
      admissionKey: process.env[ADMISSION_KEY]?.trim() || bridgeKey,
      writebackKey: process.env[WRITEBACK_KEY]?.trim() ?? '',
      hubRequired: readHubRequired(process.env[HUB_REQUIRED]),
      environmentMap: readEnvironmentMap(process.env[ENVIRONMENT_MAP]),
    };
  });

function readHubRequired(value: string | undefined): boolean {
  const raw = value?.trim().toLowerCase() ?? '';
  return raw === 'true' || raw === '1';
}

function readEnvironmentMap(
  value: string | undefined,
): Readonly<Record<string, string>> {
  const raw = value?.trim() ?? '';
  if (raw.length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      `${ENVIRONMENT_MAP} must be a JSON object mapping release environment ids to Hub environments.`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(
      `${ENVIRONMENT_MAP} must be a JSON object mapping release environment ids to Hub environments.`,
    );
  }
  const map: Record<string, string> = {};
  for (const [key, item] of Object.entries(parsed)) {
    if (
      key.trim().length === 0 ||
      typeof item !== 'string' ||
      item.trim().length === 0
    ) {
      throw new Error(
        `${ENVIRONMENT_MAP} values must be non-empty Hub environment names.`,
      );
    }
    map[key] = item.trim();
  }
  return map;
}

export default enterpriseDeployment;
