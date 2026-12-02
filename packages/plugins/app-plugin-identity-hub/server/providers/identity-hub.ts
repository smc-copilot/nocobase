import { messageBrokerServiceToken } from '@nocobase/app-server/message-broker';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import { databaseManagerToken } from '@nocobase/db';
import { ServiceProvider } from '@nocobase/service-provider';

import { controlBridgeAuthenticatorFromEnv } from '../control-bridge.js';
import {
  MessageBrokerOutboxPublisher,
  NoopOutboxPublisher,
  type OutboxPublisher,
} from '../outbox.js';
import { HubRuntime } from '../runtime.js';
import {
  createIdentityHubServices,
  type IdentityHubServices,
} from '../services/create.js';
import {
  adapterRegistryToken,
  admissionPolicyToken,
  appCatalogSyncServiceToken,
  appIdAliasServiceToken,
  appRegistryServiceToken,
  identityIamServiceToken,
  brokerProvisioningServiceToken,
  conflictQueueToken,
  controlBridgeAuthenticatorToken,
  deploymentResolveServiceToken,
  deploymentServiceToken,
  identityAuditLogToken,
  identityLinkServiceToken,
  identitySyncServiceToken,
  membershipServiceToken,
  oidcFlowServiceToken,
  oidcPersonResolveServiceToken,
  organizationServiceToken,
  outboxPublisherToken,
  personServiceToken,
  providerRegistryToken,
  releaseAdmissionServiceToken,
} from '../tokens.js';

export class IdentityHubProvider extends ServiceProvider<AppPluginApplication> {
  public readonly name: string = '@nocobase/app-plugin-identity-hub';

  public override register(): void {
    const { container } = this.app;
    const production = process.env.NODE_ENV === 'production';
    const hasBroker = container.has(messageBrokerServiceToken);
    if (production && !hasBroker) {
      throw new Error(
        'Identity Hub production requires @nocobase/app-plugin-message-broker. The default no-op OutboxPublisher is not a production delivery path (SYNC-07).',
      );
    }
    const outbox: OutboxPublisher = hasBroker
      ? new MessageBrokerOutboxPublisher(() =>
          container.resolve(messageBrokerServiceToken),
        )
      : new NoopOutboxPublisher();
    let services: IdentityHubServices | undefined;
    const resolveServices = (): IdentityHubServices => {
      services ??= createIdentityHubServices(
        new HubRuntime(container.resolve(databaseManagerToken), outbox),
      );
      return services;
    };
    container.singleton(controlBridgeAuthenticatorToken, () =>
      controlBridgeAuthenticatorFromEnv(),
    );
    container.singleton(personServiceToken, () => resolveServices().persons);
    container.singleton(
      identityLinkServiceToken,
      () => resolveServices().identities,
    );
    container.singleton(
      providerRegistryToken,
      () => resolveServices().providers,
    );
    container.singleton(
      organizationServiceToken,
      () => resolveServices().organizations,
    );
    container.singleton(appRegistryServiceToken, () => resolveServices().apps);
    container.singleton(
      appCatalogSyncServiceToken,
      () => resolveServices().catalogSync,
    );
    container.singleton(
      deploymentServiceToken,
      () => resolveServices().deployments,
    );
    container.singleton(
      deploymentResolveServiceToken,
      () => resolveServices().resolve,
    );
    container.singleton(
      membershipServiceToken,
      () => resolveServices().memberships,
    );
    container.singleton(identityAuditLogToken, () => resolveServices().audit);
    container.singleton(conflictQueueToken, () => resolveServices().conflicts);
    container.singleton(
      admissionPolicyToken,
      () => resolveServices().admission,
    );
    container.singleton(
      releaseAdmissionServiceToken,
      () => resolveServices().releaseAdmission,
    );
    container.singleton(
      outboxPublisherToken,
      () => resolveServices().runtime.outbox,
    );
    container.singleton(adapterRegistryToken, () => resolveServices().adapters);
    container.singleton(identitySyncServiceToken, () => resolveServices().sync);
    container.singleton(oidcFlowServiceToken, () => resolveServices().oidcFlow);
    container.singleton(
      oidcPersonResolveServiceToken,
      () => resolveServices().oidcPersons,
    );
    container.singleton(
      brokerProvisioningServiceToken,
      () => resolveServices().broker,
    );
    container.singleton(identityIamServiceToken, () => resolveServices().iam);
    container.singleton(
      appIdAliasServiceToken,
      () => resolveServices().aliases,
    );
  }
}
