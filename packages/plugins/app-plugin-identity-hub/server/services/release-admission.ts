import type { DatabaseConnection } from '@nocobase/db';

import { hubError } from '../errors.js';
import type { ActorContext, Page, PageQuery } from '../model.js';
import {
  attestationPublicKeyFromEnv,
  verifyBuildAttestationSignature,
} from './build-attestation.js';
import { pageWindow } from '../model.js';
import {
  readJson,
  str,
  strOrNull,
  toBool,
  toDate,
  writeJson,
} from '../rows.js';
import type { HubRuntime } from '../runtime.js';
import { tables } from '../tables.js';
import { redactSecrets } from './audit.js';
import type { IdentityAuditLog } from './audit.js';

export const RELEASE_ADMISSION_CHECK_NAMES = [
  'registryExists',
  'registryActive',
  'environmentActive',
  'releaseEligible',
  'sourceMatch',
  'manifestDigest',
  'trustedSource',
  'packageIdentity',
  'versionRelation',
  'hostHealthy',
  'publisherPermission',
  'approvalPresent',
  'migrationDeclared',
] as const;

export type ReleaseAdmissionCheckName =
  (typeof RELEASE_ADMISSION_CHECK_NAMES)[number];

export type ReleaseVersionRelation =
  'initial' | 'upgrade' | 'same' | 'downgrade';

/** An approved decision is valid for five minutes, then it must be evaluated again. */
export const ADMISSION_DECISION_TTL_MS: number = 5 * 60 * 1000;

/**
 * Facts Control assembles on the server and sends to the Hub.
 *
 * Evidence refs (`publisher.decisionRef`, `approval.requestRef`,
 * `host.evidence`, and a signed `buildAttestation` object) are the facts the
 * Hub trusts. Caller booleans (`permitted`, `approved`, `healthy`,
 * `capacityOk`, `buildAttestation.verified`) remain only so an older caller
 * still receives a defined result. Control must send the refs. A missing ref
 * and a missing boolean both fail that check. A partial attestation object
 * fails even when `verified` is true.
 */
export interface ReleaseAdmissionInput {
  readonly deploymentId: string;
  readonly operationId?: string;
  /**
   * Attempt this decision is bound to. The same value as `operationId`.
   * When both are set they must match. When only `attemptId` is set it is
   * stored as the operation id.
   */
  readonly attemptId?: string;
  /**
   * Executor lease generation this decision is bound to. Omitted until the
   * operation has a generation. A later evaluation with a different
   * generation does not reuse the earlier decision.
   */
  readonly leaseGeneration?: number | null;
  readonly bindingId?: string;
  /** Alias of `targetReleaseId` for the decision binding. */
  readonly releaseId?: string;
  readonly targetReleaseId?: string;
  readonly versionRelation?: ReleaseVersionRelation;
  /** Hash of the Hub policy the decision is bound to. A different hash is a new decision. */
  readonly policyHash?: string;
  readonly policy?: {
    readonly repository?: string;
    readonly branch?: string;
    readonly commit?: string;
  };
  readonly artifact?: {
    readonly repository?: string;
    readonly branch?: string;
    readonly commit?: string;
    readonly packageName?: string;
    readonly appId?: string;
    readonly artifactDigest?: string;
    readonly trustedSource?: string;
    readonly manifest?: {
      readonly packageName?: string;
      readonly version?: string;
      readonly digest?: string;
    };
    readonly buildAttestation?: {
      /** Transitional. Ignored when the attestation object is structured. */
      readonly verified?: boolean;
      readonly source?: string;
      readonly repository?: string;
      readonly branch?: string;
      readonly commitSha?: string;
      readonly packageName?: string;
      readonly appId?: string;
      readonly buildVersion?: string;
      readonly artifactSha256?: string;
      readonly builder?: string;
      readonly workflowId?: string;
      readonly buildTimestamp?: string;
      readonly signature?: string;
      readonly keyId?: string;
    };
  };
  readonly host?: {
    readonly hostId?: string;
    /** Transitional. `evidence` wins when it is present. */
    readonly healthy?: boolean;
    /** Transitional. `evidence` wins when it is present. */
    readonly capacityOk?: boolean;
    readonly evidence?: {
      readonly status?: string;
      readonly observedAt?: string;
      readonly capacity?: string;
    };
  };
  readonly publisher?: {
    readonly actorId?: string;
    /** Transitional. `decisionRef` wins when it is present. */
    readonly permitted?: boolean;
    readonly decisionRef?: {
      readonly assignmentId?: string;
      readonly bindingId?: string;
    };
  };
  readonly approval?: {
    readonly approvalId?: string;
    /** Transitional. `requestRef` wins when it is present. */
    readonly approved?: boolean;
    /**
     * Server-assembled. `false` means this environment does not require
     * approval. Omitted means the approval fact is required.
     */
    readonly required?: boolean;
    readonly requestRef?: {
      readonly requestId?: string;
      readonly decision?: 'approved' | 'rejected' | 'cancelled';
      readonly approverId?: string;
      readonly decidedAt?: string;
    };
  };
  readonly migration?: {
    readonly risk?: string;
    readonly backup?: string;
    readonly rollback?: string;
  };
}

export interface AdmissionCheckView {
  readonly name: ReleaseAdmissionCheckName;
  readonly pass: boolean;
  readonly detail: string;
}

export interface AdmissionBindingKeys {
  readonly operationId: string | null;
  readonly bindingId: string | null;
  readonly releaseId: string | null;
  readonly artifactDigest: string | null;
  readonly policyHash: string | null;
  readonly leaseGeneration: number | null;
}

export interface AdmissionDecisionView {
  readonly decisionId: string;
  readonly deploymentId: string;
  readonly operationId: string | null;
  readonly bindingId: string | null;
  readonly releaseId: string | null;
  readonly artifactDigest: string | null;
  readonly policyHash: string | null;
  readonly leaseGeneration: number | null;
  readonly expiresAt: string | null;
  readonly input: Record<string, unknown>;
  readonly checks: readonly AdmissionCheckView[];
  readonly outcome: 'approved' | 'rejected';
  readonly reason: string | null;
  readonly actorId: string | null;
  readonly createdAt: string;
}

interface RegistryApp {
  readonly appId: string;
  readonly packageName: string | null;
  readonly repository: string | null;
  readonly sourceCommit: string | null;
  readonly releaseEligible: boolean;
  readonly status: string;
}

interface RegistryDeployment {
  readonly deploymentId: string;
  readonly appId: string;
  readonly status: string;
  readonly releaseEligible: boolean;
  readonly currentReleaseId: string | null;
  readonly allowedHosts: readonly string[];
  readonly allowedArtifactSources: readonly string[];
}

interface RegistrySnapshot {
  readonly app: RegistryApp | null;
  readonly deployment: RegistryDeployment | null;
}

const REASON_LIMIT = 512;

/**
 * Fail-closed release admission. Missing evidence fails that check.
 * A decision is stored for every evaluation. Nothing here approves a release
 * when a required fact cannot be confirmed.
 */
export class ReleaseAdmissionService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly audit: IdentityAuditLog,
  ) {}

  public async evaluateReleaseAdmission(
    input: ReleaseAdmissionInput,
    actor?: ActorContext,
  ): Promise<AdmissionDecisionView> {
    const deploymentId = input.deploymentId.trim();
    if (!deploymentId) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_DEPLOYMENT_ID_REQUIRED',
        'A deployment needs an id.',
      );
    }
    const namedOperation = filled(input.operationId);
    const namedAttempt = filled(input.attemptId);
    if (namedOperation && namedAttempt && namedOperation !== namedAttempt) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_ADMISSION_ATTEMPT_MISMATCH',
        'attemptId and operationId must name the same attempt.',
      );
    }
    const keys = bindingKeys(input);
    return this.runtime.transaction(async (connection) => {
      if (keys.operationId) {
        const prior = await this.latestForOperation(
          keys.operationId,
          connection,
        );
        if (prior && !decisionExpired(prior, this.runtime.now())) {
          if (!sameBinding(prior, keys) && str(prior.outcome) === 'approved') {
            throw hubError(
              'FAILED_PRECONDITION',
              'IDENTITY_HUB_ADMISSION_DECISION_REUSE',
              'An approved admission decision cannot be reused for a different operation, release, digest, or policy.',
            );
          }
          if (
            sameBinding(prior, keys) &&
            sameLease(prior, keys) &&
            bindingComplete(keys)
          ) {
            const snapshot = await this.loadRegistry(deploymentId, connection);
            const checks = evaluateReleaseChecks(snapshot, input);
            const failed = checks.filter((item) => !item.pass);
            const outcome =
              failed.length === 0 && bindingComplete(keys)
                ? 'approved'
                : 'rejected';
            if (
              outcome ===
              (str(prior.outcome) === 'approved' ? 'approved' : 'rejected')
            ) {
              return toDecision(prior);
            }
          }
        }
      }
      const snapshot = await this.loadRegistry(deploymentId, connection);
      const checks = evaluateReleaseChecks(snapshot, input);
      const failed = checks.filter((item) => !item.pass);
      const checksPass = failed.length === 0;
      const outcome =
        checksPass && bindingComplete(keys) ? 'approved' : 'rejected';
      const reason =
        outcome === 'approved'
          ? null
          : !checksPass
            ? summarize(failed)
            : 'DECISION_BINDING_INCOMPLETE: operationId, bindingId, releaseId, artifactDigest, and policyHash are required.';
      const decisionId = this.runtime.id();
      const now = this.runtime.now();
      const storedInput = redactSecrets(input) as Record<string, unknown>;
      await connection.query
        .insertInto(tables.admissionDecisions)
        .values({
          decisionId,
          deploymentId,
          operationId: keys.operationId,
          bindingId: keys.bindingId,
          releaseId: keys.releaseId,
          artifactDigest: keys.artifactDigest,
          policyHash: keys.policyHash,
          leaseGeneration: keys.leaseGeneration,
          expiresAt: new Date(now.getTime() + ADMISSION_DECISION_TTL_MS),
          input: writeJson(storedInput),
          checks: writeJson(checks),
          outcome,
          reason,
          actorId: actor?.actorId ?? null,
          createdAt: now,
        })
        .execute();
      await this.audit.append(
        {
          action:
            outcome === 'approved'
              ? 'app.admission.approved'
              : 'app.admission.rejected',
          result: outcome === 'approved' ? 'success' : 'failure',
          actorId: actor?.actorId,
          appId: snapshot.app?.appId ?? snapshot.deployment?.appId ?? null,
          requestId: actor?.requestId,
          reason,
          entityType: 'admissionDecision',
          entityId: decisionId,
          details: {
            decisionId,
            deploymentId,
            outcome,
            failedChecks: failed.map((item) => item.name),
          },
        },
        connection,
      );
      return this.require(decisionId, connection);
    });
  }

  public async getDecision(decisionId: string): Promise<AdmissionDecisionView> {
    return this.require(decisionId.trim());
  }

  public async listDecisions(
    query: PageQuery & { readonly deploymentId?: string } = {},
  ): Promise<Page<AdmissionDecisionView>> {
    const window = pageWindow(query);
    const deploymentId = query.deploymentId?.trim();
    const connection = this.runtime.database.connection();
    let listed = connection.query
      .selectFrom(tables.admissionDecisions)
      .selectAll();
    let counted = connection.query
      .selectFrom(tables.admissionDecisions)
      .select(({ fn }) => [fn.countAll().as('total')]);
    if (deploymentId) {
      listed = listed.where('deploymentId', '=', deploymentId);
      counted = counted.where('deploymentId', '=', deploymentId);
    }
    const [rows, countRow] = await Promise.all([
      listed
        .orderBy('createdAt', 'desc')
        .limit(window.pageSize)
        .offset(window.offset)
        .execute(),
      counted.executeTakeFirst(),
    ]);
    return {
      items: rows.map((row) => toDecision(row)),
      total: Number((countRow as { total?: unknown } | undefined)?.total ?? 0),
      page: window.page,
      pageSize: window.pageSize,
    };
  }

  private async latestForOperation(
    operationId: string,
    connection: DatabaseConnection,
  ): Promise<Record<string, unknown> | undefined> {
    const row = await connection.query
      .selectFrom(tables.admissionDecisions)
      .selectAll()
      .where('operationId', '=', operationId)
      .orderBy('createdAt', 'desc')
      .executeTakeFirst();
    return row;
  }

  private async loadRegistry(
    deploymentId: string,
    connection: DatabaseConnection,
  ): Promise<RegistrySnapshot> {
    const deploymentRow = await connection.query
      .selectFrom(tables.deployments)
      .select([
        'deploymentId',
        'appId',
        'status',
        'releaseEligible',
        'currentReleaseId',
        'allowedHosts',
        'allowedArtifactSources',
      ])
      .where('deploymentId', '=', deploymentId)
      .executeTakeFirst();
    if (!deploymentRow) return { app: null, deployment: null };
    const deployment = toRegistryDeployment(deploymentRow);
    const appRow = await connection.query
      .selectFrom(tables.apps)
      .select([
        'appId',
        'packageName',
        'repository',
        'sourceCommit',
        'releaseEligible',
        'status',
      ])
      .where('appId', '=', deployment.appId)
      .executeTakeFirst();
    return {
      deployment,
      app: appRow ? toRegistryApp(appRow) : null,
    };
  }

  private async require(
    decisionId: string,
    connection = this.runtime.database.connection(),
  ): Promise<AdmissionDecisionView> {
    const row = await connection.query
      .selectFrom(tables.admissionDecisions)
      .selectAll()
      .where('decisionId', '=', decisionId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_ADMISSION_DECISION_NOT_FOUND',
        'The admission decision was not found.',
      );
    }
    return toDecision(row);
  }
}

export function evaluateReleaseChecks(
  snapshot: RegistrySnapshot,
  input: ReleaseAdmissionInput,
): readonly AdmissionCheckView[] {
  return [
    registryExists(snapshot),
    registryActive(snapshot),
    environmentActive(snapshot),
    releaseEligible(snapshot),
    sourceMatch(snapshot, input),
    manifestDigest(input),
    trustedSource(snapshot, input),
    packageIdentity(snapshot, input),
    versionRelation(snapshot, input),
    hostHealthy(snapshot, input),
    publisherPermission(input),
    approvalPresent(input),
    migrationDeclared(input),
  ];
}

function registryExists(snapshot: RegistrySnapshot): AdmissionCheckView {
  if (!snapshot.deployment) {
    return check('registryExists', false, 'Deployment is not registered.');
  }
  if (!snapshot.app) {
    return check('registryExists', false, 'Application is not registered.');
  }
  return check(
    'registryExists',
    true,
    'Deployment and application are registered.',
  );
}

function registryActive(snapshot: RegistrySnapshot): AdmissionCheckView {
  if (!snapshot.deployment || !snapshot.app) {
    return check(
      'registryActive',
      false,
      'Registry status cannot be confirmed.',
    );
  }
  const appStatus = normalizeStatus(snapshot.app.status);
  const deploymentStatus = normalizeStatus(snapshot.deployment.status);
  if (appStatus === 'active' && deploymentStatus === 'active') {
    return check(
      'registryActive',
      true,
      'Application and deployment are active.',
    );
  }
  return check(
    'registryActive',
    false,
    `Application status is ${appStatus}; deployment status is ${deploymentStatus}.`,
  );
}

function environmentActive(snapshot: RegistrySnapshot): AdmissionCheckView {
  if (!snapshot.deployment) {
    return check(
      'environmentActive',
      false,
      'Deployment environment cannot be confirmed.',
    );
  }
  const status = normalizeStatus(snapshot.deployment.status);
  if (status === 'suspended') {
    return check(
      'environmentActive',
      false,
      'Deployment environment is suspended.',
    );
  }
  return check(
    'environmentActive',
    true,
    'Deployment environment is not suspended.',
  );
}

function releaseEligible(snapshot: RegistrySnapshot): AdmissionCheckView {
  if (!snapshot.app || !snapshot.deployment) {
    return check(
      'releaseEligible',
      false,
      'releaseEligible cannot be confirmed.',
    );
  }
  if (snapshot.app.releaseEligible && snapshot.deployment.releaseEligible) {
    return check(
      'releaseEligible',
      true,
      'Application and deployment are release eligible.',
    );
  }
  return check(
    'releaseEligible',
    false,
    'Application or deployment releaseEligible is not true.',
  );
}

function sourceMatch(
  snapshot: RegistrySnapshot,
  input: ReleaseAdmissionInput,
): AdmissionCheckView {
  const repository = filled(input.policy?.repository);
  const branch = filled(input.policy?.branch);
  const commit = filled(input.policy?.commit);
  if (!repository || !branch || !commit) {
    return check(
      'sourceMatch',
      false,
      'Approved source repository, branch, or commit is missing.',
    );
  }
  if (
    filled(input.artifact?.repository) !== repository ||
    filled(input.artifact?.branch) !== branch ||
    filled(input.artifact?.commit) !== commit
  ) {
    return check(
      'sourceMatch',
      false,
      'Artifact source does not match the approved policy.',
    );
  }
  if (!snapshot.app?.repository || snapshot.app.repository !== repository) {
    return check(
      'sourceMatch',
      false,
      'Registered repository is missing or does not match the approved policy.',
    );
  }
  return check(
    'sourceMatch',
    true,
    'Source repository, branch, and commit match the approved policy.',
  );
}

function manifestDigest(input: ReleaseAdmissionInput): AdmissionCheckView {
  const manifest = input.artifact?.manifest;
  const digest = filled(input.artifact?.artifactDigest);
  const manifestDigestValue = filled(manifest?.digest);
  const packageName = filled(manifest?.packageName);
  const version = filled(manifest?.version);
  if (
    !manifest ||
    !digest ||
    !manifestDigestValue ||
    !packageName ||
    !version
  ) {
    return check(
      'manifestDigest',
      false,
      'Manifest or artifact digest is incomplete.',
    );
  }
  if (digest !== manifestDigestValue) {
    return check(
      'manifestDigest',
      false,
      'Artifact digest does not match the manifest digest.',
    );
  }
  return check(
    'manifestDigest',
    true,
    'Manifest and artifact digest are complete and match.',
  );
}

function trustedSource(
  snapshot: RegistrySnapshot,
  input: ReleaseAdmissionInput,
): AdmissionCheckView {
  const allowed = snapshot.deployment?.allowedArtifactSources ?? [];
  const attestation = input.artifact?.buildAttestation;
  const attested = filled(attestation?.source);
  const trusted = filled(input.artifact?.trustedSource);
  if (!snapshot.deployment || allowed.length === 0) {
    return check(
      'trustedSource',
      false,
      'Allowed artifact sources are not configured.',
    );
  }
  const structured = attestationShape(attestation);
  if (structured !== 'present' || !attestation) {
    return check(
      'trustedSource',
      false,
      'Build attestation is missing or incomplete. A verified flag is not evidence.',
    );
  }
  const digest = filled(input.artifact?.artifactDigest);
  const attestedDigest = filled(attestation.artifactSha256);
  if (!digest || attestedDigest !== digest) {
    return check(
      'trustedSource',
      false,
      'Attested artifact digest does not match the artifact digest.',
    );
  }
  const repository = filled(attestation.repository);
  if (!repository || !allowed.includes(repository)) {
    return check(
      'trustedSource',
      false,
      'Attested repository is not an allowed artifact source.',
    );
  }
  const publicKey = attestationPublicKeyFromEnv();
  if (!publicKey) {
    return check(
      'trustedSource',
      false,
      'Trusted attestation public key is not configured.',
    );
  }
  if (!verifyBuildAttestationSignature(attestation, publicKey)) {
    return check(
      'trustedSource',
      false,
      'Build attestation signature is not valid.',
    );
  }
  if (attested && trusted && attested !== trusted && attested !== repository) {
    return check(
      'trustedSource',
      false,
      'Attested source does not match the trusted source.',
    );
  }
  return check(
    'trustedSource',
    true,
    'Build attestation signature is valid and the repository is allowed.',
  );
}

function packageIdentity(
  snapshot: RegistrySnapshot,
  input: ReleaseAdmissionInput,
): AdmissionCheckView {
  const app = snapshot.app;
  const artifactPackage =
    filled(input.artifact?.packageName) ??
    filled(input.artifact?.manifest?.packageName);
  const artifactApp = filled(input.artifact?.appId);
  const manifestPackage = filled(input.artifact?.manifest?.packageName);
  if (!app || !artifactPackage || !artifactApp || !app.packageName) {
    return check(
      'packageIdentity',
      false,
      'Artifact package name or app id cannot be confirmed against the registry.',
    );
  }
  if (artifactPackage !== app.packageName || artifactApp !== app.appId) {
    return check(
      'packageIdentity',
      false,
      'Artifact package name or app id does not match the registry.',
    );
  }
  if (snapshot.deployment && artifactApp !== snapshot.deployment.appId) {
    return check(
      'packageIdentity',
      false,
      'Artifact app id does not match the deployment.',
    );
  }
  if (manifestPackage && manifestPackage !== app.packageName) {
    return check(
      'packageIdentity',
      false,
      'Manifest package name does not match the registry.',
    );
  }
  return check(
    'packageIdentity',
    true,
    'Artifact package name and app id match the registry.',
  );
}

function versionRelation(
  snapshot: RegistrySnapshot,
  input: ReleaseAdmissionInput,
): AdmissionCheckView {
  if (!snapshot.deployment) {
    return check(
      'versionRelation',
      false,
      'Current release cannot be confirmed.',
    );
  }
  const current = filled(snapshot.deployment.currentReleaseId);
  const target = filled(input.targetReleaseId);
  const relation = input.versionRelation;
  if (relation === 'downgrade') {
    return check(
      'versionRelation',
      false,
      'A downgrade is not a legal release.',
    );
  }
  if (relation === 'initial') {
    return current || !target
      ? check(
          'versionRelation',
          false,
          'An initial release requires no current release and a target release.',
        )
      : check('versionRelation', true, 'Initial release is legal.');
  }
  if (relation === 'same') {
    return current && target && current === target
      ? check('versionRelation', true, 'Same-version release is legal.')
      : check(
          'versionRelation',
          false,
          'A same-version release requires the current release to equal the target.',
        );
  }
  if (relation === 'upgrade') {
    return current && target && current !== target
      ? check('versionRelation', true, 'Upgrade is legal.')
      : check(
          'versionRelation',
          false,
          'An upgrade requires a current release and a different target release.',
        );
  }
  if (relation) {
    return check('versionRelation', false, 'Version relation is not legal.');
  }
  if (!target) {
    return check('versionRelation', false, 'Target release is missing.');
  }
  if (!current || current === target) {
    return check(
      'versionRelation',
      true,
      current
        ? 'Current release matches the target.'
        : 'No current release; target is an initial release.',
    );
  }
  return check(
    'versionRelation',
    false,
    'Current and target releases differ without a legal version relation.',
  );
}

function hostHealthy(
  snapshot: RegistrySnapshot,
  input: ReleaseAdmissionInput,
): AdmissionCheckView {
  const hostId = filled(input.host?.hostId);
  const allowed = snapshot.deployment?.allowedHosts ?? [];
  if (!snapshot.deployment || allowed.length === 0 || !hostId) {
    return check(
      'hostHealthy',
      false,
      'Host evidence is missing or no hosts are allowed.',
    );
  }
  if (!allowed.includes(hostId)) {
    return check('hostHealthy', false, 'Host is not in the allowed hosts.');
  }
  const evidence = input.host?.evidence;
  const status = filled(evidence?.status);
  const observedAt = filled(evidence?.observedAt);
  const capacity = filled(evidence?.capacity);
  const healthy = status === 'healthy' || status === 'running';
  const capacityOk = capacity === 'ok' || capacity === 'available';
  if (!evidence || !observedAt || !healthy || !capacityOk) {
    return check(
      'hostHealthy',
      false,
      'Host evidence is missing, unhealthy, or without capacity.',
    );
  }
  return check(
    'hostHealthy',
    true,
    'Host evidence is allowed, healthy, and has capacity.',
  );
}

function publisherPermission(input: ReleaseAdmissionInput): AdmissionCheckView {
  const actorId = filled(input.publisher?.actorId);
  const ref = input.publisher?.decisionRef;
  if (ref) {
    if (actorId && filled(ref.assignmentId) && filled(ref.bindingId)) {
      return check(
        'publisherPermission',
        true,
        'Publisher decision ref grants release permission.',
      );
    }
    return check(
      'publisherPermission',
      false,
      'Publisher decision ref is missing or incomplete.',
    );
  }
  return check(
    'publisherPermission',
    false,
    'Publisher release permission is missing or denied.',
  );
}

function approvalPresent(input: ReleaseAdmissionInput): AdmissionCheckView {
  if (input.approval?.required === false) {
    return check(
      'approvalPresent',
      true,
      'Approval is not required for this environment.',
    );
  }
  const ref = input.approval?.requestRef;
  if (
    filled(ref?.requestId) &&
    ref?.decision === 'approved' &&
    filled(ref.approverId)
  ) {
    const requester = filled(input.publisher?.actorId);
    if (requester && requester === ref?.approverId) {
      return check(
        'approvalPresent',
        false,
        'The requester cannot approve their own deployment.',
      );
    }
    return check('approvalPresent', true, 'Approval request ref is approved.');
  }
  return check(
    'approvalPresent',
    false,
    'Required approval is missing or not approved.',
  );
}

function migrationDeclared(input: ReleaseAdmissionInput): AdmissionCheckView {
  if (
    !filled(input.migration?.risk) ||
    !filled(input.migration?.backup) ||
    !filled(input.migration?.rollback)
  ) {
    return check(
      'migrationDeclared',
      false,
      'Migration risk, backup, or rollback is missing.',
    );
  }
  return check(
    'migrationDeclared',
    true,
    'Migration risk, backup, and rollback are declared.',
  );
}

function check(
  name: ReleaseAdmissionCheckName,
  pass: boolean,
  detail: string,
): AdmissionCheckView {
  return { name, pass, detail };
}

function summarize(failed: readonly AdmissionCheckView[]): string {
  const text = failed.map((item) => `${item.name}: ${item.detail}`).join('; ');
  return text.length <= REASON_LIMIT
    ? text
    : `${text.slice(0, REASON_LIMIT - 1)}…`;
}

function filled(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function normalizeStatus(status: string): string {
  return status === 'disabled' ? 'suspended' : status;
}

function toRegistryApp(row: Record<string, unknown>): RegistryApp {
  return {
    appId: str(row.appId),
    packageName: strOrNull(row.packageName),
    repository: strOrNull(row.repository),
    sourceCommit: strOrNull(row.sourceCommit),
    releaseEligible: toBool(row.releaseEligible),
    status: str(row.status),
  };
}

function toRegistryDeployment(
  row: Record<string, unknown>,
): RegistryDeployment {
  return {
    deploymentId: str(row.deploymentId),
    appId: str(row.appId),
    status: str(row.status),
    releaseEligible: toBool(row.releaseEligible),
    currentReleaseId: strOrNull(row.currentReleaseId),
    allowedHosts: stringList(row.allowedHosts),
    allowedArtifactSources: stringList(row.allowedArtifactSources),
  };
}

function stringList(value: unknown): readonly string[] {
  const parsed = readJson<unknown>(value, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is string => typeof item === 'string');
}

function bindingComplete(keys: AdmissionBindingKeys): boolean {
  return Boolean(
    keys.operationId &&
    keys.bindingId &&
    keys.releaseId &&
    keys.artifactDigest &&
    keys.policyHash,
  );
}

function bindingKeys(input: ReleaseAdmissionInput): AdmissionBindingKeys {
  return {
    operationId: filled(input.operationId) ?? filled(input.attemptId) ?? null,
    bindingId: filled(input.bindingId) ?? null,
    releaseId: filled(input.targetReleaseId) ?? filled(input.releaseId) ?? null,
    artifactDigest: filled(input.artifact?.artifactDigest) ?? null,
    policyHash: filled(input.policyHash) ?? null,
    leaseGeneration: intOrNull(input.leaseGeneration),
  };
}

function sameLease(
  row: Record<string, unknown>,
  keys: AdmissionBindingKeys,
): boolean {
  return intOrNull(row.leaseGeneration) === keys.leaseGeneration;
}

function intOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string' && /^-?\d+$/u.test(value)) return Number(value);
  return null;
}

function sameBinding(
  row: Record<string, unknown>,
  keys: AdmissionBindingKeys,
): boolean {
  return (
    strOrNull(row.operationId) === keys.operationId &&
    strOrNull(row.bindingId) === keys.bindingId &&
    strOrNull(row.releaseId) === keys.releaseId &&
    strOrNull(row.artifactDigest) === keys.artifactDigest &&
    strOrNull(row.policyHash) === keys.policyHash
  );
}

function decisionExpired(row: Record<string, unknown>, now: Date): boolean {
  if (row.expiresAt == null) return true;
  const expiresAt = toDate(row.expiresAt);
  if (Number.isNaN(expiresAt.getTime())) return true;
  return expiresAt.getTime() <= now.getTime();
}

type AttestationShape = 'absent' | 'incomplete' | 'present';

function attestationShape(
  attestation:
    | NonNullable<
        NonNullable<ReleaseAdmissionInput['artifact']>['buildAttestation']
      >
    | undefined,
): AttestationShape {
  if (!attestation) return 'absent';
  const markers = [
    attestation.repository,
    attestation.commitSha,
    attestation.signature,
    attestation.keyId,
    attestation.artifactSha256,
    attestation.builder,
    attestation.workflowId,
  ];
  if (!markers.some((value) => filled(value))) return 'absent';
  const required = [
    attestation.repository,
    attestation.commitSha,
    attestation.artifactSha256,
    attestation.signature,
    attestation.keyId,
  ];
  return required.every((value) => filled(value)) ? 'present' : 'incomplete';
}

function toDecision(row: Record<string, unknown>): AdmissionDecisionView {
  const outcome = str(row.outcome) === 'approved' ? 'approved' : 'rejected';
  const expiresAt = row.expiresAt == null ? null : toDate(row.expiresAt);
  return {
    decisionId: str(row.decisionId),
    deploymentId: str(row.deploymentId),
    operationId: strOrNull(row.operationId),
    bindingId: strOrNull(row.bindingId),
    releaseId: strOrNull(row.releaseId),
    artifactDigest: strOrNull(row.artifactDigest),
    policyHash: strOrNull(row.policyHash),
    leaseGeneration: intOrNull(row.leaseGeneration),
    expiresAt:
      expiresAt && !Number.isNaN(expiresAt.getTime())
        ? expiresAt.toISOString()
        : null,
    input: readJson<Record<string, unknown>>(row.input, {}),
    checks: readJson<AdmissionCheckView[]>(row.checks, []),
    outcome,
    reason: strOrNull(row.reason),
    actorId: strOrNull(row.actorId),
    createdAt: toDate(row.createdAt).toISOString(),
  };
}
