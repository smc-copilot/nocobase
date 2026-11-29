import { createHash, randomUUID } from 'node:crypto';

import type { DatabaseConnection } from '@nocobase/db';

export interface LocalUserProfile {
  readonly name: string;
  readonly email: string;
  readonly emailVerified: boolean;
}

/**
 * The authentication plugin's admin user and session ports.
 * `createUser` must run on `connection` so a lost race rolls the user back.
 */
export interface LocalAccounts {
  createUser(
    connection: DatabaseConnection,
    profile: LocalUserProfile,
  ): Promise<{ readonly id: string }>;
  signIn(userId: string, request: Request): Promise<Response>;
  revokeSessions(userId: string): Promise<void>;
}

export function placeholderEmail(issuer: string, subject: string): string {
  const digest = createHash('sha256')
    .update(`${issuer}\n${subject}`)
    .digest('hex');
  return `${digest.slice(0, 32)}@identity-client.invalid`;
}

export function profileFor(input: {
  readonly issuer: string;
  readonly subject: string;
  readonly displayName: string;
  readonly email: string | null;
}): LocalUserProfile {
  const email = input.email ?? placeholderEmail(input.issuer, input.subject);
  return {
    name: input.displayName.trim() || input.subject,
    email,
    emailVerified: input.email !== null,
  };
}

export function newBindingId(): string {
  return randomUUID();
}
