import { fileURLToPath } from 'node:url';

import { describeMigration } from '@nocobase/app-testing/server';

const source = (packageName: string, directory: string) => ({
  packageName,
  directory: fileURLToPath(new URL(directory, import.meta.url)),
});

describeMigration('enterprise_app_portal_202611212000_add_agent_grants', {
  sources: [
    source(
      '@superice/app-plugin-enterprise-app-portal',
      '../../database/migrations',
    ),
  ],
  up: async ({ expectCollection }) => {
    await expectCollection('enterprisePortalApplications').toHaveField(
      'agentGrantsEnabled',
      { type: 'boolean', nullable: false },
    );
    await expectCollection('enterprisePortalApplications').toHaveField(
      'apiBaseUrl',
      { type: 'string', nullable: true, length: 512 },
    );
    await expectCollection('enterprisePortalApplications').toHaveField(
      'apiAuthMode',
      { type: 'string', nullable: true, length: 32 },
    );
    await expectCollection('enterprisePortalApplications').toHaveField(
      'apiTokenEnv',
      { type: 'string', nullable: true, length: 128 },
    );
    await expectCollection('enterprisePortalApplications').toHaveField(
      'apiUsernameEnv',
      { type: 'string', nullable: true, length: 128 },
    );
    await expectCollection('enterprisePortalApplications').toHaveField(
      'apiPasswordEnv',
      { type: 'string', nullable: true, length: 128 },
    );
    await expectCollection('enterprisePortalAgentGrantOperations').toHaveField(
      'lockKey',
      { type: 'string', nullable: true, length: 256 },
    );
    await expectCollection('enterprisePortalAgentGrantOperations').toHaveField(
      'createOptionsSnapshot',
      { type: 'text', nullable: false },
    );
    await expectCollection('enterprisePortalAgentGrantOperations').toHaveIndex(
      ['lockKey'],
      { unique: true },
    );
    await expectCollection('enterprisePortalAgentGrantOperations').toHaveIndex([
      'appCode',
      'casdoorUserId',
    ]);
    await expectCollection('enterprisePortalAgentGrantOperations').toHaveIndex([
      'status',
    ]);
  },
  down: async ({ expectCollection }) => {
    await expectCollection(
      'enterprisePortalAgentGrantOperations',
    ).not.toExist();
    await expectCollection('enterprisePortalApplications').not.toHaveField(
      'agentGrantsEnabled',
    );
    await expectCollection('enterprisePortalApplications').not.toHaveField(
      'apiBaseUrl',
    );
    await expectCollection('enterprisePortalApplications').not.toHaveField(
      'apiPasswordEnv',
    );
  },
});

describeMigration('enterprise_app_portal_202611222000_agent_grants_v1_1', {
  sources: [
    source(
      '@superice/app-plugin-enterprise-app-portal',
      '../../database/migrations',
    ),
  ],
  up: async ({ expectCollection }) => {
    await expectCollection('enterprisePortalAgentGrantOperations').toHaveField(
      'operationMode',
      { type: 'string', nullable: true, length: 32 },
    );
    await expectCollection('enterprisePortalAgentGrantOperations').toHaveField(
      'selectedExpertCount',
      { type: 'integer', nullable: false },
    );
    await expectCollection('enterprisePortalAgentGrantOperations').toHaveField(
      'completedExpertCount',
      { type: 'integer', nullable: false },
    );
    await expectCollection('enterprisePortalAgentGrantOperations').toHaveField(
      'failedExpertCount',
      { type: 'integer', nullable: false },
    );
    await expectCollection('enterprisePortalAgentGrantOperations').toHaveField(
      'skippedExpertCount',
      { type: 'integer', nullable: false },
    );
    await expectCollection('enterprisePortalAgentGrantExpertItems').toHaveField(
      'operationId',
      {
        type: 'string',
        nullable: false,
        length: 64,
      },
    );
    await expectCollection('enterprisePortalAgentGrantExpertItems').toHaveField(
      'expertTemplateId',
      {
        type: 'string',
        nullable: false,
        length: 128,
      },
    );
    await expectCollection('enterprisePortalAgentGrantExpertItems').toHaveIndex(
      ['operationId', 'expertTemplateId'],
      { unique: true },
    );
    await expectCollection('enterprisePortalAgentGrantExpertItems').toHaveIndex(
      ['operationId'],
    );
  },
  down: async ({ expectCollection }) => {
    await expectCollection(
      'enterprisePortalAgentGrantExpertItems',
    ).not.toExist();
    await expectCollection(
      'enterprisePortalAgentGrantOperations',
    ).not.toHaveField('operationMode');
    await expectCollection(
      'enterprisePortalAgentGrantOperations',
    ).not.toHaveField('selectedExpertCount');
  },
});

describeMigration(
  'enterprise_app_portal_202611222100_supports_install_as_user',
  {
    sources: [
      source(
        '@superice/app-plugin-enterprise-app-portal',
        '../../database/migrations',
      ),
    ],
    up: async ({ expectCollection }) => {
      await expectCollection('enterprisePortalApplications').toHaveField(
        'supportsInstallAsUser',
        { type: 'boolean', nullable: false },
      );
    },
    down: async ({ expectCollection }) => {
      await expectCollection('enterprisePortalApplications').not.toHaveField(
        'supportsInstallAsUser',
      );
    },
  },
);

describeMigration('enterprise_app_portal_202611200001_create_collections', {
  sources: [
    source(
      '@superice/app-plugin-enterprise-app-portal',
      '../../database/migrations',
    ),
  ],
  up: async ({ expectCollection }) => {
    await expectCollection('enterprisePortalApplications').toHaveField(
      'appCode',
      { type: 'string', nullable: false, length: 64 },
    );
    await expectCollection('enterprisePortalUserPreferences').toHaveField(
      'userId',
      { type: 'string', nullable: false, length: 64 },
    );
    await expectCollection('enterprisePortalAuditEvents').toHaveField(
      'createdAt',
    );
  },
  down: async ({ expectCollection }) => {
    await expectCollection('enterprisePortalApplications').not.toExist();
    await expectCollection('enterprisePortalUserPreferences').not.toExist();
    await expectCollection('enterprisePortalAuditEvents').not.toExist();
  },
});

describeMigration('enterprise_app_portal_202612030001_weknora_instances', {
  sources: [
    source(
      '@superice/app-plugin-enterprise-app-portal',
      '../../database/migrations',
    ),
  ],
  up: async ({ expectCollection }) => {
    await expectCollection('enterprisePortalWeKnoraInstances').toHaveField(
      'appCode',
      { type: 'string', nullable: false, length: 64 },
    );
    await expectCollection('enterprisePortalWeKnoraInstances').toHaveField(
      'deploymentKey',
      { type: 'string', nullable: false, length: 128 },
    );
    await expectCollection('enterprisePortalWeKnoraInstances').toHaveField(
      'apiBaseUrl',
      { type: 'string', nullable: false, length: 512 },
    );
    await expectCollection('enterprisePortalWeKnoraInstances').toHaveField(
      'managementEnabled',
      { type: 'boolean', nullable: false },
    );
    await expectCollection('enterprisePortalWeKnoraInstances').toHaveIndex(
      ['appCode'],
      { unique: true },
    );
    await expectCollection('enterprisePortalWeKnoraInstances').toHaveIndex(
      ['deploymentKey'],
      { unique: true },
    );
    await expectCollection('enterprisePortalWeKnoraInstances').toHaveIndex(
      ['apiBaseUrl'],
      { unique: true },
    );
    await expectCollection(
      'enterprisePortalWeKnoraCapabilityChecks',
    ).toHaveField('instanceId', {
      type: 'string',
      nullable: false,
      length: 64,
    });
    await expectCollection(
      'enterprisePortalWeKnoraCapabilityChecks',
    ).toHaveField('networkStatus', {
      type: 'string',
      nullable: false,
      length: 64,
    });
    await expectCollection(
      'enterprisePortalWeKnoraCapabilityChecks',
    ).toHaveIndex(['instanceId', 'checkedAt']);
  },
  down: async ({ expectCollection }) => {
    await expectCollection('enterprisePortalWeKnoraInstances').not.toExist();
    await expectCollection(
      'enterprisePortalWeKnoraCapabilityChecks',
    ).not.toExist();
    await expectCollection('enterprisePortalApplications').toHaveField(
      'appCode',
      { type: 'string', nullable: false, length: 64 },
    );
  },
});

describeMigration('enterprise_app_portal_202612040001_weknora_d1_fix', {
  sources: [
    source(
      '@superice/app-plugin-enterprise-app-portal',
      '../../database/migrations',
    ),
  ],
  up: async ({ expectCollection }) => {
    await expectCollection('enterprisePortalWeKnoraInstances').toHaveField(
      'probeTenantId',
      { type: 'string', nullable: true, length: 32 },
    );
    await expectCollection('enterprisePortalWeKnoraInstances').toHaveField(
      'confirmedIdentity',
      { type: 'text', nullable: true },
    );
    await expectCollection('enterprisePortalWeKnoraInstances').toHaveField(
      'identityNeedsConfirmation',
      { type: 'boolean', nullable: false },
    );
    await expectCollection(
      'enterprisePortalWeKnoraCapabilityChecks',
    ).toHaveField('schemaVersion', { type: 'integer', nullable: true });
    await expectCollection(
      'enterprisePortalWeKnoraCapabilityChecks',
    ).toHaveField('checkPayload', { type: 'text', nullable: true });
    await expectCollection(
      'enterprisePortalWeKnoraTargetOccupancy',
    ).toHaveField('normalizedTarget', {
      type: 'string',
      nullable: false,
      length: 512,
    });
    await expectCollection(
      'enterprisePortalWeKnoraTargetOccupancy',
    ).toHaveIndex(['normalizedTarget'], { unique: true });
  },
  down: async ({ expectCollection }) => {
    await expectCollection(
      'enterprisePortalWeKnoraTargetOccupancy',
    ).not.toExist();
    await expectCollection('enterprisePortalWeKnoraInstances').not.toHaveField(
      'probeTenantId',
    );
    await expectCollection('enterprisePortalWeKnoraInstances').not.toHaveField(
      'confirmedIdentity',
    );
    await expectCollection(
      'enterprisePortalWeKnoraCapabilityChecks',
    ).not.toHaveField('schemaVersion');
  },
});

describeMigration('enterprise_app_portal_202611231200_route_tickets', {
  sources: [
    source(
      '@superice/app-plugin-enterprise-app-portal',
      '../../database/migrations',
    ),
  ],
  up: async ({ expectCollection }) => {
    await expectCollection('enterprisePortalRouteTickets').toHaveField(
      'jtiHash',
      { type: 'string', nullable: false, length: 64 },
    );
    await expectCollection('enterprisePortalRouteTickets').toHaveField(
      'casdoorSubject',
      { type: 'string', nullable: false, length: 255 },
    );
    await expectCollection('enterprisePortalRouteTickets').toHaveIndex(
      ['jtiHash'],
      { unique: true },
    );
  },
  down: async ({ expectCollection }) => {
    await expectCollection('enterprisePortalRouteTickets').not.toExist();
  },
});

describeMigration('enterprise_app_portal_202612150001_member_initialization', {
  sources: [
    source(
      '@superice/app-plugin-enterprise-app-portal',
      '../../database/migrations',
    ),
  ],
  up: async ({ expectCollection }) => {
    await expectCollection('enterprisePortalMembers').toHaveField('subjectId', {
      type: 'string',
      nullable: true,
      length: 128,
    });
    await expectCollection('enterprisePortalMembers').toHaveField(
      'employeeNo',
      {
        type: 'string',
        nullable: true,
        length: 128,
      },
    );
    await expectCollection('enterprisePortalMemberGrants').toHaveField(
      'access',
    );
    await expectCollection('enterprisePortalMemberModelKeys').toHaveField(
      'group',
      {
        type: 'string',
        nullable: true,
        length: 128,
      },
    );
    await expectCollection('enterprisePortalWeKnoraUserBindings').toHaveField(
      'locator',
    );
    await expectCollection('enterprisePortalWeKnoraSpaceBindings').toHaveField(
      'targetTenantId',
    );
    await expectCollection(
      'enterprisePortalWeKnoraResourceBindings',
    ).toHaveField('slot');
    await expectCollection('enterprisePortalMemberInitRuns').toHaveField(
      'kind',
    );
    await expectCollection('enterprisePortalMemberInitSteps').toHaveField(
      'stepKey',
    );
  },
  down: async ({ expectCollection }) => {
    await expectCollection('enterprisePortalMembers').not.toExist();
    await expectCollection('enterprisePortalMemberInitRuns').not.toExist();
    await expectCollection('enterprisePortalMemberInitSteps').not.toExist();
  },
});

describeMigration(
  'enterprise_app_portal_202612230001_weknora_gateway_bindings',
  {
    sources: [
      source(
        '@superice/app-plugin-enterprise-app-portal',
        '../../database/migrations',
      ),
    ],
    up: async ({ expectCollection }) => {
      await expectCollection(
        'enterprisePortalWeKnoraGatewayBindings',
      ).toHaveField('sealedBusinessKey');
      await expectCollection(
        'enterprisePortalWeKnoraGatewayBindings',
      ).toHaveField('employeeNoAtBind', {
        type: 'string',
        nullable: false,
        length: 64,
      });
    },
    down: async ({ expectCollection }) => {
      await expectCollection(
        'enterprisePortalWeKnoraGatewayBindings',
      ).not.toExist();
    },
  },
);
