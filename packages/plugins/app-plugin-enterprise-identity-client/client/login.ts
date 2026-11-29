/**
 * Browser entry for enterprise sign-in. `apiBaseUrl` is the application's
 * `api.baseURL`, which already includes the public base path.
 *
 * Pass `{ link: true }` when linkMode is enabled so the Hub person binds to
 * the current local session user instead of creating an account.
 */
export function enterpriseIdentityLoginUrl(
  apiBaseUrl: string,
  options: { readonly link?: boolean; readonly returnTo?: string } = {},
): string {
  const base = apiBaseUrl.replace(/\/+$/u, '');
  const url = new URL(`${base}/identityClient/login`, window.location.origin);
  if (options.link) url.searchParams.set('link', '1');
  if (options.returnTo) url.searchParams.set('returnTo', options.returnTo);
  return `${url.pathname}${url.search}`;
}

export function redirectToEnterpriseIdentityLogin(
  apiBaseUrl: string,
  options: { readonly link?: boolean; readonly returnTo?: string } = {},
): void {
  window.location.assign(enterpriseIdentityLoginUrl(apiBaseUrl, options));
}
