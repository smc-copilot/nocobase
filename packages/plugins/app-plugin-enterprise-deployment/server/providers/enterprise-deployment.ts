import {
  releasesEventsToken,
  releasesToken,
} from '@nocobase/app-plugin-releases/server';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import { databaseManagerToken } from '@nocobase/db';
import { ServiceProvider } from '@nocobase/service-provider';

import { EnterpriseDeploymentService } from '../services/enterprise-deployment.js';
import { admissionFactsFromReleases } from '../services/admission-facts.js';
import type { AdmissionEvidence } from '../services/admission-facts.js';
import { DeploymentExecutor } from '../services/executor.js';
import { HubSyncOutbox } from '../services/outbox.js';
import {
  HttpHubRegistry,
  unconfiguredHubRegistry,
} from '../services/hub-registry.js';
import {
  HUB_ADMISSION_KEY_ENV,
  HUB_BRIDGE_KEY_ENV,
  HUB_REGISTRY_READ_KEY_ENV,
  HUB_URL_ENV,
  HUB_WRITEBACK_KEY_ENV,
  admissionKeyFromEnv,
  environmentMapFromEnv,
  hubRequiredFromEnv,
  stringRecord,
  type HubRegistryPort,
} from '../services/ports.js';
import {
  releasesPortFromReleases,
  unconfiguredReleasesPort,
} from '../services/releases-adapter.js';
import { DeploymentWorker } from '../services/worker.js';
import {
  enterpriseDeploymentAccessToken,
  enterpriseDeploymentExecutorToken,
  enterpriseDeploymentOutboxToken,
  enterpriseDeploymentServiceToken,
  enterpriseDeploymentWorkerToken,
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
        environmentMap: this.environmentMap(),
        hubRequired: this.hubRequired(),
      });
    });

    container.singleton(enterpriseDeploymentOutboxToken, (resolver) => {
      const hub = resolver.resolve(hubRegistryPortToken);
      return new HubSyncOutbox({
        database: resolver.resolve(databaseManagerToken),
        writer: {
          writeRuntime: (payload, traceId) => {
            if (!hub.writeRuntime) {
              return Promise.reject(
                new Error('Hub runtime writeback is not available.'),
              );
            }
            return hub.writeRuntime(payload, traceId);
          },
        },
      });
    });

    container.singleton(enterpriseDeploymentExecutorToken, (resolver) => {
      return new DeploymentExecutor({
        database: resolver.resolve(databaseManagerToken),
        releases: resolver.resolve(releasesPortToken),
        hub: resolver.resolve(hubRegistryPortToken),
        outbox: resolver.resolve(enterpriseDeploymentOutboxToken),
        evidence: () => this.evidence(),
        access: () =>
          resolver.has(enterpriseDeploymentAccessToken)
            ? resolver.resolve(enterpriseDeploymentAccessToken)
            : undefined,
      });
    });

    container.singleton(enterpriseDeploymentWorkerToken, (resolver) => {
      return new DeploymentWorker({
        database: resolver.resolve(databaseManagerToken),
        executor: resolver.resolve(enterpriseDeploymentExecutorToken),
        outbox: resolver.resolve(enterpriseDeploymentOutboxToken),
      });
    });
  }

  public override async start(): Promise<void> {
    const { container } = this.app;
    const worker = container.resolve(enterpriseDeploymentWorkerToken);
    worker.start(
      container.has(releasesEventsToken)
        ? container.resolve(releasesEventsToken)
        : undefined,
    );
  }

  public override async shutdown(): Promise<void> {
    const { container } = this.app;
    if (!container.has(enterpriseDeploymentWorkerToken)) return;
    container.resolve(enterpriseDeploymentWorkerToken).stop();
  }

  private evidence(): AdmissionEvidence {
    const { container } = this.app;
    if (!container.has(releasesToken)) return unavailableEvidence();
    return admissionFactsFromReleases(container.resolve(releasesToken), {
      database: container.resolve(databaseManagerToken),
      ...(container.has(enterpriseDeploymentAccessToken)
        ? { access: container.resolve(enterpriseDeploymentAccessToken) }
        : {}),
    });
  }

  private hubPort(): HubRegistryPort {
    const hubUrl = configured(
      this.app.config.get('enterpriseDeployment.hubUrl'),
      process.env[HUB_URL_ENV],
    );
    const registryReadKey =
      configured(
        this.app.config.get('enterpriseDeployment.registryReadKey'),
        process.env[HUB_REGISTRY_READ_KEY_ENV],
      ) ||
      configured(
        this.app.config.get('enterpriseDeployment.bridgeKey'),
        process.env[HUB_BRIDGE_KEY_ENV],
      );
    if (!hubUrl || !registryReadKey) return unconfiguredHubRegistry();
    const admissionKey =
      configured(
        this.app.config.get('enterpriseDeployment.admissionKey'),
        process.env[HUB_ADMISSION_KEY_ENV],
      ) || admissionKeyFromEnv();
    const writebackKey = configured(
      this.app.config.get('enterpriseDeployment.writebackKey'),
      process.env[HUB_WRITEBACK_KEY_ENV],
    );
    return new HttpHubRegistry({
      baseUrl: hubUrl,
      key: registryReadKey,
      ...(admissionKey ? { admissionKey } : {}),
      ...(writebackKey ? { writebackKey } : {}),
    });
  }

  private environmentMap(): Readonly<Record<string, string>> {
    const configuredMap = stringRecord(
      this.app.config.get('enterpriseDeployment.environmentMap'),
    );
    return configuredMap ?? environmentMapFromEnv();
  }

  private hubRequired(): boolean {
    const configuredFlag = this.app.config.get(
      'enterpriseDeployment.hubRequired',
    );
    if (typeof configuredFlag === 'boolean') return configuredFlag;
    return hubRequiredFromEnv();
  }
}

function unavailableEvidence(): AdmissionEvidence {
  return {
    async publisherGrant() {
      return null;
    },
    async release() {
      return null;
    },
    async approval() {
      return null;
    },
    async host() {
      return null;
    },
    async environmentProtected() {
      return true;
    },
  };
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
