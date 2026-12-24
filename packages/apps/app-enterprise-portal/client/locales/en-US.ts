import fileUi from '../extensions/nocobase-file-component-ui/locales/en-US.js';
import type { LocaleResource } from '@nocobase/i18n';

import systemEnUS from './system/en-US.js';

const enUS = {
  // The template's own copy: the shell, the sign-in pages, shared components and the homepage. Keep it in
  // `./system/` so a template upgrade can replace it without touching the application's copy below.
  ...systemEnUS,
  ...fileUi,
  'auth.enterpriseIdentityLink': 'Unified identity login / link',
  navigation: {
    ...systemEnUS.navigation,
    home: 'Employee portal',
  },
  portal: {
    title: 'Employee application portal',
    description:
      'Open internal NocoBase apps admitted by Identity Hub Membership. External HTTPS, Octop, and Weknora keep independent rules.',
    isolationTitle: 'Local isolation test — not a production IAM switch',
    isolationBody:
      'Cards below are isolation fixtures. Identity Hub Membership is the admission authority for internal NocoBase apps. Tokens and secrets are not shown.',
    authorized: 'Authorized applications',
    authorizedHint:
      'Internal NocoBase launch re-checks Identity Hub Membership, enablement and health. Catalog registration does not grant access.',
    autoLaunchDisabled: 'No auto-open',
    autoLaunchIfSingle: 'Open if only one app',
    autoLaunchDefault: 'Open default app',
    empty: 'No authorized applications for this account.',
    open: 'Open',
    setDefault: 'Set as default',
    defaultApp: 'Default',
    launchOpened: 'Opened {{name}}',
    launchFailed: 'Unable to launch this application.',
    prefsSaved: 'Launch preference saved',
    defaultSaved: 'Default application saved',
    prefsFailed: 'Unable to save preferences.',
    userConfigHint:
      'Local user accounts and permissions are under System settings.',
    userConfigLink: 'User management',
    routeEntry: {
      title: 'Continue to Octop',
      description:
        'Choose an authorized Octop application. The portal issues a short-lived ticket and posts it to the Router.',
      redirecting: 'Submitting your ticket to the Router…',
      continue: 'Continue',
      empty: 'No Octop applications are available for routing.',
      errorTitle: 'Unable to continue',
      failed: 'Unable to issue a route ticket.',
      bindingRequired:
        'Link this account to Casdoor before using Router entry.',
      bindingAmbiguous:
        'Multiple Casdoor bindings conflict for this account. Ask an administrator to fix them.',
      selectionRequired: 'Select an application to continue.',
      accessDenied: 'You are not authorized for this application.',
      unavailable: 'Route tickets are not available right now.',
      disabledTitle: 'Router entry is disabled',
      disabledBody:
        'Portal routing is turned off for this deployment. Use the employee portal home page instead.',
    },
    catalogAuthorityTitle: 'Catalog registration does not grant access',
    catalogAuthorityBody:
      'Internal NocoBase apps use Identity Hub Membership. This page stores launch URLs and enablement. External HTTPS, Octop, and Weknora keep independent Casdoor rules and must not share that path.',
    catalogNeedUrl: 'Enter a valid http(s) launch URL before saving.',
    catalogImported: 'Application imported into the portal catalog',
    catalogSaved: 'Catalog application saved',
    catalogFailed: 'Unable to save the catalog application.',
    refreshFromCasdoor: 'Refresh from Casdoor',
    casdoorAppKey: 'Casdoor app',
    notInPortal: 'Not in portal',
    imported: 'Imported',
    importToPortal: 'Import',
    removeFromPortal: 'Disable in portal',
    enableInPortal: 'Enable in portal',
    configure: 'Configure',
    configureDrawerTitle: 'Application configuration',
    agentGrantsOnlyOctop:
      'Management API settings and connection tests apply to Octop applications only.',
    sortOrder: 'Sort',
    appCode: 'App code',
    appName: 'Name',
    appType: 'Type',
    baseUrl: 'Base URL',
    bindingIsolation:
      'Preview and commit bind Casdoor issuer+sub to local username via employeeNo. E-mail never auto-merges.',
    bindingCommitted: 'Bindings committed',
    bindingFailed: 'Unable to preview or commit bindings.',
    bindingPreview: 'Preview / commit JSON',
    preview: 'Preview',
    commit: 'Commit',
    issuer: 'Issuer',
    subject: 'Subject',
    localUserId: 'Local user',
    noBindings: 'No issuer+sub bindings yet.',
    auditTitle: 'Portal access audit',
    auditHint:
      'Audit rows store action, result and reason only. Secrets and tokens are never stored.',
    when: 'When',
    actor: 'Actor',
    action: 'Action',
    result: 'Result',
    reason: 'Reason',
    noAudit: 'No audit events yet.',
    connectionHintTitle: 'Server-side Casdoor credentials',
    connectionHintBody:
      'Endpoint, organization and client credentials come from server env or config. This page never shows secrets.',
    connectionErrorTitle: 'Casdoor management unavailable',
    connectionEnvHint:
      'Check CASDOOR_ENDPOINT, CASDOOR_ORGANIZATION, CASDOOR_CLIENT_ID and CASDOOR_CLIENT_SECRET on the server.',
    connectionOk: 'Casdoor connection succeeded',
    connectionFailed: 'Unable to reach Casdoor management.',
    testConnection: 'Test connection',
    readUsers: 'Sample users',
    readApplications: 'Sample applications',
    usersLoaded: 'Sample users loaded',
    usersFailed: 'Unable to list Casdoor users.',
    appsLoaded: 'Sample applications loaded',
    appsFailed: 'Unable to list Casdoor applications.',
    organization: 'Organization',
    authMode: 'Auth mode',
    applicationOwner: 'Application owner',
    permissionOwner: 'Permission owner',
    sampleUsers: 'Sample users',
    sampleApplications: 'Sample applications',
    userName: 'Username',
    displayName: 'Display name',
    department: 'Department',
    casdoorUsers: 'Casdoor users',
    userSearch: 'Search username or employee number',
    search: 'Search',
    pageOf: 'Page {{page}} / {{total}}',
    groupTree: 'Organization groups',
    refreshGroups: 'Refresh',
    noGroups: 'No Casdoor groups returned.',
    groupsFailed: 'Unable to list Casdoor groups.',
    selectGroup: 'Select a group',
    selectGroupHint: 'Choose a group in the tree to list its members.',
    memberCount: '{{count}} members',
    selectedCount: '{{count}} selected',
    includeSubDepartments: 'Include sub-departments',
    onlyUnauthorized: 'Only users without authorized apps',
    selectAllOnPage: 'Select all on this page',
    selectAllVisible: 'Select all filtered users',
    displayNameSearch: 'Filter by display name',
    authorizedApps: 'Authorized apps',
    selectUserFromGroup:
      'Select one or more employees in the middle list to edit application grants.',
    grantsHintTitle: 'Direct vs inherited grants',
    grantsHintBody:
      'Pick a group, then select employees. Saving writes the checked apps as each selected user’s direct portal grants.',
    grantsFor: 'Grants for {{name}}',
    grantsBatchFor: 'Batch grants ({{count}} users)',
    grantsBatchHint:
      'Checked apps become the direct grant set for every selected user. Unchecked apps are removed from their direct grants.',
    grantsBatchSaved: 'Saved grants for {{count}} users',
    selectUser: 'Select a user',
    selectUserHint:
      'Choose a Casdoor user on the left to edit application grants.',
    grantsReadOnly:
      'You can view grants but need configure permission to save.',
    grantsSaved: 'Application grants saved',
    grantsFailed: 'Unable to load or save application grants.',
    grantsStaleTitle: 'Stale Casdoor application names',
    grantsStaleHint:
      'Direct grants still include applications Casdoor no longer has: {{names}}. Saving will revoke those grants; check the new application name instead (for example octop-uat after a rename).',
    grantDirect: 'Direct grant',
    grantInherited: 'Inherited (cannot revoke here)',
  },
  settings: {
    ...systemEnUS.settings,
    portalAgentGrants: 'Agent grants',
    portalAgentGrantsDescription:
      'Create an Octop user for one authorized employee and install experts from published templates. Permissions inherit from the selected role. Tokens stay on the server.',
    portalAgentGrantsApplications: 'Octop applications',
    portalAgentGrantsEmployees: 'Authorized employees {{count}}',
    portalAgentGrantsTemplates: 'Published templates',
    portalAgentGrantsEmptyApplications:
      'No Octop application has Agent Grants enabled.',
    portalAgentGrantsSelectApplication: 'Select an Octop application.',
    portalAgentGrantsSelectEmployee: 'Select one employee.',
    portalAgentGrantsSelectTemplate: 'Select one published template.',
    portalAgentGrantsSearchEmployees: 'Search employees',
    portalAgentGrantsSearchTemplates: 'Search templates',
    portalAgentGrantsNoTemplates: 'This instance has no published templates.',
    portalAgentGrantsColumnUser: 'User',
    portalAgentGrantsColumnEmail: 'Email',
    portalAgentGrantsColumnAccount: 'Account',
    portalAgentGrantsColumnSync: 'Account sync',
    portalAgentGrantsColumnExperts: 'Authorized experts',
    portalAgentGrantsColumnWeKnora: 'WeKnora registration',
    portalAgentGrantsColumnNewApi: 'NEW-API registration',
    portalAgentGrantsWeKnoraRegistered: 'Registered',
    portalAgentGrantsWeKnoraUnregistered: 'Not registered',
    portalAgentGrantsWeKnoraMissingNo: 'Employee number missing',
    portalAgentGrantsWeKnoraLoginFailed: 'Admin login failed',
    portalAgentGrantsNewApiIssued: 'Issued',
    portalAgentGrantsNewApiPolicy: 'Issuance policy missing',
    portalAgentGrantsNewApiUnregistered: 'Not registered',
    portalAgentGrantsNewApiProbeOff: 'Not enabled',
    portalAgentGrantsColumnActions: 'Actions',
    portalAgentGrantsRemove: 'Remove',
    portalAgentGrantsRemoveTitle: 'Remove unsynced employee',
    portalAgentGrantsRemoveHint:
      "This revokes the employee's direct grant for the selected Octop application. It does not delete the Casdoor account and does not change synced Octop users.",
    portalAgentGrantsRemoveDone: 'Application grant removed',
    portalAgentGrantsRemoveStillAuthorized:
      'The direct grant was removed, but the employee still inherits access through a Casdoor group or role. Adjust that membership in Casdoor.',
    portalAgentGrantsRemoveFailed: 'Failed to remove the application grant',
    portalAgentGrantsAccountExists:
      'This employee already has an account on this Octop instance. This action will not create a user, and default expert stays empty.',
    portalAgentGrantsAccountExistsShort: 'Synced',
    portalAgentGrantsAccountMissing: 'Not created',
    portalAgentGrantsUnsynced: 'Not synced',
    portalAgentGrantsAccountDisabled: 'Disabled',
    portalAgentGrantsSyncLoading: 'Syncing…',
    portalAgentGrantsSyncFilter: 'Sync status',
    portalAgentGrantsSyncFilterAll: 'All',
    portalAgentGrantsSyncFilterUnsynced: 'Not synced',
    portalAgentGrantsSyncFilterSynced: 'Synced',
    portalAgentGrantsOctopUserId: 'Octop user ID',
    portalAgentGrantsInstalledExperts: 'Installed experts',
    portalAgentGrantsNoExperts: 'No installed experts.',
    portalAgentGrantsAlreadyInstalled: 'Installed',
    portalAgentGrantsAgentId: 'Agent ID',
    portalAgentGrantsPublishedExpertId: 'Published template ID',
    portalAgentGrantsExpertState: 'State',
    portalAgentGrantsBootstrapPending: 'Created (initializing)',
    portalAgentGrantsCreate: 'Create user',
    portalAgentGrantsCreateTitle: 'Create Octop user',
    portalAgentGrantsCreateHint:
      'Username, display name, and email are read-only. Permissions inherit from the selected role. Backend type is fixed to the docker sandbox.',
    portalAgentGrantsInstallTitle: 'Install experts',
    portalAgentGrantsInstallHint:
      'Existing accounts skip user create and keep their default expert. Only missing templates are created.',
    portalAgentGrantsInstallExperts: 'Install experts',
    portalAgentGrantsFillResources: 'Initialize / fill resources',
    portalAgentGrantsFillDone: 'Resource initialization submitted',
    portalAgentGrantsFillIncomplete:
      'Resource initialization did not finish successfully',
    portalAgentGrantsFillFailed: 'Resource initialization was not submitted',
    portalAgentGrantsUnboundOctop: 'Octop account is not bound',
    portalAgentGrantsInstallDone: 'Expert install submitted',
    portalAgentGrantsDefaultExpert: 'Default expert',
    portalAgentGrantsDefaultExpertOptional:
      'Optional. Leave unset to create the account without a default expert, or only install the selected experts.',
    portalAgentGrantsDefaultExpertNone: 'None',
    portalAgentGrantsUsername: 'Username',
    portalAgentGrantsDisplayName: 'Display name',
    portalAgentGrantsEmail: 'Email',
    portalAgentGrantsDirectory: 'Directory account',
    portalAgentGrantsDirectoryHint:
      'LDAP is on by default. Turning it off requires a local password.',
    portalAgentGrantsDirectoryLocked: 'Directory account',
    portalAgentGrantsDirectoryNote:
      'Directory login stays on. This version does not create a local Octop password.',
    portalAgentGrantsPassword: 'Password',
    portalAgentGrantsConfirmPassword: 'Confirm password',
    portalAgentGrantsRole: 'Role',
    portalAgentGrantsPermissions: 'Permissions',
    portalAgentGrantsMaxAgents: 'Max agents',
    portalAgentGrantsTokenQuota: 'Token quota',
    portalAgentGrantsWorkspaceRoot: 'Workspace root',
    portalAgentGrantsBackendTypes: 'Resource policy',
    portalAgentGrantsDockerSandbox: 'docker sandbox',
    portalAgentGrantsCreateDefaultExpert: 'Create default expert',
    portalAgentGrantsBoundTemplate: 'Bound published template',
    portalAgentGrantsNoBoundTemplate:
      'Select a published template before creating a default expert.',
    portalAgentGrantsLdapRequired:
      'Octop LDAP is not ready. Directory accounts cannot be created until it is configured.',
    portalAgentGrantsNullableHint: 'Leave blank for null. Blank is not zero.',
    portalAgentGrantsInvalidForm:
      'Check the role, expert selection (existing accounts need at least one), default expert, and password before submitting.',
    portalAgentGrantsSubmit: 'Create user',
    portalAgentGrantsUserCreated: 'User created',
    portalAgentGrantsCompleted: 'Completed',
    portalAgentGrantsPartial: 'Partial success',
    portalAgentGrantsExpertsProgress: 'experts processed',
    portalAgentGrantsBootstrapFailed: 'Expert initialization failed',
    portalAgentGrantsOutcomeUnknown: 'Outcome unknown',
    portalAgentGrantsOutcomeUnknownHint:
      'The create request did not return a confirmed result. Reconcile reads Octop and does not send another create.',
    portalAgentGrantsReconcile: 'Reconcile',
    portalAgentGrantsRefreshStatus: 'Refresh status',
    portalAgentGrantsGrantDirect: 'Direct',
    portalAgentGrantsGrantInherited: 'Inherited',
    portalAgentGrantsForbidden: 'Forbidden',
    portalAgentGrantsTemplateId: 'Template ID',
    portalAgentGrantsPublisher: 'Publisher',
    portalAgentGrantsUpdatedAt: 'Updated',
    portalAgentGrantsFailed: 'Unable to load or create the Agent Grant.',
    portalAgentGrantsReadOnly:
      'You can view Agent Grants but need configure permission to create a user.',
    portalAgentGrantsEnabled: 'Enable Agent Grants',
    portalAgentGrantsSupportsInstallAsUser: 'Enable install-as-user (as_user)',
    portalAgentGrantsSupportsInstallAsUserHint:
      'Enable only after this Octop instance is verified to honor ?as_user= and create agents under the target employee — not the admin. Default is off.',
    portalAgentGrantsApiBaseUrl: 'Management API base URL',
    portalAgentGrantsApiAuthMode: 'Management API auth',
    portalAgentGrantsBearerEnv: 'Bearer token env',
    portalAgentGrantsPasswordLoginEnv: 'Password login env',
    portalAgentGrantsApiTokenEnv: 'Token env name',
    portalAgentGrantsApiUsernameEnv: 'Username env name',
    portalAgentGrantsApiPasswordEnv: 'Password env name',
    portalAgentGrantsEnvNameHint:
      'Enter server environment variable names only (for example OCTOP_API_TOKEN_99170). This page never shows or stores token or password values. Use the API origin without a trailing /api.',
    portalAgentGrantsConfigSaved: 'Agent Grants connection saved',
    portalAgentGrantsConfigFailed:
      'Unable to save the Agent Grants connection.',
    portalAgentGrantsNeedApiUrl:
      'Enter an http(s) management API origin before enabling Agent Grants (for example https://ai.superic.com:8091, without /api).',
    portalAgentGrantsNeedEnvName:
      'Enter a valid environment variable name (letters, digits, underscore). Do not paste a token or password into this form; put the real value in the application .env.',
    portalAgentGrantsSaveBeforeTest:
      'Enable Agent Grants and save successfully before testing the connection.',
    portalAgentGrantsTestConnection: 'Test management connection',
    portalAgentGrantsConnectionOk: 'Octop management connection succeeded',
    portalAgentGrantsConnectionFailed:
      'Unable to reach the Octop management API.',
    portalAgentGrantsOptionsFailed:
      'Unable to load roles or permissions. Creating is blocked.',
    portalAgentGrantsLookupFailed:
      'Unable to read the Octop account. Creating is blocked.',
    portalAgentGrantsNoAdminRole: 'Administrator roles are not available here.',
    portalAgentUsers: 'Agent user management',
    portalAgentUsersDescription:
      'Authorized employees across Octop instances. Initialize an account or install experts for the selected row.',
    portalAgentUsersCount: 'Employees {{count}}',
    portalAgentUsersSyncFilter: 'Sync status',
    portalAgentUsersSyncAll: 'All',
    portalAgentUsersSyncUnsynced: 'Not synced',
    portalAgentUsersSyncSynced: 'Synced',
    portalAgentUsersInstance: 'Instance',
    portalAgentUsersInstanceAll: 'All instances',
    portalAgentUsersDepartment: 'Department',
    portalAgentUsersDepartmentAll: 'All departments',
    portalAgentUsersDepartmentSelected: '{{count}} departments selected',
    portalAgentUsersDepartmentClear: 'Clear departments',
    portalAgentUsersSearch: 'Search users',
    portalAgentUsersColumnUser: 'User',
    portalAgentUsersColumnEmail: 'Email',
    portalAgentUsersColumnAccount: 'Account',
    portalAgentUsersColumnDepartment: 'Department',
    portalAgentUsersColumnInstance: 'Instance',
    portalAgentUsersColumnSync: 'Account sync',
    portalAgentUsersColumnExperts: 'Authorized experts',
    portalAgentUsersColumnActions: 'Actions',
    portalAgentUsersManage: 'Manage',
    memberResourceKnowledge: 'Knowledge base',
    memberResourceNativeKnowledge: 'Native knowledge base',
    memberResourceOctopMcp: 'octop-mcp',
    memberResourceOctopMcpUnsynced:
      'The account on this instance is not synced',
    memberResourceOctopMcpNeedGateway:
      'Finish WeKnora gateway setup for this employee first',
    memberResourceOctopMcpDisabled: 'The account on this instance is disabled',
    memberResourceOctopMcpPushing: 'Pushing…',
    memberResourceOctopMcpPushed:
      'Pushed to {{instance}}. The employee can select Knowledge Base in chat.',
    memberResourceOctopMcpUnknown:
      'The push result is unconfirmed. Check the connection on this instance first.',
    memberResourceOctopMcpFailed:
      'Unable to push the Octop knowledge-base connection',
    memberResourceGatewayOpen: 'Open WeKnora',
    memberResourceGatewayNeedModels: 'Knowledge · needs models',
    memberResourceGatewayNeedKey: 'Knowledge · retrieve key',
    memberResourceGatewayReady: 'Knowledge · configured',
    memberResourceGatewayReconfigure: 'Knowledge · reconfigure',
    memberResourceGatewayPending: 'Knowledge · pending',
    memberResourceGatewayTitle: 'WeKnora gateway',
    memberResourceGatewayEnsure: 'Create or reuse user',
    memberResourceGatewayModels: 'Configure space models',
    memberResourceGatewayRemodel: 'Reconfigure',
    memberResourceGatewayUserReady:
      'User is ready and the business key is stored',
    memberResourceGatewayUserMissing: 'Gateway user is not opened yet',
    memberResourceGatewayModelsReady:
      'Default roles 4/4 and personal library confirmed',
    memberResourceGatewayModelsMissing: 'Space models are not confirmed',
    memberResourceGatewayNeedToken:
      'Create the model token on this row before configuring space models',
    memberResourceGatewayUnconfigured:
      'The WeKnora gateway is not configured. Set WK_GATEWAY_BASE_URL and WK_GATEWAY_API_KEY on the server.',
    memberResourceGatewayConfirmedAt: 'Last confirmed {{time}}',
    memberResourceGatewayFailed: 'WeKnora gateway action failed',
    memberResourceGatewayRetrieveKey: 'Retrieve business key',
    memberResourceGatewayVerify: 'Verify MCP connection',
    memberResourceGatewayVerifying: 'Verifying…',
    memberResourceGatewayRefresh: 'Refresh',
    memberResourceGatewayVerifyNeedModels:
      'Complete space model configuration before verifying',
    memberResourceGatewayVerifyNeedKey:
      'Open the user or retrieve the business key first',
    memberResourceGatewayMcpOk: 'MCP connection is healthy',
    memberResourceGatewayMcpPartial:
      'MCP connected, knowledge-base list incomplete',
    memberResourceGatewayMcpAuthFailed:
      'Employee business key was rejected by the gateway',
    memberResourceGatewayMcpListFailed:
      'MCP connected, knowledge-base read failed',
    memberResourceGatewayMcpFailed: 'MCP verification failed',
    memberResourceGatewayMcpOriginRejected:
      'The gateway rejected the request origin',
    memberResourceGatewayMcpSessionInvalid:
      'The MCP session is invalid. Verify again.',
    memberResourceGatewayMcpEndpointMissing: 'Check the MCP endpoint',
    memberResourceGatewayMcpToolMissing:
      'The knowledge-base list tool is unavailable',
    memberResourceGatewayMcpAccessDenied: 'Knowledge-base read was denied',
    memberResourceGatewayMcpScopeInvalid: 'Scope validation failed',
    memberResourceGatewayMcpResponseInvalid: 'Response validation failed',
    memberResourceGatewayMcpTimeout:
      'The MCP request timed out or the gateway is unavailable',
    memberResourceGatewayMcpProtocol: 'MCP protocol validation failed',
    memberResourceGatewayOwnCount: '{{count}} accessible own knowledge bases',
    memberResourceGatewayOwnEmpty: 'No accessible own knowledge bases',
    memberResourceGatewayReverify: 'Verify again',
    memberResourceGatewayAuthHint:
      'Check the credential and authorization status',
    memberResourceGatewayOwnBases: 'Accessible own knowledge bases',
    memberResourceGatewayBaseName: 'Name',
    memberResourceGatewayBaseId: 'ID',
    memberResourceGatewayBaseType: 'Type',
    memberResourceGatewayBaseAccess: 'Access',
    memberResourceGatewayTypeDocument: 'Document library',
    memberResourceGatewayWritable: 'Read and write',
    memberResourceGatewayReadOnly: 'Read-only',
    memberResourceGatewayDetails: 'Details',
    memberResourceGatewayProtocolVersion: 'Protocol version',
    memberResourceGatewayStage: 'Stage',
    memberResourceGatewayRequestId: 'Request ID',
    memberResourceGatewayDuration: '{{ms}} ms',
    memberResourceNewApi: 'Model settings',
    memberResourceCreateNewApi: 'Create model',
    memberResourceKeyCreated: 'Model key created',
    memberResourceKeyReused: 'Existing model key reused',
    memberResourceKeyPending: 'Model status is unconfirmed. Refresh to check.',
    memberResourceKeyConfigFailed:
      'Unable to issue the model key. Check the NEW-API configuration.',
    memberResourceKeyBusy: 'This employee model key is already being issued',
    memberResourceWeKnoraTitle: 'WeKnora knowledge base',
    memberResourceNewApiTitle: 'NEW-API model settings',
    memberResourceSpaceId: 'Space ID',
    memberResourceLogin: 'Login account',
    memberResourceDisable: 'Disable',
    memberResourceEnable: 'Enable',
    memberResourceDisableTitle: 'Disable the WeKnora account',
    memberResourceDisableHint:
      'This employee will not be able to sign in to this WeKnora account.',
    memberResourceKeyName: 'Key name',
    memberResourceApiKey: 'API key',
    memberResourceGroup: 'Group',
    memberResourceModels: 'Token model limits',
    memberResourceModelsEmpty: 'No models yet',
    memberResourceModelChat: 'Chat',
    memberResourceModelVision: 'Vision',
    memberResourceModelEmbedding: 'Embedding',
    memberResourceModelRerank: 'ReRank',
    memberResourceLoadFailed: 'Unable to read the employee resource.',
    portalAgentGrantsOwnerPending:
      'All four model purposes and defaults are configured. The space key awaits owner approval.',
    memberResourcePlatformKey:
      'Cannot read models. Check the platform API key for this instance.',
    memberResourceAccessDenied:
      'WeKnora denied access. Check account, space and model permissions.',
    memberResourceSpaceUnverified:
      'Models are hidden until the employee’s personal space is verified.',
    memberResourceStatusFailed:
      'Account status change unconfirmed. Reopen to check.',
    memberResourceDefault: 'Default',
    memberResourceSnapshot:
      'NEW-API could not be read. Showing the saved local record.',
    memberResourceKeyUnavailable: 'Key unavailable',
    memberResourceNoSnapshot: 'No local model list saved',
    memberResourceNoLimits: 'The token returned no model limit list',
    portalAgentUsersInitialize: 'Initialize',
    portalAgentUsersEmpty: 'No authorized employees.',
    portalWeknora: 'WeKnora resource management',
    portalWeknoraDescription:
      'Configure WeKnora management connections and per-capability checks. This module reads Casdoor grant results and does not change application authorization.',
    portalWeknoraInstance: 'Instance',
    portalWeknoraApplications: 'WeKnora applications',
    portalWeknoraEmptyApplications:
      'No catalog application has appType=weknora. Create the catalog record first.',
    portalWeknoraSelectApplication: 'Select a WeKnora application.',
    portalWeknoraReadOnly:
      'You can view instance configuration. Saving, connection checks, identity confirmation, and local disable require connection-config permission.',
    portalWeknoraFrozen: 'Management writes are frozen',
    portalWeknoraFrozenHint:
      'Catalog app type, Casdoor mapping, or deployment identity drifted ({{reason}}). Confirm the same logical instance before writing again. Casdoor grants and app launch are unchanged.',
    portalWeknoraProbeTenant: 'Probe space ID',
    portalWeknoraProbeTenantHint:
      'Opaque WeKnora space id used for space-level read checks. Leave empty to skip those checks. The first catalog space is never auto-selected.',
    portalWeknoraSavedTarget:
      'Saved target {{url}}, revision {{revision}}, probe space {{space}}.',
    portalWeknoraNotSaved: 'not saved',
    portalWeknoraNoProbeSpace: 'not configured',
    portalWeknoraSaveBeforeCheck:
      'Save the draft before running checks. Checks use the saved target, not unsaved edits.',
    portalWeknoraConflict: 'The saved configuration changed',
    portalWeknoraConflictHint:
      'Your draft was kept. Current saved revision is {{revision}}. Reload the latest configuration, compare, and save again.',
    portalWeknoraReloadLatest: 'Load latest configuration',
    portalWeknoraConfirm: 'Confirm same deployment',
    portalWeknoraConfirmTitle: 'Confirm this is the same logical deployment',
    portalWeknoraConfirmHint:
      'This updates the local confirmed identity only. It does not enable management writes, change Casdoor, or create remote business resources.',
    portalWeknoraConfirmReason:
      'Administrator confirmed the same logical deployment.',
    portalWeknoraConfirmEvidence:
      'Administrator compared the catalog mapping, normalized management target, and approved credential references.',
    portalWeknoraConfirmDone: 'Identity confirmed locally',
    portalWeknoraConfirmFailed: 'Unable to confirm WeKnora identity.',
    portalWeknoraDisable: 'Disable management writes',
    portalWeknoraDisableTitle: 'Disable management writes locally',
    portalWeknoraDisableHint:
      'This only sets managementEnabled=false. It does not query DNS, call WeKnora, resolve secrets, or delete remote resources. Read-only checks may still run when identity and outbound policy allow.',
    portalWeknoraDisableReason:
      'Administrator disabled management writes locally.',
    portalWeknoraDisableDone: 'Management writes disabled locally',
    portalWeknoraDisableFailed: 'Unable to disable WeKnora management writes.',
    portalWeknoraWritePending: 'Write access pending execution verification',
    portalWeknoraCurrentness:
      'Evidence currentness: {{currentness}}. Checked at {{checkedAt}}.',
    portalWeknoraDeploymentKey: 'Deployment key',
    portalWeknoraExpectedVersion: 'Expected version',
    portalWeknoraApiBaseUrl: 'Management API base URL',
    portalWeknoraPlatformKeyRef: 'Platform API key reference',
    portalWeknoraSystemAdminRef: 'System-admin session reference',
    portalWeknoraTenantOperatorRef: 'Tenant operator reference',
    portalWeknoraRefNone: 'Not configured',
    portalWeknoraManagementEnabled: 'Allow management writes',
    portalWeknoraManagementEnabledHint:
      'Off by default. Turning this off blocks new remote writes without changing Casdoor grants or application launch.',
    portalWeknoraSave: 'Save connection',
    portalWeknoraTestConnection: 'Run capability checks',
    portalWeknoraConfigSaved: 'WeKnora connection saved',
    portalWeknoraConfigFailed: 'Unable to save the WeKnora connection.',
    portalWeknoraCheckDone: 'Capability checks finished',
    portalWeknoraCheckFailed: 'Unable to run WeKnora capability checks.',
    portalWeknoraNoOverallHealthy:
      'The API returned an overall healthy flag, which this module must not display.',
    portalWeknoraChecks: 'Capability checks',
    portalWeknoraChecksHint:
      'Results are listed by category. A read pass is not a write proof. There is no overall healthy status. Unknown RBAC is not isolation in effect. Checks may log in for native reads and do not create or modify business resources.',
    portalWeknoraCheckCategory: 'Capability',
    portalWeknoraCheckVerdict: 'Result',
    portalWeknoraCheckSummary: 'Evidence',
    portalWeknoraCheckPending: 'Not checked yet.',
    portalWeknoraCheck: {
      network: 'Network and address',
      version: 'Version',
      platformCredential: 'Platform credential',
      userManagement: 'User management',
      spaceOperations: 'Space operations',
      rbacEnforcement: 'RBAC enforcement',
      modelsAgents: 'Models and agents',
      sharing: 'Sharing',
    },
    portalWeknoraVerdict: {
      passed: 'Read passed',
      failed: 'Failed',
      unknown: 'Unknown (not passed)',
      notConfigured: 'Not configured',
      pendingExecutionVerification: 'Pending execution verification',
      unavailable: 'Unavailable',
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
