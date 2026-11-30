import {
  ReleasesError,
  SYSTEM_CALLER,
  type Caller,
  type Releases,
} from '@nocobase/app-plugin-releases/server';

import { deploymentError } from '../errors.js';
import { observedText } from './runtime-snapshot.js';
import type {
  ReleaseAppSnapshot,
  ReleaseDeploymentSnapshot,
  ReleaseRequestSnapshot,
  ReleaseRuntimeSnapshot,
  ReleasesPort,
} from './ports.js';

/**
 * Reads and allocates release applications through the Releases service.
 * This adapter does not insert into `relApps` or `relEnvironments` itself.
 */
export function releasesPortFromReleases(releases: Releases): ReleasesPort {
  return {
    async findEnvironment(environmentId) {
      const environment = await releases.environments.find(environmentId);
      return environment
        ? { id: environment.id, driver: environment.driver }
        : null;
    },
    async findReleaseApp(releaseAppId) {
      const app = await releases.releases.findApp(releaseAppId);
      return app ? snapshot(app.id, app.environmentId, app.name) : null;
    },
    async allocateReleaseApp(input) {
      const id = releaseAppIdFor(input.logicalAppId, input.environmentId);
      try {
        const created = await releases.releases.createApp(SYSTEM_CALLER, {
          id,
          name: input.logicalAppId,
          environmentId: input.environmentId,
          description: input.publicBaseUrl,
        });
        return snapshot(
          created.app.id,
          created.environment.id,
          created.app.name,
        );
      } catch (error) {
        if (isReason(error, 'APP_EXISTS')) {
          const existing = await releases.releases.findApp(id);
          if (existing && existing.environmentId === input.environmentId) {
            return snapshot(existing.id, existing.environmentId, existing.name);
          }
        }
        throw deploymentError(
          'FAILED_PRECONDITION',
          'RELEASE_APP_ALLOCATION_FAILED',
          'Releases did not allocate a release application for this binding.',
        );
      }
    },
    async deploy(input) {
      const caller = await actor(releases, input.userId);
      try {
        const deployment = await releases.releases.deploy(caller, input.appId, {
          releaseId: input.releaseId,
          idempotencyKey: input.idempotencyKey,
        });
        return deploymentSnapshot(deployment);
      } catch (error) {
        throw asDeploymentError(error);
      }
    },
    async rollback(input) {
      const caller = await actor(releases, input.userId);
      try {
        const deployment = await releases.releases.rollback(
          caller,
          input.appId,
          { deploymentId: input.deploymentId },
        );
        return deploymentSnapshot(deployment);
      } catch (error) {
        throw asDeploymentError(error);
      }
    },
    async start(input) {
      return runtimeCall(releases, input.userId, input.appId, 'start');
    },
    async stop(input) {
      return runtimeCall(releases, input.userId, input.appId, 'stop');
    },
    async restart(input) {
      return runtimeCall(releases, input.userId, input.appId, 'restart');
    },
    async getDeployment(input) {
      const caller = await actor(releases, input.userId);
      try {
        const deployment = await releases.releases.getDeployment(
          caller,
          input.appId,
          input.deploymentId,
        );
        return deploymentSnapshot(deployment);
      } catch (error) {
        if (isReason(error, 'DEPLOYMENT_NOT_FOUND')) return null;
        throw asDeploymentError(error);
      }
    },
    async runtimeStatus(appId) {
      return observeRuntime(releases, appId);
    },
    async environmentProtected(environmentId) {
      const environment = await releases.environments.find(environmentId);
      return environment?.protected === true;
    },
    async environmentRequiresApproval(environmentId) {
      const environment = await releases.environments.find(environmentId);
      if (!environment) return false;
      const legacy = (environment as { requiresApproval?: boolean })
        .requiresApproval;
      return environment.protected === true || legacy === true;
    },
    async createRequest(input) {
      const caller = await actor(releases, input.userId);
      try {
        const request = await releases.requests.create(caller, input.appId, {
          ...(input.rollbackToDeploymentId
            ? { rollbackToDeploymentId: input.rollbackToDeploymentId }
            : { releaseId: input.releaseId }),
        });
        return requestSnapshot(request);
      } catch (error) {
        if (isReason(error, 'REQUEST_PENDING') && input.releaseId) {
          const existing = await releases.requests.latestForRelease(
            input.appId,
            input.releaseId,
          );
          if (existing?.status === 'pending') return requestSnapshot(existing);
        }
        throw asDeploymentError(error);
      }
    },
    async getRequest(input) {
      const caller = await actor(releases, input.userId);
      try {
        return requestSnapshot(
          await releases.requests.get(caller, input.requestId),
        );
      } catch (error) {
        if (isReason(error, 'REQUEST_NOT_FOUND')) return null;
        throw asDeploymentError(error);
      }
    },
    async currentReleaseId(input) {
      const app = await releases.releases.findApp(input.appId);
      if (!app?.currentDeploymentId) return null;
      const caller = await actor(releases, input.userId);
      try {
        const deployment = await releases.releases.getDeployment(
          caller,
          input.appId,
          app.currentDeploymentId,
        );
        return deployment.releaseId;
      } catch (error) {
        throw asDeploymentError(error);
      }
    },
    async currentDeploymentId(input) {
      const app = await releases.releases.findApp(input.appId);
      return app?.currentDeploymentId ?? null;
    },
  };
}

export function unconfiguredReleasesPort(): ReleasesPort {
  return {
    async findEnvironment() {
      return null;
    },
    async findReleaseApp() {
      return null;
    },
    async allocateReleaseApp() {
      throw releasesUnavailable();
    },
    async deploy() {
      throw releasesUnavailable();
    },
    async rollback() {
      throw releasesUnavailable();
    },
    async start() {
      throw releasesUnavailable();
    },
    async stop() {
      throw releasesUnavailable();
    },
    async restart() {
      throw releasesUnavailable();
    },
    async getDeployment() {
      throw releasesUnavailable();
    },
    async runtimeStatus() {
      throw releasesUnavailable();
    },
    async environmentProtected() {
      throw releasesUnavailable();
    },
    async createRequest() {
      throw releasesUnavailable();
    },
    async getRequest() {
      throw releasesUnavailable();
    },
    async currentReleaseId() {
      throw releasesUnavailable();
    },
  };
}

function releasesUnavailable() {
  return deploymentError(
    'FAILED_PRECONDITION',
    'RELEASES_NOT_CONFIGURED',
    'Releases is not available for this deployment operation.',
  );
}

async function actor(releases: Releases, userId: string): Promise<Caller> {
  return releases.callerForUser(userId, 'human');
}

async function runtimeCall(
  releases: Releases,
  userId: string,
  appId: string,
  action: 'start' | 'stop' | 'restart',
): Promise<ReleaseRuntimeSnapshot> {
  const caller = await actor(releases, userId);
  try {
    const summary = await releases.releases[action](caller, appId);
    return (
      (await observeRuntime(releases, appId, summary)) ?? {
        state: summary.runtime.state,
        available: summary.runtime.available === true,
        hostId: null,
        version: observedText(summary.runtime.version),
        releaseId: null,
        artifactDigest: null,
      }
    );
  } catch (error) {
    throw asDeploymentError(error);
  }
}

function deploymentSnapshot(view: {
  readonly id: string;
  readonly appId: string;
  readonly releaseId: string;
  readonly status: ReleaseDeploymentSnapshot['status'];
  readonly requestId: string | null;
  readonly error: string | null;
  readonly release?: {
    readonly checksum?: string | null;
    readonly version?: string | null;
  } | null;
  readonly artifact?: unknown;
}): ReleaseDeploymentSnapshot {
  const checksum = view.release?.checksum?.trim() || '';
  const artifactDigest = checksum || digestOf(view.artifact) || null;
  const version = view.release?.version?.trim() || '';
  return {
    id: view.id,
    appId: view.appId,
    releaseId: view.releaseId,
    status: view.status,
    requestId: view.requestId,
    error: view.error,
    ...(artifactDigest ? { artifactDigest } : {}),
    ...(version ? { version } : {}),
  };
}

/**
 * Facts a Host runtime snapshot actually reported. `hostId` comes from the
 * shared runtime on the single-app read. Version, digest, and release come
 * from that snapshot and the current deployment. The environment driver is
 * not a host id and is never copied here.
 */
async function observeRuntime(
  releases: Releases,
  appId: string,
  acted?: ObservedApp,
): Promise<ReleaseRuntimeSnapshot | null> {
  const summary = acted ?? (await readAppSummary(releases, appId));
  if (!summary) return null;
  const hostId =
    observedText(summary.host?.id) ??
    (acted ? await hostIdFromApp(releases, appId) : null);
  const deploymentId = observedText(summary.app.currentDeploymentId);
  const release = deploymentId
    ? await releaseFacts(releases, appId, deploymentId)
    : null;
  return {
    state: summary.runtime.state,
    available: summary.runtime.available === true,
    hostId,
    version:
      observedText(summary.runtime.version) ??
      observedText(summary.currentVersion) ??
      release?.version ??
      null,
    releaseId: release?.releaseId ?? null,
    artifactDigest: release?.artifactDigest ?? null,
  };
}

async function readAppSummary(
  releases: Releases,
  appId: string,
): Promise<ObservedApp | null> {
  try {
    return await releases.releases.getApp(SYSTEM_CALLER, appId);
  } catch (error) {
    if (isReason(error, 'APP_NOT_FOUND')) return null;
  }
  try {
    const [summary] = await releases.releases.summarizeApps([appId]);
    return summary ?? null;
  } catch {
    return null;
  }
}

/** Host id from the single-app read. Missing means the observation is incomplete. */
async function hostIdFromApp(
  releases: Releases,
  appId: string,
): Promise<string | null> {
  try {
    const app = await releases.releases.getApp(SYSTEM_CALLER, appId);
    return observedText(app.host?.id);
  } catch {
    return null;
  }
}

async function releaseFacts(
  releases: Releases,
  appId: string,
  deploymentId: string,
): Promise<{
  releaseId: string | null;
  version: string | null;
  artifactDigest: string | null;
} | null> {
  try {
    const deployment = await releases.releases.getDeployment(
      SYSTEM_CALLER,
      appId,
      deploymentId,
    );
    const checksum = deployment.release?.checksum?.trim() || '';
    return {
      releaseId: observedText(deployment.releaseId),
      version: observedText(deployment.release?.version),
      artifactDigest: checksum || digestOf(deployment.artifact) || null,
    };
  } catch {
    return null;
  }
}

interface ObservedApp {
  readonly app: { readonly currentDeploymentId: string | null };
  readonly runtime: {
    readonly state: string;
    readonly available: boolean;
    readonly version: string | null;
  };
  readonly currentVersion: string | null;
  readonly host?: { readonly id: string } | null;
}

function digestOf(artifact: unknown): string {
  if (!artifact || typeof artifact !== 'object' || !('digest' in artifact)) {
    return '';
  }
  const digest = artifact.digest;
  return typeof digest === 'string' ? digest.trim() : '';
}

function requestSnapshot(view: {
  readonly id: string;
  readonly appId: string;
  readonly releaseId: string;
  readonly status: string;
  readonly deploymentId: string | null;
  readonly decidedBy?: string | null;
}): ReleaseRequestSnapshot {
  return {
    id: view.id,
    appId: view.appId,
    releaseId: view.releaseId,
    status: view.status,
    deploymentId: view.deploymentId,
    decidedBy: view.decidedBy ?? null,
  };
}

function asDeploymentError(error: unknown): unknown {
  if (error instanceof ReleasesError) {
    return deploymentError(error.status, error.reason, error.message);
  }
  return error;
}

function snapshot(
  id: string,
  environmentId: string,
  name: string,
): ReleaseAppSnapshot {
  return { id, environmentId, name };
}

function releaseAppIdFor(logicalAppId: string, environmentId: string): string {
  const raw = `${logicalAppId}-${environmentId}`;
  if (/^[a-zA-Z0-9_-]{1,128}$/u.test(raw)) return raw;
  throw deploymentError(
    'INVALID_ARGUMENT',
    'RELEASE_APP_ID_INVALID',
    'The logical application and environment do not form a release application id.',
  );
}

function isReason(error: unknown, reason: string): boolean {
  return error instanceof ReleasesError && error.reason === reason;
}
