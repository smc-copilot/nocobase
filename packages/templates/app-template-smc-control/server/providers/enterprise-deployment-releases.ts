/**
 * Binds Releases into the enterprise-deployment plugin. The adapter reads
 * environments and allocates release apps through releasesToken. It does not
 * write rel* tables itself.
 */
import { releasesToken } from '@nocobase/app-plugin-releases/server/tokens';
import {
  releasesPortFromReleases,
  releasesPortToken,
} from '@nocobase/app-plugin-enterprise-deployment/server';
import type { Application } from '@nocobase/app-server/application';
import { ServiceProvider } from '@nocobase/service-provider';

export default class EnterpriseDeploymentReleasesProvider extends ServiceProvider<Application> {
  public readonly name: string = 'app/enterprise-deployment-releases';

  public override register(): void {
    const { container } = this.app;
    if (container.has(releasesPortToken)) return;
    container.singleton(releasesPortToken, () =>
      releasesPortFromReleases(container.resolve(releasesToken)),
    );
  }
}
