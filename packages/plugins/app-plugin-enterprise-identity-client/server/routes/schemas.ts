import { z } from 'zod';

import type {
  BindingView,
  HealthView,
  ReconcileView,
} from '../services/enterprise-identity-client.js';

export const LoginQuerySchema: z.ZodType<{
  returnTo?: string;
  link?: boolean | string;
}> = z
  .object({
    returnTo: z
      .string()
      .max(2048)
      .optional()
      .meta({ description: 'Relative path to open after sign-in.' }),
    link: z
      .union([z.boolean(), z.enum(['1', 'true', '0', 'false'])])
      .optional()
      .meta({
        description:
          'When true (or 1) with linkMode, bind the Hub person to the current local session user.',
      }),
  })
  .meta({ ref: 'EnterpriseIdentityClientLoginQuery' });

export const CallbackQuerySchema: z.ZodType<{
  code?: string;
  state?: string;
  error?: string;
  error_description?: string;
}> = z
  .object({
    code: z.string().optional(),
    state: z.string().optional(),
    error: z.string().optional(),
    error_description: z.string().optional(),
  })
  .meta({ ref: 'EnterpriseIdentityClientCallbackQuery' });

export const BindingSchema: z.ZodType<BindingView> = z
  .object({
    bindingId: z.string().meta({ description: 'Local binding id.' }),
    personId: z.string().meta({ description: 'Identity Hub person id.' }),
    localUserId: z.string().meta({ description: 'Local user id.' }),
    appId: z.string().meta({ description: 'Logical application id.' }),
    deploymentId: z.string().meta({ description: 'Deployment id.' }),
    status: z.string().meta({ description: 'active or revoked.' }),
    personRevision: z
      .number()
      .meta({ description: 'Person revision last applied.' }),
    membershipRevision: z
      .number()
      .meta({ description: 'Membership revision last applied.' }),
    sourceRevision: z
      .number()
      .nullable()
      .meta({ description: 'Optional source revision.' }),
    lastSyncedAt: z
      .string()
      .nullable()
      .meta({ description: 'When the binding was last synced.' }),
  })
  .meta({ ref: 'EnterpriseIdentityClientBinding' });

export const HealthSchema: z.ZodType<HealthView> = z
  .object({
    configured: z.boolean().meta({
      description:
        'Whether issuer, client, hub, and deployment settings are present.',
    }),
    hubReachable: z.boolean().nullable().meta({
      description:
        'Whether the Identity Hub base URL answered. Null when the client is not configured.',
    }),
    bindings: z
      .number()
      .meta({ description: 'Number of local person bindings.' }),
  })
  .meta({ ref: 'EnterpriseIdentityClientHealth' });

export const LogoutSchema: z.ZodType<null> = z
  .null()
  .meta({ description: 'The current application sessions were revoked.' });

export const ReconcileSchema: z.ZodType<ReconcileView> = z
  .object({
    checked: z.number().meta({ description: 'Bindings checked.' }),
    active: z.number().meta({ description: 'Bindings still active.' }),
    revoked: z
      .number()
      .meta({ description: 'Bindings revoked during this run.' }),
  })
  .meta({ ref: 'EnterpriseIdentityClientReconcile' });

export const IdentityEventBodySchema: z.ZodType = z
  .object({
    eventId: z.string().min(1),
    eventType: z.string().min(1),
    personId: z.string().min(1).nullable().optional(),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .meta({ ref: 'EnterpriseIdentityClientEvent' });

export const IdentityEventResultSchema: z.ZodType = z
  .object({
    duplicate: z.boolean(),
    processed: z.boolean(),
  })
  .meta({ ref: 'EnterpriseIdentityClientEventResult' });
