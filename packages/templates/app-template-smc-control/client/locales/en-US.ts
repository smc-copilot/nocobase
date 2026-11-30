import fileUi from '../extensions/nocobase-file-component-ui/locales/en-US.js';
import type { LocaleResource } from '@nocobase/i18n';

import systemEnUS from './system/en-US.js';

const enUS = {
  // The template's own copy: the shell, the sign-in pages, shared components and the homepage. Keep it in
  // `./system/` so a template upgrade can replace it without touching the application's copy below.
  ...systemEnUS,
  ...fileUi,
  // The application's copy goes here, one group per feature. A shared group such as `navigation` is extended by
  // spreading the system one first, `navigation: { ...systemEnUS.navigation, orders: 'Orders' }`, since a group
  // written here replaces the system group of the same name rather than merging with it.
  agentAuthorization: {
    title: 'Agent authorization',
    description:
      'Register agent clients, review grants, and read the authorization audit.',
    clients: 'Clients',
    clientsDescription:
      'Create and edit clients, rotate secrets, and enable or disable access.',
    grants: 'Grants',
    grantsDescription: 'Active and revoked authorizations.',
    audit: 'Audit',
    auditDescription: 'Client changes and grant revocations.',
    name: 'Name',
    nameRequired: 'Enter a name.',
    clientDescription: 'Description',
    instanceLabel: 'Instance',
    clientId: 'Client ID',
    redirectUris: 'Redirect URIs',
    redirectUrisHint: 'One URI per line, or separate them with commas.',
    redirectUrisRequired: 'Add at least one redirect URI.',
    allowedOrigins: 'Allowed origins',
    allowedOriginsHint: 'One origin per line, or separate them with commas.',
    origins: 'Origins',
    originsMore: '+{{count}} more',
    invalidUrls: 'Enter absolute http or https URLs.',
    tooManyEntries: 'Enter at most {{count}} values.',
    authMethod: 'Authentication method',
    authMethodLabel: {
      client_secret_post: 'Client secret (POST body)',
      client_secret_basic: 'Client secret (HTTP Basic)',
    },
    scopes: 'Scopes',
    scope: {
      'business-ui:view': 'View business UI',
      'business-ui:edit': 'Edit business UI',
    },
    status: 'Status',
    enabled: 'Enabled',
    disabled: 'Disabled',
    actions: 'Actions',
    create: 'Create client',
    edit: 'Edit',
    save: 'Save',
    cancel: 'Cancel',
    rotate: 'Rotate secret',
    enable: 'Enable',
    disable: 'Disable',
    revoke: 'Revoke',
    secretOnce: 'Copy this secret now. It is not shown again.',
    empty: 'Nothing to show.',
    requestFailed: 'The request failed.',
    client: 'Client',
    user: 'User',
    audience: 'Audience',
    expires: 'Expires',
    noExpiry: 'No expiry',
    grant: 'Grant',
    when: 'When',
    action: 'Action',
    decision: 'Decision',
  },
  enterpriseDeployment: {
    title: 'Enterprise deployments',
    description:
      'Bindings, publishers, and the host runtime reported by Control.',
    detail: 'Deployment',
    app: 'App',
    environment: 'Environment',
    runtimeStatus: 'Runtime status',
    bindingStatus: 'Binding status',
    releaseApp: 'Release app',
    host: 'Host',
    currentVersion: 'Current version',
    lastDeployment: 'Last deployment',
    operator: 'Operator',
    publisher: 'Publisher',
    hubDeployment: 'Hub deployment',
    empty: 'No deployments match these filters.',
    loading: 'Loading deployments.',
    failed: 'Deployments could not be loaded.',
    forbidden: 'You cannot view these deployments.',
    all: 'All',
    sections: {
      app: 'Hub application',
      environment: 'Environment',
      publishers: 'Publisher assignment',
      timeline: 'Operation timeline',
      runtime: 'Runtime',
    },
    publishersHidden:
      'Assignment details stay with platform administrators. The server still checks every request.',
    columns: {
      operation: 'Operation',
      release: 'Release',
      decision: 'Admission',
      publisher: 'Publisher',
      approver: 'Approver',
      started: 'Started',
      step: 'Host stage',
      health: 'Health',
      state: 'State',
      error: 'Error',
      attempt: 'Attempt',
    },
    actions: {
      deploy: 'Deploy',
      upgrade: 'Upgrade',
      rollback: 'Rollback',
      restart: 'Restart',
      assign: 'Assign publisher',
      create: 'Create binding',
      recover: 'Recover',
      retry: 'Retry',
    },
    notices: {
      deploy: 'Deploy requested.',
      upgrade: 'Upgrade requested.',
      rollback: 'Rollback requested.',
      restart: 'Restart requested.',
      assign: 'Publisher assigned.',
      created: 'Binding requested.',
      recovered: 'Recovery requested.',
      retried: 'Retry requested.',
    },
    form: {
      releaseId: 'Release ID',
      checksum: 'Checksum',
      sourceCommit: 'Source commit',
      userId: 'User ID',
      role: 'Role',
      appId: 'App ID',
      environmentId: 'Environment ID',
      publicBaseUrl: 'Public URL',
      identityMode: 'Identity mode',
      hubDeploymentId: 'Hub deployment ID',
      hubDeploymentRequired: 'Enterprise mode needs a Hub deployment ID.',
    },
    roles: {
      publisher: 'Publisher',
      observer: 'Observer',
    },
    runtime: {
      unknown: 'Unknown',
      queued: 'Queued',
      starting: 'Starting',
      running: 'Running',
      stopped: 'Stopped',
      failed: 'Failed',
      waiting: 'Waiting',
      degraded: 'Degraded',
    },
    binding: {
      pending: 'Pending',
      active: 'Active',
      disabled: 'Disabled',
      needsReview: 'Needs review',
    },
  },
};

/**
 * The shape every locale of this application follows, derived from the English wording above.
 *
 * Anything a plugin does not translate falls back to this namespace, so a term defined here is reused everywhere
 * without each plugin repeating it.
 */
export type AppResource = LocaleResource<typeof enUS>;

export default enUS;
