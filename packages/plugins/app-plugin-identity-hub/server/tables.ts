/** Physical collection names. Migrations spell the same names inline and do not import this module. */
export const tables = {
  persons: 'identityHubPersons',
  identities: 'identityHubPersonIdentities',
  providers: 'identityHubProviders',
  organizations: 'identityHubOrganizations',
  departments: 'identityHubDepartments',
  personDepartments: 'identityHubPersonDepartments',
  personAliases: 'identityHubPersonAliases',
  apps: 'identityHubApps',
  deployments: 'identityHubAppDeployments',
  memberships: 'identityHubAppMemberships',
  audit: 'identityHubAuditEvents',
  syncRuns: 'identityHubSyncRuns',
  conflicts: 'identityHubConflicts',
  oidcTransactions: 'identityHubOidcTransactions',
  brokerSubjects: 'identityHubBrokerSubjects',
  admissionDecisions: 'identityHubAdmissionDecisions',
} as const;
