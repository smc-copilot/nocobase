import {
  ReleasesError,
  SYSTEM_CALLER,
  type Releases,
} from '@nocobase/app-plugin-releases/server';

import { deploymentError } from '../errors.js';
import type { ReleaseAppSnapshot, ReleasesPort } from './ports.js';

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
      throw deploymentError(
        'FAILED_PRECONDITION',
        'RELEASES_NOT_CONFIGURED',
        'Releases is not available to allocate a release application.',
      );
    },
  };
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
