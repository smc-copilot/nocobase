import { hubError } from './errors.js';
import type { OrganizationStatus, RegistryStatus } from './model.js';
import {
  canTransitionOrganization,
  canTransitionRegistry,
  isOrganizationStatus,
  normalizeRegistryStatus,
} from './model.js';

export function initialRegistryStatus(
  requested: string | undefined,
): RegistryStatus {
  if (requested === undefined) return 'active';
  const next = normalizeRegistryStatus(requested);
  if (!next) {
    throw hubError(
      'INVALID_ARGUMENT',
      'IDENTITY_HUB_INVALID_TRANSITION',
      `Status "${requested}" is not a registry status.`,
    );
  }
  return next;
}

export function nextRegistryStatus(
  current: RegistryStatus,
  requested: string,
): RegistryStatus {
  const next = normalizeRegistryStatus(requested);
  if (!next || !canTransitionRegistry(current, next)) {
    throw hubError(
      'INVALID_ARGUMENT',
      'IDENTITY_HUB_INVALID_TRANSITION',
      `Cannot change status from "${current}" to "${requested}".`,
    );
  }
  return next;
}

export function initialOrganizationStatus(
  requested: string | undefined,
): OrganizationStatus {
  if (requested === undefined) return 'active';
  if (!isOrganizationStatus(requested)) {
    throw hubError(
      'INVALID_ARGUMENT',
      'IDENTITY_HUB_INVALID_TRANSITION',
      `Status "${requested}" is not an organization status.`,
    );
  }
  return requested;
}

export function nextOrganizationStatus(
  current: OrganizationStatus,
  requested: string,
): OrganizationStatus {
  if (
    !isOrganizationStatus(requested) ||
    !canTransitionOrganization(current, requested)
  ) {
    throw hubError(
      'INVALID_ARGUMENT',
      'IDENTITY_HUB_INVALID_TRANSITION',
      `Cannot change status from "${current}" to "${requested}".`,
    );
  }
  return requested;
}
