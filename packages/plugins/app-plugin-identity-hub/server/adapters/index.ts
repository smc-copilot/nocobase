export {
  claimMappingFrom,
  claimValues,
  DEFAULT_CLAIM_MAPPING,
  extractIdentity,
  readClaim,
  type ClaimMapping,
} from './claim-mapping.js';
export { AdapterRegistry, type AdapterFactory } from './registry.js';
export { verifyIdToken } from './oidc.js';
export { HttpOidcClient, createHttpOidcClient } from './oidc-http-client.js';
export { JwksCache, DEFAULT_OIDC_CACHE_TTL_MS } from './jwks-cache.js';
export {
  SecretResolveError,
  createEnvSecretResolver,
} from './secret-resolver.js';
export type { SecretResolver } from './secret-resolver.js';
export type {
  AdapterDependencies,
  AuthenticationInput,
  CasdoorDirectoryClient,
  DirectoryPage,
  DirectoryPageInput,
  DirectoryUser,
  IdentityDirectoryConnector,
  IdentityProviderAdapter,
  IdentityResolveInput,
  LdapClient,
  OaLtpaVerifier,
  OAuth2UserInfoClient,
  OidcClient,
  OidcDiscoveryDocument,
  OidcVerifier,
  ProviderCapabilities,
  ProviderHealth,
  VerifiedIdentity,
} from './types.js';
