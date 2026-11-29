/**
 * Broker account projection. A broker issues OIDC subjects. It is not the
 * authority for a Person.
 */
export interface BrokerAccountInput {
  readonly personId: string;
  readonly email?: string;
  readonly displayName?: string;
  readonly username?: string;
}

export type BrokerAccountStatus = 'created' | 'invited' | 'linked';

export interface BrokerAccountOutcome {
  readonly subject: string;
  readonly status: BrokerAccountStatus;
  readonly detail?: unknown;
}

export interface BrokerClientInput {
  readonly deploymentId: string;
  readonly name: string;
  readonly redirectUris: readonly string[];
  readonly postLogoutRedirectUris?: readonly string[];
}

export interface BrokerClientRegistration {
  readonly clientId: string;
  /**
   * Placeholder such as `env:NAME`. This is not the secret.
   * Callers persist this reference and never the secret.
   */
  readonly clientSecretRef: string;
  /**
   * One-time plaintext secret. Return it to the admin once.
   * Do not write it to the database, the audit log, or logs.
   */
  readonly clientSecret: string;
}

export interface BrokerProvisioningAdapter {
  readonly brokerId: string;
  createOrInviteAccount(
    input: BrokerAccountInput,
  ): Promise<BrokerAccountOutcome>;
  disableAccount(input: { readonly subject: string }): Promise<void>;
  enableAccount(input: { readonly subject: string }): Promise<void>;
  registerClient(input: BrokerClientInput): Promise<BrokerClientRegistration>;
  resolveSubject?(input: {
    readonly subject: string;
  }): Promise<{ readonly exists: boolean }>;
}

export interface CasdoorProvisioningConfig {
  readonly endpoint: string;
  readonly organization: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly applicationOwner?: string;
  readonly cert?: string;
  readonly fetchImpl?: typeof fetch;
  readonly randomBytes?: (size: number) => Buffer;
}
