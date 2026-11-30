import {
  defineMigration,
  type MigrationContext,
  type MigrationDefinition,
} from '@nocobase/db';

/**
 * Binds a release-admission decision to one operation, release, digest, and
 * policy, and records when that decision expires.
 *
 * Every new column is nullable. Decisions stored before this migration have
 * no binding and no expiry. New evaluations fill the columns they know.
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'identity_hub_202611300003_admission_decision_binding',

  async up({ builder }: MigrationContext) {
    await builder.alterCollection(
      'identityHubAdmissionDecisions',
      (collection) => {
        collection.string('operationId', { length: 64 }).nullable();
        collection.string('bindingId', { length: 64 }).nullable();
        collection.string('releaseId', { length: 128 }).nullable();
        collection.string('artifactDigest', { length: 128 }).nullable();
        collection.string('policyHash', { length: 128 }).nullable();
        collection.datetime('expiresAt').nullable();
        collection.index('operationId', {
          name: 'idx_identity_hub_admission_decisions_operation',
        });
        collection.index(['bindingId', 'releaseId'], {
          name: 'idx_identity_hub_admission_decisions_binding_release',
        });
      },
    );
  },

  async down({ builder }: MigrationContext) {
    await builder.dropIndex(
      'identityHubAdmissionDecisions',
      'idx_identity_hub_admission_decisions_operation',
    );
    await builder.dropIndex(
      'identityHubAdmissionDecisions',
      'idx_identity_hub_admission_decisions_binding_release',
    );
    await builder.alterCollection(
      'identityHubAdmissionDecisions',
      (collection) => {
        collection.dropField('expiresAt');
        collection.dropField('policyHash');
        collection.dropField('artifactDigest');
        collection.dropField('releaseId');
        collection.dropField('bindingId');
        collection.dropField('operationId');
      },
    );
  },
});

export default migration;
