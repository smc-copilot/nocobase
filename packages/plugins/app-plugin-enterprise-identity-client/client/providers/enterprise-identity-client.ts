import type { ClientApplication } from '@nocobase/app-client';
import { ServiceProvider } from '@nocobase/service-provider';

export class EnterpriseIdentityClientServiceProvider extends ServiceProvider<ClientApplication> {
  public readonly name: string =
    '@nocobase/app-plugin-enterprise-identity-client';

  public override register(): void {
    // Register browser-side services owned by this plugin here.
  }
}
