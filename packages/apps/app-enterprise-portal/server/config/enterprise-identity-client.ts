import { defineEnterpriseIdentityClientConfig } from '@nocobase/app-plugin-enterprise-identity-client/config';

/**
 * Portal keeps Casdoor browser login and catalog Enforce. Enterprise identity
 * runs in linkMode so a Hub person binds to the existing local user and never
 * creates a second account.
 */
export default defineEnterpriseIdentityClientConfig({
  linkMode: true,
});
