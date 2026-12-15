export interface DirectoryUser {
  readonly id: string;
  readonly owner: string;
  readonly name: string;
  readonly email?: string;
  readonly employeeNo?: string | null;
  readonly displayName?: string;
  readonly isForbidden?: boolean;
  readonly isDeleted?: boolean;
}

export interface MemberIdentity {
  readonly locator: string;
  readonly subjectId: string | null;
  readonly identity: 'VERIFIED' | 'UNVERIFIED';
  readonly employeeNo: string | null;
  readonly email: string | null;
  readonly displayName: string;
}

/** NEW-API token name is the employee's email local part, at most 50 characters. */
export function tokenNameFromEmail(email: string | null): string | null {
  const local = email?.trim().toLowerCase().split('@')[0]?.trim() ?? '';
  if (!local || local.length > 50) return null;
  return local;
}

export function locatorOf(owner: string, name: string): string {
  return `${owner}/${name}`;
}

/** Directory email used for WeKnora. Blank is missing. `email_verified` is ignored. */
export function directoryEmail(email: string | undefined): string | null {
  const trimmed = email?.trim().toLowerCase() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * Stable member key is the management `id` only when it is present and is not
 * the `owner/name` locator. A missing id must not be upgraded by backfill.
 */
export function resolveMemberIdentity(user: DirectoryUser): MemberIdentity {
  const locator = locatorOf(user.owner, user.name);
  const rawId = user.id.trim();
  const subjectId = rawId !== '' && rawId !== locator ? rawId : null;
  const claimed = user.employeeNo?.trim() ?? '';
  // This directory stores the employee number as the Casdoor login name
  // when the employeeNo claim is absent.
  const employeeNo = claimed || user.name.trim() || null;
  return {
    locator,
    subjectId,
    identity: subjectId ? 'VERIFIED' : 'UNVERIFIED',
    employeeNo,
    email: directoryEmail(user.email),
    displayName: user.displayName?.trim() || user.name,
  };
}
