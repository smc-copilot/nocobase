/**
 * Binds the Releases managed-operation gate. The factory does not resolve
 * Releases while Releases is still being constructed; evidence is read on
 * the call. Unbound in any other application, Releases keeps its native path.
 */
import { databaseManagerToken } from '@nocobase/db';
import {
  ManagedOperationGate,
  admissionFactsFromReleases,
  enterpriseDeploymentAccessToken,
  hubRegistryPortToken,
  unconfiguredHubRegistry,
} from '@nocobase/app-plugin-enterprise-deployment/server';
import {
  releasesManagedOperationGateToken,
  releasesToken,
} from '@nocobase/app-plugin-releases/server';
import type { Application } from '@nocobase/app-server/application';
import { ServiceProvider } from '@nocobase/service-provider';

export default class EnterpriseDeploymentGateProvider extends ServiceProvider<Application> {
  public readonly name: string = 'app/enterprise-deployment-gate';

  public override register(): void {
    const { container } = this.app;
    if (container.has(releasesManagedOperationGateToken)) return;
    container.singleton(releasesManagedOperationGateToken, () => {
      return new ManagedOperationGate({
        database: container.resolve(databaseManagerToken),
        hub: () =>
          container.has(hubRegistryPortToken)
            ? container.resolve(hubRegistryPortToken)
            : unconfiguredHubRegistry(),
        evidence: () =>
          admissionFactsFromReleases(container.resolve(releasesToken), {
            database: container.resolve(databaseManagerToken),
            ...(container.has(enterpriseDeploymentAccessToken)
              ? { access: container.resolve(enterpriseDeploymentAccessToken) }
              : {}),
          }),
      });
    });
  }
}
