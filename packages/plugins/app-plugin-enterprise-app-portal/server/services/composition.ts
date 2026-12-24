import type { DatabaseManager } from '@nocobase/db';

import {
  CASDOOR_ISSUER_ENV,
  type EnterpriseAppPortalConfig,
} from '../config.js';
import type { DnsLookup } from './url-guard.js';
import { AccessAuditLog } from './access-audit.js';
import { AgentGrantOperationStore } from './agent-grant-operations.js';
import { AgentGrantsReadService } from './agent-grants-read.js';
import { AgentGrantsService, octopGuardOptionsFrom } from './agent-grants.js';
import { ApplicationCatalogService } from './application-catalog.js';
import { ApplicationLaunchService } from './application-launch.js';
import { CasdoorApplicationAccessAdapter } from './casdoor-application-access.js';
import { HubMembershipAdmission } from './hub-membership-admission.js';
import { CasdoorApplicationGrants } from './casdoor-application-grants.js';
import { createCasdoorClientSource } from './casdoor-management-client.js';
import { CasdoorSubjectResolver } from './casdoor-subject-resolver.js';
import { HealthProbeService } from './health-probe.js';
import {
  DEFAULT_OCTOP_API_TIMEOUT_MS,
  OctopManagementClient,
} from './octop-management-client.js';
import { resolveOctopInstance } from './octop-instance-config.js';
import { RouteTicketService } from './route-ticket.js';
import { RouteTicketStore } from './route-ticket-store.js';
import { UserPreferenceService } from './user-preferences.js';
import { MemberInitializationService } from './member-initialization/service.js';
import { MemberKeyIssueService } from './new-api/member-key-issue.js';
import { WeKnoraGatewayMemberService } from './weknora-gateway/member-service.js';
import { OctopWeKnoraMcpService } from './octop-weknora-mcp.js';
import type { SealSecret, UnsealSecret } from './new-api/token-client.js';
import { WeKnoraInstanceService } from './weknora/instance-service.js';
import { WeKnoraInstanceStore } from './weknora/instance-store.js';

export interface EnterprisePortalServices {
  readonly catalog: ApplicationCatalogService;
  readonly access: CasdoorApplicationAccessAdapter;
  readonly hubAdmission: HubMembershipAdmission;
  readonly launch: ApplicationLaunchService;
  readonly preferences: UserPreferenceService;
  readonly health: HealthProbeService;
  readonly audit: AccessAuditLog;
  readonly grants: CasdoorApplicationGrants;
  readonly agentGrants: AgentGrantsService;
  readonly agentGrantOps: AgentGrantOperationStore;
  readonly agentGrantsRead: AgentGrantsReadService;
  readonly subjects: CasdoorSubjectResolver;
  readonly routeTickets: RouteTicketService;
  readonly weknora: WeKnoraInstanceService;
  readonly memberInit: MemberInitializationService;
  readonly newApiKeys: MemberKeyIssueService;
  readonly weknoraGateway: WeKnoraGatewayMemberService;
  readonly octopWeKnoraMcp: OctopWeKnoraMcpService;
}

export function createEnterprisePortalServices(
  database: () => DatabaseManager,
  config: () => EnterpriseAppPortalConfig,
  options: {
    readonly lookup?: DnsLookup;
    readonly fetchImpl?: typeof fetch;
    readonly now?: () => Date;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly seal?: SealSecret;
    readonly unseal?: UnsealSecret;
    readonly sealBusinessKey?: SealSecret;
    readonly unsealBusinessKey?: UnsealSecret;
  } = {},
): EnterprisePortalServices {
  const audit = new AccessAuditLog(database);
  const launchUrlOptions = () => ({
    allowHttp: config().launchAllowHttp === true,
    allowPrivateDns: config().launchAllowPrivateDns === true,
  });
  const octopGuard = () => octopGuardOptionsFrom(config());
  const octopAllowlist = () => config().octopApiHostAllowlist ?? [];
  const catalog = new ApplicationCatalogService(
    database,
    () => config().launchHostAllowlist ?? [],
    audit,
    options.lookup,
    launchUrlOptions,
    octopAllowlist,
    octopGuard,
  );
  const env = () => options.env ?? process.env;
  const casdoor = createCasdoorClientSource(
    () => config().access ?? {},
    env,
    options.fetchImpl ?? fetch,
  );
  const access = new CasdoorApplicationAccessAdapter(
    () => config().access ?? {},
    options.now,
    {
      client: () => casdoor.client(),
      targets: async () =>
        (await catalog.list()).map((record) => ({
          appCode: record.appCode,
          casdoorAppKey: record.casdoorAppKey,
        })),
    },
  );
  const grants = new CasdoorApplicationGrants(
    () => casdoor.client(),
    () => {
      access.clearCache();
    },
  );
  const health = new HealthProbeService(
    () => config().health ?? {},
    options.fetchImpl,
    options.now,
  );
  const preferences = new UserPreferenceService(database);
  const hubAdmission = new HubMembershipAdmission(
    () => config().identityHub ?? {},
    env,
    options.fetchImpl ?? fetch,
    async (userId) => {
      try {
        const row = await database()
          .connection()
          .query.selectFrom('appUserBindings')
          .select('personId')
          .where('localUserId', '=', userId)
          .executeTakeFirst();
        return row ? String(row.personId) : null;
      } catch {
        return null;
      }
    },
  );
  const launch = new ApplicationLaunchService(
    catalog,
    access,
    hubAdmission,
    health,
    preferences,
    audit,
    () => config().launchHostAllowlist ?? [],
    options.lookup,
    launchUrlOptions,
  );
  const subjects = new CasdoorSubjectResolver(
    database,
    () => {
      const routing = config().routing ?? {};
      const fromConfig = routing.identityIssuer?.trim();
      if (fromConfig) return fromConfig;
      const envName = routing.identityIssuerEnv ?? CASDOOR_ISSUER_ENV;
      return env()[envName]?.trim() || undefined;
    },
    () => casdoor.client(),
  );
  const routeTicketStore = new RouteTicketStore(database);
  const routeTickets = new RouteTicketService(
    config,
    env,
    subjects,
    launch,
    routeTicketStore,
    audit,
    options.now,
  );
  const fetchImpl = options.fetchImpl ?? fetch;
  const openOctop = async (app: Parameters<typeof resolveOctopInstance>[0]) => {
    const resolved = await resolveOctopInstance(app, env(), octopAllowlist(), {
      ...octopGuard(),
      lookup: options.lookup,
    });
    return new OctopManagementClient(
      resolved.baseUrl,
      resolved.auth,
      fetchImpl,
      DEFAULT_OCTOP_API_TIMEOUT_MS,
    );
  };
  const agentGrantOps = new AgentGrantOperationStore(database);
  const agentGrantsRead = new AgentGrantsReadService(
    catalog,
    grants,
    openOctop,
  );
  const agentGrants = new AgentGrantsService(
    catalog,
    grants,
    agentGrantsRead,
    agentGrantOps,
    audit,
    openOctop,
    octopGuard,
    octopAllowlist,
  );
  const weknora = new WeKnoraInstanceService(
    catalog,
    new WeKnoraInstanceStore(database),
    audit,
    config,
    env,
    options.lookup,
    fetchImpl,
  );
  const memberInit = new MemberInitializationService(
    database,
    config,
    env,
    agentGrants,
    agentGrantsRead,
    grants,
    weknora,
    fetchImpl,
    options.lookup,
    options.seal,
    options.unseal,
  );
  const newApiKeys = new MemberKeyIssueService(
    database,
    config,
    env,
    (locator) => grants.findUser(locator),
    fetchImpl,
    options.seal,
    options.unseal,
    audit,
  );
  const weknoraGateway = new WeKnoraGatewayMemberService(
    database,
    config,
    env,
    (locator) => grants.findUser(locator),
    fetchImpl,
    options.sealBusinessKey ?? options.seal,
    options.unsealBusinessKey,
    audit,
    options.unseal,
  );
  const octopWeKnoraMcp = new OctopWeKnoraMcpService(
    agentGrantsRead,
    weknoraGateway,
    openOctop,
    audit,
  );
  return {
    catalog,
    access,
    hubAdmission,
    launch,
    preferences,
    health,
    audit,
    grants,
    agentGrants,
    agentGrantOps,
    agentGrantsRead,
    subjects,
    routeTickets,
    weknora,
    memberInit,
    newApiKeys,
    weknoraGateway,
    octopWeKnoraMcp,
  };
}
