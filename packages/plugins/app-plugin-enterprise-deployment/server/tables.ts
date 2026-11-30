/** Physical collection names. Migrations spell the same names and do not import this module. */
export const tables = {
  bindings: 'enterpriseDeploymentBindings',
  operations: 'enterpriseDeploymentOperations',
  publishers: 'enterpriseDeploymentBindingPublishers',
  outbox: 'enterpriseDeploymentHubSyncOutbox',
} as const;
