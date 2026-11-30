import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import { InMemoryOutboxPublisher } from '../../server/outbox.js';
import { HubRuntime } from '../../server/runtime.js';
import {
  createIdentityHubServices,
  type IdentityHubServices,
} from '../../server/services/create.js';
import {
  RELEASE_ADMISSION_CHECK_NAMES,
  type AdmissionCheckView,
  type AdmissionDecisionView,
  type ReleaseAdmissionInput,
} from '../../server/services/release-admission.js';
import { clearDatabaseEnv } from '../helpers/clear-db-env.js';

clearDatabaseEnv();

const test = createDatabaseTest({
  migrations: [
    {
      packageName: '@nocobase/app-plugin-identity-hub',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
});

const REPO = 'git@example.com:org/meeting.git';
const COMMIT = 'a'.repeat(40);
const DIGEST = `sha256:${'b'.repeat(64)}`;

function hub(database: DatabaseManager) {
  const outbox = new InMemoryOutboxPublisher();
  return {
    outbox,
    ...createIdentityHubServices(new HubRuntime(database, outbox)),
  };
}

function fullInput(
  overrides: Partial<ReleaseAdmissionInput> = {},
): ReleaseAdmissionInput {
  return {
    deploymentId: 'meeting-prod',
    targetReleaseId: 'rel-2',
    versionRelation: 'upgrade',
    policy: { repository: REPO, branch: 'main', commit: COMMIT },
    artifact: {
      repository: REPO,
      branch: 'main',
      commit: COMMIT,
      packageName: '@nocobase/app-meeting',
      appId: 'meeting',
      artifactDigest: DIGEST,
      trustedSource: 'registry.example/meeting',
      manifest: {
        packageName: '@nocobase/app-meeting',
        version: '1.2.0',
        digest: DIGEST,
      },
      buildAttestation: {
        verified: true,
        source: 'registry.example/meeting',
      },
    },
    host: { hostId: 'host-1', healthy: true, capacityOk: true },
    publisher: { actorId: 'publisher-1', permitted: true },
    approval: { approvalId: 'apr-1', approved: true },
    migration: { risk: 'low', backup: 'snapshot-1', rollback: 'rel-1' },
    ...overrides,
  };
}

async function registerTarget(
  services: IdentityHubServices,
  options: {
    readonly appStatus?: 'active' | 'draft' | 'suspended';
    readonly deploymentStatus?: 'active' | 'suspended' | 'draft';
    readonly appReleaseEligible?: boolean;
    readonly deploymentReleaseEligible?: boolean;
    readonly currentReleaseId?: string | null;
    readonly allowedHosts?: readonly string[];
    readonly allowedArtifactSources?: readonly string[];
  } = {},
): Promise<void> {
  await services.apps.register({
    appId: 'meeting',
    displayName: 'Meeting',
    packageName: '@nocobase/app-meeting',
    repository: REPO,
    releaseEligible: options.appReleaseEligible ?? true,
    status: options.appStatus ?? 'active',
  });
  await services.deployments.create({
    appId: 'meeting',
    environment: 'prod',
    deploymentId: 'meeting-prod',
    status: options.deploymentStatus ?? 'active',
    releaseEligible: options.deploymentReleaseEligible ?? true,
    currentReleaseId:
      options.currentReleaseId === undefined
        ? 'rel-1'
        : options.currentReleaseId,
    allowedHosts: options.allowedHosts ?? ['host-1'],
    allowedArtifactSources: options.allowedArtifactSources ?? [
      'registry.example/meeting',
    ],
  });
}

function named(
  decision: AdmissionDecisionView,
  name: string,
): AdmissionCheckView {
  const found = decision.checks.find((item) => item.name === name);
  expect(found).toBeDefined();
  if (!found) {
    throw new Error(`Missing admission check ${name}`);
  }
  return found;
}

test('approves a release when every admission check has evidence', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput(),
    { actorId: 'publisher-1' },
  );
  expect(decision.outcome).toBe('approved');
  expect(decision.reason).toBeNull();
  expect(decision.actorId).toBe('publisher-1');
  expect(decision.checks.map((item) => item.name)).toEqual([
    ...RELEASE_ADMISSION_CHECK_NAMES,
  ]);
  expect(decision.checks.every((item) => item.pass)).toBe(true);
  const stored = await services.releaseAdmission.getDecision(
    decision.decisionId,
  );
  expect(stored.outcome).toBe('approved');
  expect(
    services.outbox.messages.some(
      (message) => message.type === 'app.admission.approved',
    ),
  ).toBe(true);
  const audit = await services.audit.list({
    action: 'app.admission.approved',
    pageSize: 10,
  });
  expect(audit.total).toBe(1);
});

test('keeps a stored approval when the deployment is later suspended', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput(),
    { actorId: 'publisher-1' },
  );
  await services.deployments.suspend('meeting-prod');
  const stored = await services.releaseAdmission.getDecision(
    decision.decisionId,
  );
  expect(stored).toMatchObject({
    decisionId: decision.decisionId,
    outcome: 'approved',
  });
  expect(
    (await services.releaseAdmission.listDecisions({ pageSize: 20 })).total,
  ).toBe(1);
});

test('rejects a missing deployment without approving', async ({ database }) => {
  const services = hub(database);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({ deploymentId: 'missing-prod' }),
    { actorId: 'publisher-1' },
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'registryExists').pass).toBe(false);
  expect(named(decision, 'registryActive').pass).toBe(false);
  expect(named(decision, 'approvalPresent').pass).toBe(true);
  expect(
    services.outbox.messages.some(
      (message) => message.type === 'app.admission.rejected',
    ),
  ).toBe(true);
});

test('rejects a draft registry while the environment is not suspended', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services, { appStatus: 'draft' });
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(fullInput());
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'registryExists').pass).toBe(true);
  expect(named(decision, 'registryActive').pass).toBe(false);
  expect(named(decision, 'environmentActive').pass).toBe(true);
});

test('rejects a suspended environment', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services, { deploymentStatus: 'suspended' });
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(fullInput());
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'environmentActive').pass).toBe(false);
  expect(named(decision, 'registryActive').pass).toBe(false);
});

test('rejects a deployment that is not release eligible', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services, { deploymentReleaseEligible: false });
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(fullInput());
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'releaseEligible').pass).toBe(false);
  expect(named(decision, 'registryActive').pass).toBe(true);
});

test('rejects a missing source policy', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const { policy: _policy, ...input } = fullInput();
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'sourceMatch').pass).toBe(false);
  expect(named(decision, 'manifestDigest').pass).toBe(true);
});

test('rejects an incomplete manifest or digest', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      artifact: {
        ...fullInput().artifact,
        artifactDigest: undefined,
        manifest: undefined,
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'manifestDigest').pass).toBe(false);
  expect(named(decision, 'sourceMatch').pass).toBe(true);
});

test('rejects a digest that does not match the manifest', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      artifact: {
        ...fullInput().artifact,
        artifactDigest: `sha256:${'c'.repeat(64)}`,
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'manifestDigest').pass).toBe(false);
});

test('rejects a package without a verified attestation', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      artifact: {
        ...fullInput().artifact,
        buildAttestation: undefined,
        trustedSource: undefined,
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'trustedSource').pass).toBe(false);
  expect(named(decision, 'manifestDigest').pass).toBe(true);
});

test('rejects an artifact whose package or app id does not match', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      artifact: {
        ...fullInput().artifact,
        packageName: '@nocobase/app-other',
        manifest: {
          packageName: '@nocobase/app-other',
          version: '1.2.0',
          digest: DIGEST,
        },
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'packageIdentity').pass).toBe(false);
  expect(named(decision, 'trustedSource').pass).toBe(true);
});

test('rejects differing releases without a legal version relation', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const { versionRelation: _versionRelation, ...input } = fullInput();
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'versionRelation').pass).toBe(false);
  expect(named(decision, 'packageIdentity').pass).toBe(true);
});

test('rejects a downgrade', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({ versionRelation: 'downgrade', targetReleaseId: 'rel-0' }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'versionRelation').pass).toBe(false);
});

test('rejects missing host evidence', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const { host: _host, ...input } = fullInput();
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'hostHealthy').pass).toBe(false);
  expect(named(decision, 'versionRelation').pass).toBe(true);
});

test('rejects a publisher without release permission', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({ publisher: { actorId: 'publisher-1', permitted: false } }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'publisherPermission').pass).toBe(false);
  expect(named(decision, 'hostHealthy').pass).toBe(true);
});

test('rejects a missing approval', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const { approval: _approval, ...input } = fullInput();
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'approvalPresent').pass).toBe(false);
  expect(named(decision, 'publisherPermission').pass).toBe(true);
});

test('rejects a release that does not declare migration risk, backup, and rollback', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const { migration: _migration, ...input } = fullInput();
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'migrationDeclared').pass).toBe(false);
  expect(named(decision, 'approvalPresent').pass).toBe(true);
});
