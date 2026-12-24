import { portalError } from '../errors.js';
import type { AccessAuditLog } from './access-audit.js';
import type { AgentGrantsReadService } from './agent-grants-read.js';
import type { PortalApplicationRecord } from './application-catalog.js';
import type { OctopManagementClient } from './octop-management-client.js';
import type { WeKnoraGatewayMemberService } from './weknora-gateway/member-service.js';

export interface ConfigureWeKnoraMcpInput {
  readonly actorId: string;
  readonly appCode: string;
  readonly locator: string;
  readonly expectedOctopUserId?: string | null;
}

export interface ConfigureWeKnoraMcpResult {
  readonly appCode: string;
  readonly appName: string;
  readonly locator: string;
  readonly octopUserId: string;
  readonly username: string;
  readonly url: string;
  readonly displayName: string;
  readonly enabled: true;
}

export class OctopWeKnoraMcpService {
  public constructor(
    private readonly read: AgentGrantsReadService,
    private readonly gateway: WeKnoraGatewayMemberService,
    private readonly openClient: (
      app: PortalApplicationRecord,
    ) => Promise<OctopManagementClient>,
    private readonly audit: AccessAuditLog,
  ) {}

  public async configure(
    input: ConfigureWeKnoraMcpInput,
  ): Promise<ConfigureWeKnoraMcpResult> {
    try {
      const result = await this.configureOnce(input);
      await this.audit.record({
        actorUserId: input.actorId,
        appCode: input.appCode,
        action: 'octop.configureWeKnoraMcp',
        result: 'success',
        metadata: {
          locator: input.locator,
          octopUserId: result.octopUserId,
        },
      });
      return result;
    } catch (error) {
      const reason =
        error && typeof error === 'object' && 'reason' in error
          ? String(error.reason)
          : 'REMOTE_UNKNOWN';
      await this.audit.record({
        actorUserId: input.actorId,
        appCode: input.appCode,
        action: 'octop.configureWeKnoraMcp',
        result: reason.endsWith('OUTCOME_UNKNOWN') ? 'unavailable' : 'denied',
        reason,
        metadata: { locator: input.locator },
      });
      throw error;
    }
  }

  private async configureOnce(
    input: ConfigureWeKnoraMcpInput,
  ): Promise<ConfigureWeKnoraMcpResult> {
    const app = await this.read.requireGrantApplication(input.appCode);
    await this.read.requireEmployee(input.locator);
    const state = await this.read.getEmployeeOctopState(
      input.appCode,
      input.locator,
    );
    if (!state.accountExists || !state.octopUserId) {
      throw portalError(
        'FAILED_PRECONDITION',
        'OCTOP_ACCOUNT_NOT_SYNCED',
        'The employee Octop account is missing or not unique on this instance.',
      );
    }
    if (state.disabled) {
      throw portalError(
        'FAILED_PRECONDITION',
        'OCTOP_ACCOUNT_DISABLED',
        'The employee Octop account is disabled on this instance.',
      );
    }
    if (
      input.expectedOctopUserId &&
      input.expectedOctopUserId !== state.octopUserId
    ) {
      throw portalError(
        'ABORTED',
        'OCTOP_ACCOUNT_CHANGED',
        'The employee Octop account changed. Refresh and retry.',
      );
    }
    const username = state.username.trim();
    if (!username) {
      throw portalError(
        'FAILED_PRECONDITION',
        'OCTOP_ACCOUNT_NOT_SYNCED',
        'The employee Octop username is missing.',
      );
    }
    const connection = await this.gateway.resolveOwnMcpConnection(
      input.locator,
    );
    const client = await this.openClient(app);
    const saved = await client.upsertWeKnoraMcp({
      asUsername: username,
      url: connection.url,
      token: connection.businessKey,
    });
    await this.gateway.assertOwnMcpBindingUnchanged({
      locator: input.locator,
      memberId: connection.memberId,
      scope: connection.scope,
      bindingRev: connection.bindingRev,
      bindingFence: connection.bindingFence,
      sealedBusinessKey: connection.sealedBusinessKey,
    });
    return {
      appCode: app.appCode,
      appName: app.name,
      locator: input.locator,
      octopUserId: state.octopUserId,
      username,
      url: saved.url,
      displayName: saved.displayName,
      enabled: true,
    };
  }
}
