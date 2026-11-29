import { releasesToken } from '@nocobase/app-plugin-releases/server';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import { databaseManagerToken } from '@nocobase/db';
import { ServiceProvider } from '@nocobase/service-provider';

import { EnterpriseDeploymentService } from '../services/enterprise-deployment.js';
import {
  HttpHubRegistry,
  unconfiguredHubRegistry,
} from '../services/hub-registry.js';
import {
  HUB_BRIDGE_KEY_ENV,
  HUB_URL_ENV,
  type HubRegistryPort,
} from '../services/ports.js';
import {
  releasesPortFromReleases,
  unconfiguredReleasesPort,
} from '../services/releases-adapter.js';
import {
  enterpriseDeploymentServiceToken,
  hubRegistryPortToken,
  releasesPortToken,
} from '../tokens.js';

/**
 * Wires the orchestrator. Control may bind `releasesPortToken` first.
 * Otherwise this uses `releasesToken` when Releases is registered.
 * Hub reads use `hubRegistryPortToken` and the ControlBridge key header.
 */
export class EnterpriseDeploymentProvider extends ServiceProvider<AppPluginApplication> {
  public readonly name: string =
    '@nocobase/app-plugin-enterprise-deployment/provider';

  public override register(): void {
    const { container } = this.app;

    if (!container.has(releasesPortToken)) {
      container.singleton(releasesPortToken, (resolver) =>
        resolver.has(releasesToken)
          ? releasesPortFromReleases(resolver.resolve(releasesToken))
          : unconfiguredReleasesPort(),
      );
    }

    if (!container.has(hubRegistryPortToken)) {
      container.singleton(hubRegistryPortToken, () => this.hubPort());
    }

    container.singleton(enterpriseDeploymentServiceToken, (resolver) => {
      return new EnterpriseDeploymentService({
        database: resolver.resolve(databaseManagerToken),
        releases: resolver.resolve(releasesPortToken),
        hub: resolver.resolve(hubRegistryPortToken),
      });
    });
  }

  private hubPort(): HubRegistryPort {
    const hubUrl = configured(
      this.app.config.get('enterpriseDeployment.hubUrl'),
      process.env[HUB_URL_ENV],
    );
    const bridgeKey = configured(
      this.app.config.get('enterpriseDeployment.bridgeKey'),
      process.env[HUB_BRIDGE_KEY_ENV],
    );
    if (!hubUrl || !bridgeKey) return unconfiguredHubRegistry();
    return new HttpHubRegistry({ baseUrl: hubUrl, key: bridgeKey });
  }
}

function configured(
  configValue: unknown,
  envValue: string | undefined,
): string {
  if (typeof configValue === 'string' && configValue.trim().length > 0) {
    return configValue.trim();
  }
  return envValue?.trim() ?? '';
}
