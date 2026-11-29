import type { Auth } from '@nocobase/app-plugin-authentication/server';
import type { UserAdministrationService } from '@nocobase/app-plugin-authentication/server';
import type { DatabaseConnection } from '@nocobase/db';

import type { LocalAccounts, LocalUserProfile } from './accounts.js';

export function createAuthAccounts(
  auth: Auth,
  users: UserAdministrationService,
): LocalAccounts {
  return {
    async createUser(
      connection: DatabaseConnection,
      profile: LocalUserProfile,
    ): Promise<{ id: string }> {
      const context = await auth
        .forConnection(connection)
        .administrationContext();
      const user = await context.internalAdapter.createUser(
        {
          name: profile.name,
          email: profile.email,
          emailVerified: profile.emailVerified,
          disabledAt: null,
        },
        { method: 'admin' },
      );
      return { id: user.id };
    },
    signIn(userId: string, request: Request): Promise<Response> {
      return auth.signInUser(userId, request);
    },
    revokeSessions(userId: string): Promise<void> {
      return users.revokeSessions(userId);
    },
  };
}
