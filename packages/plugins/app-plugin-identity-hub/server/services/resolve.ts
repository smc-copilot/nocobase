import { DEPLOYMENT_KEY_HEADER, hashDeploymentKey } from '../deployment-key.js';
import { hubError } from '../errors.js';
import { str, toDateOrNull, toInt } from '../rows.js';
import type { HubRuntime } from '../runtime.js';
import { tables } from '../tables.js';
import type {
  DeploymentService,
  DeploymentView,
  MembershipService,
  MembershipView,
} from './apps.js';
import type { IdentityLinkService } from './identities.js';
import type { PersonService, PersonView } from './persons.js';

export { DEPLOYMENT_KEY_HEADER };

export interface ResolveIdentityInput {
  readonly deploymentId: string;
  readonly issuer: string;
  readonly subject: string;
}

/** Safe person projection for a business app. No session is created here. */
export interface ResolveIdentityView {
  readonly personId: string;
  readonly personRevision: number;
  readonly version: number;
  readonly membershipRevision: number;
  readonly deploymentId: string;
  readonly appId: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly username: string | null;
  readonly employeeNo: string | null;
  readonly mobile: string | null;
  readonly organizationId: string | null;
  readonly departmentId: string | null;
  readonly status: 'active';
}

/**
 * One person on the deployment that authenticated with its deployment key.
 * `membershipStatus` is `none` when no membership row exists, `expired` or
 * `not_yet_valid` when an active row is outside its window, and `revoked`
 * when the deployment itself is not active. Callers treat anything other
 * than `active` on both person and membership as not allowed to sign in.
 */
export interface MembershipStatusItem {
  readonly personId: string;
  readonly personStatus: string;
  readonly membershipStatus: string;
  readonly personVersion: number;
  readonly membershipRevision: number;
}

export class DeploymentResolveService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly identities: IdentityLinkService,
    private readonly persons: PersonService,
    private readonly deployments: DeploymentService,
    private readonly memberships: MembershipService,
  ) {}

  public async resolve(
    input: ResolveIdentityInput,
  ): Promise<ResolveIdentityView> {
    const identity = await this.identities.findActiveByIssuerSubject(
      input.issuer,
      input.subject,
    );
    const person = await this.persons.get(identity.personId);
    if (person.status !== 'active') {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_PERSON_NOT_ACTIVE',
        'Only an active person can be resolved for an application.',
      );
    }
    const deployment = await this.deployments.get(input.deploymentId);
    if (deployment.status !== 'active') {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_DEPLOYMENT_NOT_ACTIVE',
        'The deployment is not active.',
      );
    }
    const membership = await this.memberships.find(
      person.personId,
      deployment.deploymentId,
    );
    if (!membership) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_MEMBERSHIP_NOT_FOUND',
        'The person has no membership on this deployment.',
      );
    }
    assertMembershipWindow(membership, this.runtime.now());
    return toResolveView(person, deployment, membership);
  }

  /**
   * Batch status for poll-based reconciliation. Unlike `resolve`, this does
   * not reject a disabled person or an inactive membership: the business app
   * needs the status so it can revoke the local session.
   */
  public async membershipStatus(
    deploymentId: string,
    personIds: readonly string[],
  ): Promise<MembershipStatusItem[]> {
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const raw of personIds) {
      const personId = raw.trim();
      if (!personId || seen.has(personId)) continue;
      seen.add(personId);
      ids.push(personId);
    }
    if (ids.length === 0) return [];
    const deployment = await this.deployments.get(deploymentId);
    const connection = this.runtime.database.connection();
    const personRows = await connection.query
      .selectFrom(tables.persons)
      .select(['personId', 'status', 'version'])
      .where('personId', 'in', ids)
      .execute();
    const membershipRows = await connection.query
      .selectFrom(tables.memberships)
      .select(['personId', 'status', 'revision', 'validFrom', 'validTo'])
      .where('deploymentId', '=', deploymentId)
      .where('personId', 'in', ids)
      .execute();
    const persons = new Map(
      personRows.map((row) => [
        str(row.personId),
        { status: str(row.status) || 'unknown', version: toInt(row.version) },
      ]),
    );
    const memberships = new Map(
      membershipRows.map((row) => [str(row.personId), row]),
    );
    const now = this.runtime.now();
    return ids.map((personId) => {
      const person = persons.get(personId);
      const membership = memberships.get(personId);
      return {
        personId,
        personStatus: person?.status ?? 'unknown',
        membershipStatus:
          deployment.status === 'active'
            ? membershipWindowStatus(
                membership
                  ? {
                      status: membership.status,
                      validFrom: membership.validFrom,
                      validTo: membership.validTo,
                    }
                  : undefined,
                now,
              )
            : 'revoked',
        personVersion: person?.version ?? 0,
        membershipRevision: membership ? toInt(membership.revision) : 0,
      };
    });
  }
}

/**
 * Authenticates a business app by its deployment key.
 * The plaintext key is hashed and is not logged.
 */
export async function requireDeploymentKey(
  deployments: DeploymentService,
  headerValue: string | undefined,
): Promise<DeploymentView> {
  const key = headerValue?.trim() ?? '';
  if (!key) {
    throw hubError(
      'UNAUTHENTICATED',
      'IDENTITY_HUB_DEPLOYMENT_KEY_REQUIRED',
      'The x-identity-hub-deployment-key header is required.',
    );
  }
  const deployment = await deployments.findByApiKeyHash(hashDeploymentKey(key));
  if (!deployment) {
    throw hubError(
      'UNAUTHENTICATED',
      'IDENTITY_HUB_DEPLOYMENT_KEY_INVALID',
      'The deployment key is not valid.',
    );
  }
  return deployment;
}

function membershipWindowStatus(
  membership:
    | {
        readonly status: unknown;
        readonly validFrom: unknown;
        readonly validTo: unknown;
      }
    | undefined,
  now: Date,
): string {
  if (!membership) return 'none';
  const status = str(membership.status) || 'none';
  if (status !== 'active') return status;
  const nowMs = now.getTime();
  const validFrom = toDateOrNull(membership.validFrom);
  const validTo = toDateOrNull(membership.validTo);
  if (validFrom && validFrom.getTime() > nowMs) return 'not_yet_valid';
  if (validTo && validTo.getTime() < nowMs) return 'expired';
  return 'active';
}

function assertMembershipWindow(membership: MembershipView, now: Date): void {
  if (membership.status === 'revoked') {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_MEMBERSHIP_REVOKED',
      'The membership is revoked.',
    );
  }
  if (membership.status !== 'active') {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_MEMBERSHIP_NOT_ACTIVE',
      'The membership is not active.',
    );
  }
  const nowMs = now.getTime();
  if (membership.validFrom && Date.parse(membership.validFrom) > nowMs) {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_MEMBERSHIP_NOT_YET_VALID',
      'The membership is not valid yet.',
    );
  }
  if (membership.validTo && Date.parse(membership.validTo) < nowMs) {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_MEMBERSHIP_EXPIRED',
      'The membership validity window has ended.',
    );
  }
}

function toResolveView(
  person: PersonView,
  deployment: DeploymentView,
  membership: MembershipView,
): ResolveIdentityView {
  return {
    personId: person.personId,
    personRevision: person.version,
    version: person.version,
    membershipRevision: membership.revision,
    deploymentId: deployment.deploymentId,
    appId: deployment.appId,
    displayName: person.displayName,
    email: person.email,
    username: person.username,
    employeeNo: person.employeeNo,
    mobile: person.mobile,
    organizationId: person.organizationId,
    departmentId: person.departmentId,
    status: 'active',
  };
}
