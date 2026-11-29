/**
 * Browser entry for enterprise sign-in. `apiBaseUrl` is the application's
 * `api.baseURL`, which already includes the public base path.
 */
export function enterpriseIdentityLoginUrl(apiBaseUrl: string): string {
  const base = apiBaseUrl.replace(/\/+$/u, '');
  return `${base}/identityClient/login`;
}

export function redirectToEnterpriseIdentityLogin(apiBaseUrl: string): void {
  window.location.assign(enterpriseIdentityLoginUrl(apiBaseUrl));
}
