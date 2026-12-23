import { randomUUID } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';

import { createPortalRouter } from '../../server/routes/portal.js';
import { normalizeGatewayEmployeeNo } from '../../server/services/weknora-gateway/identity.js';
import {
  createPortalHarness,
  PUBLIC_LOOKUP,
  type PortalHarness,
} from '../helpers/harness.js';

const SUBJECT = 'casdoor-uid-e001';
const EMAIL = 'Employee@Example.org';
const BUSINESS_KEY = 'wkg_testBusinessKey01';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('weknora gateway identity', () => {
  it('trims employee numbers and keeps the original case', () => {
    expect(normalizeGatewayEmployeeNo('  SMC-SZ-HR21079  ')).toBe(
      'SMC-SZ-HR21079',
    );
  });
});

describe('weknora gateway routes', () => {
  const opened: PortalHarness[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((item) => item.close()));
  });

  it('retries ensure after a failed bind stored a lowercased employee number', async () => {
    const outbound: Array<{ path: string; body: unknown }> = [];
    const vault = new Map<string, string>();
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (
        url.hostname === 'casdoor.test' &&
        url.pathname === '/api/get-users'
      ) {
        return json({
          status: 'ok',
          data: [
            {
              id: SUBJECT,
              owner: 'smartcore',
              name: 'E001',
              displayName: 'Employee',
              email: EMAIL,
              employeeNo: 'E001',
              isForbidden: false,
              isDeleted: false,
            },
          ],
          data2: 1,
        });
      }
      if (url.hostname === 'gateway.test') {
        outbound.push({
          path: url.pathname,
          body: JSON.parse(String(init?.body ?? '{}')),
        });
        return json({
          complete: true,
          code: 'USER_READY',
          employee_no: 'E001',
          email: EMAIL,
          request_id: 'req-ensure-retry',
          created: false,
          business_key: BUSINESS_KEY,
        });
      }
      return json({ status: 'ok', data: [] });
    };
    const harness = await createPortalHarness(
      {
        launchHostAllowlist: ['example.com'],
        access: {
          source: 'managementApi',
          managementApi: {
            endpoint: 'https://casdoor.test',
            organization: 'smartcore',
          },
        },
        memberInitialization: { enabled: true },
      },
      {
        lookup: PUBLIC_LOOKUP,
        fetchImpl,
        env: {
          CASDOOR_CLIENT_ID: 'portal-client',
          CASDOOR_CLIENT_SECRET: 'portal-secret',
          MEMBER_INIT_ENABLED: 'true',
          WK_GATEWAY_BASE_URL: 'https://gateway.test',
          WK_GATEWAY_API_KEY: 'gw-admin-key',
        },
        seal: (plaintext) => {
          vault.set('sealed-retry', plaintext);
          return { sealed: 'sealed-retry', keyVersion: 1 };
        },
        unseal: (sealed) => {
          const value = vault.get(sealed);
          if (!value) throw new Error('SECRET_UNAVAILABLE');
          return value;
        },
      },
    );
    opened.push(harness);
    await harness.database
      .builder()
      .createCollection('mutationReceipts', (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('digest', { length: 64 }).notNull();
        collection.json('result').nullable();
        collection.datetime('expiresAt').notNull();
        collection.primary('id', { name: 'pk_mutation_receipts' });
      });
    const now = new Date();
    await harness.database
      .connection()
      .query.insertInto('enterprisePortalMembers')
      .values({
        id: 'member-retry',
        issuer: 'casdoor',
        org: 'smartcore',
        locator: 'smartcore/E001',
        subjectId: SUBJECT,
        personId: null,
        employeeNo: 'e001',
        email: EMAIL,
        displayName: 'Employee',
        identity: 'VERIFIED',
        leaseOwner: null,
        leaseUntil: null,
        fence: 0,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await harness.database
      .connection()
      .query.insertInto('enterprisePortalWeKnoraGatewayBindings')
      .values({
        id: 'bind-retry',
        memberId: 'member-retry',
        gatewayScope: 'https://gateway.test',
        subjectIdAtBind: SUBJECT,
        employeeNoAtBind: 'e001',
        emailAtBind: EMAIL,
        userState: null,
        sealedBusinessKey: null,
        businessKeyVersion: null,
        userRequestId: null,
        userConfirmedAt: null,
        modelState: null,
        confirmedDefaults: null,
        libraryReady: null,
        sourceKeyId: null,
        sourceKeyStamp: null,
        modelRequestId: null,
        modelsConfirmedAt: null,
        lastAction: 'ensure',
        lastResult: 'IDENTITY_CONFLICT',
        reason: 'IDENTITY_CONFLICT',
        lastRequestId: 'req-old',
        pendingInputStamp: null,
        leaseOwner: null,
        leaseUntil: null,
        fence: 1,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    const authenticate: MiddlewareHandler = async (context, next) => {
      context.set('auth', {
        user: { id: 'admin-1', username: 'admin' },
      } as never);
      await next();
    };
    const router = createPortalRouter({
      services: () => harness.services,
      authenticate: [authenticate],
      authorize: () => Promise.resolve(true),
    });
    const response = await router.request(
      '/memberResources/users/smartcore/E001/weknora/ensure',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({}),
      },
    );
    expect(response.status).toBe(200);
    expect(outbound).toEqual([
      {
        path: '/api/v1/admin/employees/ensure',
        body: { employee_no: 'E001', email: EMAIL },
      },
    ]);
  });

  it('releases the gateway lease after a conflict so the next ensure is not busy', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (
        url.hostname === 'casdoor.test' &&
        url.pathname === '/api/get-users'
      ) {
        return json({
          status: 'ok',
          data: [
            {
              id: SUBJECT,
              owner: 'smartcore',
              name: 'E001',
              displayName: 'Employee',
              email: EMAIL,
              employeeNo: 'E001',
              isForbidden: false,
              isDeleted: false,
            },
          ],
          data2: 1,
        });
      }
      if (url.hostname === 'gateway.test') {
        return json(
          {
            code: 'BINDING_CONFLICT',
            complete: false,
            request_id: 'gw-req-conflict',
          },
          409,
        );
      }
      return json({ status: 'ok', data: [] });
    };
    const harness = await createPortalHarness(
      {
        launchHostAllowlist: ['example.com'],
        access: {
          source: 'managementApi',
          managementApi: {
            endpoint: 'https://casdoor.test',
            organization: 'smartcore',
          },
        },
        memberInitialization: { enabled: true },
      },
      {
        lookup: PUBLIC_LOOKUP,
        fetchImpl,
        env: {
          CASDOOR_CLIENT_ID: 'portal-client',
          CASDOOR_CLIENT_SECRET: 'portal-secret',
          MEMBER_INIT_ENABLED: 'true',
          WK_GATEWAY_BASE_URL: 'https://gateway.test',
          WK_GATEWAY_API_KEY: 'gw-admin-key',
        },
      },
    );
    opened.push(harness);
    await harness.database
      .builder()
      .createCollection('mutationReceipts', (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('digest', { length: 64 }).notNull();
        collection.json('result').nullable();
        collection.datetime('expiresAt').notNull();
        collection.primary('id', { name: 'pk_mutation_receipts' });
      });
    const authenticate: MiddlewareHandler = async (context, next) => {
      context.set('auth', {
        user: { id: 'admin-1', username: 'admin' },
      } as never);
      await next();
    };
    const router = createPortalRouter({
      services: () => harness.services,
      authenticate: [authenticate],
      authorize: () => Promise.resolve(true),
    });
    const first = await router.request(
      '/memberResources/users/smartcore/E001/weknora/ensure',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({}),
      },
    );
    expect(first.status).toBe(409);
    expect(
      (
        (await first.json()) as {
          error?: {
            reason?: string;
            message?: string;
            metadata?: Record<string, unknown>;
          };
        }
      ).error,
    ).toMatchObject({
      reason: 'BINDING_CONFLICT',
      message:
        'WeKnora gateway returned HTTP 409 BINDING_CONFLICT (request_id gw-req-conflict).',
      metadata: {
        upstreamStatus: 409,
        upstreamCode: 'BINDING_CONFLICT',
        upstreamRequestId: 'gw-req-conflict',
        complete: false,
      },
    });
    const second = await router.request(
      '/memberResources/users/smartcore/E001/weknora/ensure',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({}),
      },
    );
    expect(second.status).toBe(409);
    expect(
      ((await second.json()) as { error?: { reason?: string } }).error,
    ).toMatchObject({ reason: 'BINDING_CONFLICT' });
  });

  it('ensures a user through the gateway with a normalized employee number', async () => {
    const outbound: Array<{ path: string; body: unknown }> = [];
    const vault = new Map<string, string>();
    let seals = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (
        url.hostname === 'casdoor.test' &&
        url.pathname === '/api/get-users'
      ) {
        return json({
          status: 'ok',
          data: [
            {
              id: SUBJECT,
              owner: 'smartcore',
              name: 'E001',
              displayName: 'Employee',
              email: EMAIL,
              employeeNo: '  E001  ',
              isForbidden: false,
              isDeleted: false,
            },
          ],
          data2: 1,
        });
      }
      if (url.hostname === 'gateway.test') {
        outbound.push({
          path: url.pathname,
          body: JSON.parse(String(init?.body ?? '{}')),
        });
        if (url.pathname === '/api/v1/admin/employees/ensure') {
          return json({
            complete: true,
            code: 'USER_READY',
            employee_no: 'E001',
            email: EMAIL,
            request_id: 'req-ensure-1',
            created: true,
            business_key: BUSINESS_KEY,
          });
        }
      }
      if (
        url.hostname === 'wk.example.com' ||
        url.hostname === 'octop.example.com' ||
        url.hostname === 'gateway.example.com'
      ) {
        throw new Error(`forbidden host ${url.hostname}`);
      }
      return json({ status: 'ok', data: [] });
    };

    const harness = await createPortalHarness(
      {
        launchHostAllowlist: ['example.com'],
        access: {
          source: 'managementApi',
          managementApi: {
            endpoint: 'https://casdoor.test',
            organization: 'smartcore',
          },
        },
        memberInitialization: { enabled: true },
      },
      {
        lookup: PUBLIC_LOOKUP,
        fetchImpl,
        env: {
          CASDOOR_CLIENT_ID: 'portal-client',
          CASDOOR_CLIENT_SECRET: 'portal-secret',
          MEMBER_INIT_ENABLED: 'true',
          WK_GATEWAY_BASE_URL: 'https://gateway.test',
          WK_GATEWAY_API_KEY: 'gw-admin-key',
        },
        seal: (plaintext) => {
          seals += 1;
          const sealed = `sealed-${seals}`;
          vault.set(sealed, plaintext);
          return { sealed, keyVersion: 1 };
        },
        unseal: (sealed) => {
          const value = vault.get(sealed);
          if (!value) throw new Error('SECRET_UNAVAILABLE');
          return value;
        },
      },
    );
    opened.push(harness);
    await harness.database
      .builder()
      .createCollection('mutationReceipts', (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('digest', { length: 64 }).notNull();
        collection.json('result').nullable();
        collection.datetime('expiresAt').notNull();
        collection.primary('id', { name: 'pk_mutation_receipts' });
      });

    const authenticate: MiddlewareHandler = async (context, next) => {
      context.set('auth', {
        user: { id: 'admin-1', username: 'admin' },
      } as never);
      await next();
    };
    const router = createPortalRouter({
      services: () => harness.services,
      authenticate: [authenticate],
      authorize: () => Promise.resolve(true),
    });
    const response = await router.request(
      '/memberResources/users/smartcore/E001/weknora/ensure',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({}),
      },
    );
    const payload = (await response.json()) as {
      data?: { userState?: string; businessKeyStored?: boolean };
    };
    expect(response.status).toBe(200);
    expect(payload.data?.userState).toBe('USER_READY');
    expect(payload.data?.businessKeyStored).toBe(true);
    expect(outbound).toEqual([
      {
        path: '/api/v1/admin/employees/ensure',
        body: { employee_no: 'E001', email: EMAIL },
      },
    ]);
    expect(JSON.stringify(payload)).not.toContain(BUSINESS_KEY);
  });

  it('sends models with the employee token and does not issue a new token', async () => {
    const outbound: Array<{ path: string; body: Record<string, unknown> }> = [];
    const vault = new Map<string, string>([
      ['sealed-token', 'sk-employee-token'],
    ]);
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (
        url.hostname === 'casdoor.test' &&
        url.pathname === '/api/get-users'
      ) {
        return json({
          status: 'ok',
          data: [
            {
              id: SUBJECT,
              owner: 'smartcore',
              name: 'E001',
              email: EMAIL,
              employeeNo: 'E001',
              isForbidden: false,
              isDeleted: false,
            },
          ],
          data2: 1,
        });
      }
      if (url.hostname === 'gateway.test') {
        outbound.push({
          path: url.pathname,
          body: JSON.parse(String(init?.body ?? '{}')) as Record<
            string,
            unknown
          >,
        });
        return json({
          complete: true,
          code: 'MODELS_READY',
          employee_no: 'E001',
          email: EMAIL,
          request_id: 'req-models-1',
          confirmed_defaults: 4,
          library_ready: true,
        });
      }
      if (url.hostname === 'gateway.example.com') {
        throw new Error('NEW-API must not be called');
      }
      return json({ status: 'ok', data: [] });
    };
    const harness = await createPortalHarness(
      {
        launchHostAllowlist: ['example.com'],
        access: {
          source: 'managementApi',
          managementApi: {
            endpoint: 'https://casdoor.test',
            organization: 'smartcore',
          },
        },
        memberInitialization: { enabled: true },
      },
      {
        lookup: PUBLIC_LOOKUP,
        fetchImpl,
        env: {
          CASDOOR_CLIENT_ID: 'portal-client',
          CASDOOR_CLIENT_SECRET: 'portal-secret',
          MEMBER_INIT_ENABLED: 'true',
          WK_GATEWAY_BASE_URL: 'https://gateway.test',
          WK_GATEWAY_API_KEY: 'gw-admin-key',
        },
        seal: (plaintext) => {
          vault.set('sealed-x', plaintext);
          return { sealed: 'sealed-x', keyVersion: 1 };
        },
        unseal: (sealed) => {
          const value = vault.get(sealed);
          if (!value) throw new Error('SECRET_UNAVAILABLE');
          return value;
        },
      },
    );
    opened.push(harness);
    await harness.database
      .builder()
      .createCollection('mutationReceipts', (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('digest', { length: 64 }).notNull();
        collection.json('result').nullable();
        collection.datetime('expiresAt').notNull();
        collection.primary('id', { name: 'pk_mutation_receipts' });
      });
    const now = new Date();
    await harness.database
      .connection()
      .query.insertInto('enterprisePortalMembers')
      .values({
        id: 'member-1',
        issuer: 'casdoor',
        org: 'smartcore',
        locator: 'smartcore/E001',
        subjectId: SUBJECT,
        personId: null,
        employeeNo: 'e001',
        email: EMAIL,
        displayName: 'Employee',
        identity: 'VERIFIED',
        leaseOwner: null,
        leaseUntil: null,
        fence: 0,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await harness.database
      .connection()
      .query.insertInto('enterprisePortalMemberModelKeys')
      .values({
        id: 'key-1',
        memberId: 'member-1',
        gatewayId: 'new-api',
        issuanceId: 'iss-1',
        tokenName: 'employee',
        group: 'default',
        externalTokenId: '42',
        sealed: 'sealed-token',
        keyVersion: 1,
        state: 'VERIFIED',
        catalog: '[]',
        checkedAt: now,
        roleMap: null,
        leaseOwner: null,
        leaseUntil: null,
        fence: 0,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    const authenticate: MiddlewareHandler = async (context, next) => {
      context.set('auth', {
        user: { id: 'admin-1', username: 'admin' },
      } as never);
      await next();
    };
    const router = createPortalRouter({
      services: () => harness.services,
      authenticate: [authenticate],
      authorize: () => Promise.resolve(true),
    });
    const response = await router.request(
      '/memberResources/users/smartcore/E001/weknora/models',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({}),
      },
    );
    expect(response.status).toBe(200);
    expect(outbound).toEqual([
      {
        path: '/api/v1/admin/employees/models',
        body: {
          employee_no: 'E001',
          email: EMAIL,
          model_api_key: 'sk-employee-token',
        },
      },
    ]);
  });

  it('opens the employee NEW-API token with the model-key sealer', async () => {
    const outbound: Array<{ path: string; body: Record<string, unknown> }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (
        url.hostname === 'casdoor.test' &&
        url.pathname === '/api/get-users'
      ) {
        return json({
          status: 'ok',
          data: [
            {
              id: SUBJECT,
              owner: 'smartcore',
              name: 'E001',
              displayName: 'Employee',
              email: EMAIL,
              employeeNo: 'E001',
              isForbidden: false,
              isDeleted: false,
            },
          ],
          data2: 1,
        });
      }
      if (url.hostname === 'gateway.test') {
        outbound.push({
          path: url.pathname,
          body: JSON.parse(String(init?.body ?? '{}')) as Record<
            string,
            unknown
          >,
        });
        return json({
          complete: true,
          code: 'MODELS_READY',
          employee_no: 'E001',
          email: EMAIL,
          request_id: 'req-models-purpose',
          confirmed_defaults: 4,
          library_ready: true,
        });
      }
      return json({ status: 'ok', data: [] });
    };
    const harness = await createPortalHarness(
      {
        launchHostAllowlist: ['example.com'],
        access: {
          source: 'managementApi',
          managementApi: {
            endpoint: 'https://casdoor.test',
            organization: 'smartcore',
          },
        },
        memberInitialization: { enabled: true },
      },
      {
        lookup: PUBLIC_LOOKUP,
        fetchImpl,
        env: {
          CASDOOR_CLIENT_ID: 'portal-client',
          CASDOOR_CLIENT_SECRET: 'portal-secret',
          MEMBER_INIT_ENABLED: 'true',
          WK_GATEWAY_BASE_URL: 'https://gateway.test',
          WK_GATEWAY_API_KEY: 'gw-admin-key',
        },
        seal: (plaintext) => ({
          sealed: `model:${plaintext}`,
          keyVersion: 1,
        }),
        unseal: (sealed) => {
          if (!sealed.startsWith('model:'))
            throw new Error('SECRET_UNAVAILABLE');
          return sealed.slice('model:'.length);
        },
        sealBusinessKey: (plaintext) => ({
          sealed: `biz:${plaintext}`,
          keyVersion: 1,
        }),
        unsealBusinessKey: (sealed) => {
          if (!sealed.startsWith('biz:')) throw new Error('SECRET_UNAVAILABLE');
          return sealed.slice('biz:'.length);
        },
      },
    );
    opened.push(harness);
    await harness.database
      .builder()
      .createCollection('mutationReceipts', (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('digest', { length: 64 }).notNull();
        collection.json('result').nullable();
        collection.datetime('expiresAt').notNull();
        collection.primary('id', { name: 'pk_mutation_receipts' });
      });
    const now = new Date();
    await harness.database
      .connection()
      .query.insertInto('enterprisePortalMembers')
      .values({
        id: 'member-1',
        issuer: 'casdoor',
        org: 'smartcore',
        locator: 'smartcore/E001',
        subjectId: SUBJECT,
        personId: null,
        employeeNo: 'E001',
        email: EMAIL,
        displayName: 'Employee',
        identity: 'VERIFIED',
        leaseOwner: null,
        leaseUntil: null,
        fence: 0,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await harness.database
      .connection()
      .query.insertInto('enterprisePortalMemberModelKeys')
      .values({
        id: 'key-1',
        memberId: 'member-1',
        gatewayId: 'new-api',
        issuanceId: 'iss-1',
        tokenName: 'employee',
        group: 'default',
        externalTokenId: '42',
        sealed: 'model:sk-employee-token',
        keyVersion: 1,
        state: 'VERIFIED',
        catalog: '[]',
        checkedAt: now,
        roleMap: null,
        leaseOwner: null,
        leaseUntil: null,
        fence: 0,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    const authenticate: MiddlewareHandler = async (context, next) => {
      context.set('auth', {
        user: { id: 'admin-1', username: 'admin' },
      } as never);
      await next();
    };
    const router = createPortalRouter({
      services: () => harness.services,
      authenticate: [authenticate],
      authorize: () => Promise.resolve(true),
    });
    const response = await router.request(
      '/memberResources/users/smartcore/E001/weknora/models',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({}),
      },
    );
    expect(response.status).toBe(200);
    expect(outbound).toEqual([
      {
        path: '/api/v1/admin/employees/models',
        body: {
          employee_no: 'E001',
          email: EMAIL,
          model_api_key: 'sk-employee-token',
        },
      },
    ]);
  });
});
