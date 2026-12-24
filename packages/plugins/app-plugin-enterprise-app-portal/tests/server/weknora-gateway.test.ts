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

const SESSION_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const OWN_BASE = {
  id: 'kb-example-01',
  name: 'Personal docs',
  type: 'document',
  source: 'own',
  writable: true,
};

function casdoorUsers(users: Array<Record<string, unknown>>): Response {
  return json({ status: 'ok', data: users, data2: users.length });
}

function employeeUser(
  name: string,
  extras: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: extras.id ?? `casdoor-uid-${name.toLowerCase()}`,
    owner: 'smartcore',
    name,
    displayName: name,
    email: extras.email ?? `${name}@Example.org`,
    employeeNo: extras.employeeNo ?? name,
    isForbidden: false,
    isDeleted: false,
    ...extras,
  };
}

function rpc(id: number, result: unknown): Response {
  return json({ jsonrpc: '2.0', id, result });
}

describe('weknora gateway knowledge bases', () => {
  const opened: PortalHarness[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((item) => item.close()));
  });

  async function seedReady(harness: PortalHarness): Promise<void> {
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
      .query.insertInto('enterprisePortalWeKnoraGatewayBindings')
      .values({
        id: 'bind-1',
        memberId: 'member-1',
        gatewayScope: 'https://gateway.test',
        subjectIdAtBind: SUBJECT,
        employeeNoAtBind: 'E001',
        emailAtBind: EMAIL,
        userState: 'USER_READY',
        sealedBusinessKey: `biz:${BUSINESS_KEY}`,
        businessKeyVersion: 1,
        userRequestId: 'req-ensure',
        userConfirmedAt: now,
        modelState: 'MODELS_READY',
        confirmedDefaults: 4,
        libraryReady: true,
        sourceKeyId: 'key-1',
        sourceKeyStamp: 'stamp',
        modelRequestId: 'req-models',
        modelsConfirmedAt: now,
        lastAction: 'models',
        lastResult: 'CONFIRMED',
        reason: null,
        lastRequestId: 'req-models',
        pendingInputStamp: null,
        leaseOwner: null,
        leaseUntil: null,
        fence: 1,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
  }

  function mcpFetch(options: {
    readonly users?: Array<Record<string, unknown>>;
    readonly onMcp?: (input: {
      method: string;
      url: URL;
      headers: Headers;
      body: Record<string, unknown> | null;
    }) => Response | Promise<Response>;
    readonly calls: Array<{
      method: string;
      path: string;
      search: string;
      authorization: string | null;
      session: string | null;
      rpc: Record<string, unknown> | null;
    }>;
  }): typeof fetch {
    return async (input, init) => {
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
        return casdoorUsers(
          options.users ?? [
            employeeUser('E001', { id: SUBJECT, email: EMAIL }),
          ],
        );
      }
      if (url.hostname === 'gateway.test' && url.pathname === '/mcp') {
        const headers = new Headers(init?.headers);
        const body =
          typeof init?.body === 'string' && init.body
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : null;
        options.calls.push({
          method: String(init?.method ?? 'GET'),
          path: url.pathname,
          search: url.search,
          authorization: headers.get('authorization'),
          session: headers.get('mcp-session-id'),
          rpc: body,
        });
        if (options.onMcp) {
          return options.onMcp({
            method: String(init?.method ?? 'GET'),
            url,
            headers,
            body,
          });
        }
        if (init?.method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        if (body?.method === 'initialize') {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: {
                protocolVersion: '2025-11-25',
                capabilities: { tools: { listChanged: false } },
                serverInfo: { name: 'weknora-gateway', version: '1' },
              },
            }),
            {
              status: 200,
              headers: {
                'content-type': 'application/json',
                'mcp-session-id': SESSION_ID,
                'x-request-id': 'mcp-init-01',
              },
            },
          );
        }
        if (body?.method === 'notifications/initialized') {
          return new Response(null, { status: 202 });
        }
        if (body?.method === 'tools/list') {
          return rpc(2, {
            tools: [{ name: 'list_knowledge_bases' }, { name: 'other_tool' }],
          });
        }
        if (body?.method === 'tools/call') {
          return rpc(3, {
            isError: false,
            structuredContent: {
              request_id: 'demo-list-01',
              code: 'OK',
              complete: true,
              scope: 'own',
              bases: [OWN_BASE],
            },
          });
        }
      }
      if (url.hostname === 'gateway.test') {
        throw new Error(`admin gateway must not be called: ${url.pathname}`);
      }
      return json({ status: 'ok', data: [] });
    };
  }

  async function openReadyHarness(
    fetchImpl: typeof fetch,
    extras: {
      readonly unsealBusinessKey?: (sealed: string) => string;
      readonly unseal?: (sealed: string) => string;
    } = {},
  ): Promise<PortalHarness> {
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
        unseal:
          extras.unseal ??
          (() => {
            throw new Error('model unseal must not run');
          }),
        unsealBusinessKey:
          'unsealBusinessKey' in extras
            ? extras.unsealBusinessKey
            : (sealed) => {
                if (!sealed.startsWith('biz:')) {
                  throw new Error('SECRET_UNAVAILABLE');
                }
                return sealed.slice('biz:'.length);
              },
      },
    );
    opened.push(harness);
    await seedReady(harness);
    return harness;
  }

  function routerFor(
    harness: PortalHarness,
    options: { signedIn?: boolean; preview?: boolean } = {},
  ) {
    const authenticate: MiddlewareHandler = async (context, next) => {
      if (options.signedIn === false) {
        await next();
        return;
      }
      context.set('auth', {
        user: { id: 'admin-1', username: 'admin' },
      } as never);
      await next();
    };
    return createPortalRouter({
      services: () => harness.services,
      authenticate: [authenticate],
      authorize: () => Promise.resolve(options.preview !== false),
    });
  }

  it('lists own bases without tools/list and verifies with one tools/list', async () => {
    const calls: Array<{
      method: string;
      path: string;
      search: string;
      authorization: string | null;
      session: string | null;
      rpc: Record<string, unknown> | null;
    }> = [];
    const harness = await openReadyHarness(mcpFetch({ calls }));
    const router = routerFor(harness);
    const listed = await router.request(
      '/memberResources/users/smartcore/E001/weknora/knowledgeBases',
    );
    const listBody = (await listed.json()) as {
      data?: { code?: string; verification?: unknown; bases?: unknown[] };
    };
    expect(listed.status).toBe(200);
    expect(listed.headers.get('cache-control')).toBe('no-store');
    expect(listBody.data?.code).toBe('OK');
    expect(listBody.data?.verification).toBeUndefined();
    expect(listBody.data?.bases).toEqual([OWN_BASE]);
    expect(calls.map((call) => call.rpc?.method ?? call.method)).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/call',
      'DELETE',
    ]);
    calls.length = 0;
    const verified = await router.request(
      '/memberResources/users/smartcore/E001/weknora/knowledgeBases?verify=1',
    );
    const verifyBody = (await verified.json()) as {
      data?: {
        verification?: { status?: string; stage?: string };
        bases?: unknown[];
      };
    };
    expect(verified.status).toBe(200);
    expect(verifyBody.data?.verification).toMatchObject({
      status: 'PASSED',
      stage: 'LIST_BASES',
    });
    expect(calls.map((call) => call.rpc?.method ?? call.method)).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/list',
      'tools/call',
      'DELETE',
    ]);
    expect(calls.every((call) => call.search === '')).toBe(true);
    expect(
      calls.every((call) => call.authorization === `Bearer ${BUSINESS_KEY}`),
    ).toBe(true);
    expect(JSON.stringify(verifyBody)).not.toContain(BUSINESS_KEY);
    expect(JSON.stringify(verifyBody)).not.toContain(SESSION_ID);
    expect(JSON.stringify(verifyBody)).not.toContain('gw-admin-key');
  });

  it('treats an empty own list as passed and a partial list as incomplete', async () => {
    const calls: Array<{
      method: string;
      path: string;
      search: string;
      authorization: string | null;
      session: string | null;
      rpc: Record<string, unknown> | null;
    }> = [];
    const harness = await openReadyHarness(
      mcpFetch({
        calls,
        onMcp: ({ method, body }) => {
          if (method === 'DELETE') return new Response(null, { status: 204 });
          if (body?.method === 'initialize') {
            return new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                result: {
                  protocolVersion: '2025-11-25',
                  capabilities: { tools: {} },
                  serverInfo: { name: 'weknora-gateway', version: '1' },
                },
              }),
              {
                status: 200,
                headers: {
                  'content-type': 'application/json',
                  'mcp-session-id': SESSION_ID,
                },
              },
            );
          }
          if (body?.method === 'notifications/initialized') {
            return new Response(null, { status: 202 });
          }
          if (body?.method === 'tools/list') {
            return rpc(2, { tools: [{ name: 'list_knowledge_bases' }] });
          }
          return rpc(3, {
            isError: false,
            structuredContent: {
              request_id: 'empty-01',
              code: 'NO_AVAILABLE_KB',
              complete: true,
              scope: 'own',
              bases: [],
            },
          });
        },
      }),
    );
    const empty = await routerFor(harness).request(
      '/memberResources/users/smartcore/E001/weknora/knowledgeBases?verify=1',
    );
    expect(
      (
        (await empty.json()) as {
          data?: { verification?: { status?: string }; code?: string };
        }
      ).data,
    ).toMatchObject({
      code: 'NO_AVAILABLE_KB',
      verification: { status: 'PASSED' },
    });

    const partialHarness = await openReadyHarness(
      mcpFetch({
        calls: [],
        onMcp: ({ method, body }) => {
          if (method === 'DELETE') return new Response(null, { status: 204 });
          if (body?.method === 'initialize') {
            return new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                result: {
                  protocolVersion: '2025-11-25',
                  capabilities: { tools: {} },
                  serverInfo: { name: 'weknora-gateway', version: '1' },
                },
              }),
              {
                status: 200,
                headers: {
                  'content-type': 'application/json',
                  'mcp-session-id': SESSION_ID,
                },
              },
            );
          }
          if (body?.method === 'notifications/initialized') {
            return new Response(null, { status: 202 });
          }
          if (body?.method === 'tools/list') {
            return rpc(2, { tools: [{ name: 'list_knowledge_bases' }] });
          }
          return rpc(3, {
            isError: false,
            structuredContent: {
              request_id: 'partial-01',
              code: 'SCOPE_INCOMPLETE',
              complete: false,
              scope: 'own',
              bases: [OWN_BASE],
            },
          });
        },
      }),
    );
    const partial = await routerFor(partialHarness).request(
      '/memberResources/users/smartcore/E001/weknora/knowledgeBases?verify=1',
    );
    expect(((await partial.json()) as { data?: unknown }).data).toMatchObject({
      code: 'SCOPE_INCOMPLETE',
      complete: false,
      verification: { status: 'PARTIAL' },
    });
  });

  it('maps gateway 401 to HTTP 200 MCP_AUTH_REJECTED and keeps origin, session, and 404 distinct', async () => {
    async function verifyWith(
      onMcp: (input: {
        method: string;
        url: URL;
        headers: Headers;
        body: Record<string, unknown> | null;
      }) => Response,
    ) {
      const harness = await openReadyHarness(mcpFetch({ calls: [], onMcp }));
      return routerFor(harness).request(
        '/memberResources/users/smartcore/E001/weknora/knowledgeBases?verify=1',
      );
    }
    const unauthorized = await verifyWith(() =>
      json({ code: 'UNAUTHORIZED' }, 401),
    );
    expect(unauthorized.status).toBe(200);
    expect(
      ((await unauthorized.json()) as { data?: unknown }).data,
    ).toMatchObject({
      code: 'MCP_AUTH_REJECTED',
      complete: false,
      verification: { status: 'FAILED', stage: 'INITIALIZE' },
    });
    const origin = await verifyWith(() => json({ code: 'ORIGIN' }, 403));
    expect(
      ((await origin.json()) as { data?: { code?: string } }).data?.code,
    ).toBe('MCP_ORIGIN_REJECTED');
    const missing = await verifyWith(() => json({ code: 'NOT_FOUND' }, 404));
    expect(
      ((await missing.json()) as { data?: { code?: string } }).data?.code,
    ).toBe('MCP_ENDPOINT_NOT_FOUND');
    const session = await verifyWith(({ body, method }) => {
      if (body?.method === 'initialize') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: {
              protocolVersion: '2025-11-25',
              capabilities: { tools: {} },
              serverInfo: { name: 'weknora-gateway', version: '1' },
            },
          }),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'mcp-session-id': SESSION_ID,
            },
          },
        );
      }
      if (method === 'DELETE') return new Response(null, { status: 204 });
      return json({ code: 'SESSION_INVALID' }, 404);
    });
    expect(
      ((await session.json()) as { data?: { code?: string } }).data?.code,
    ).toBe('MCP_SESSION_INVALID');
  });

  it('rejects invalid query, missing preview, missing unsealer, and does not insert members', async () => {
    const calls: Array<{
      method: string;
      path: string;
      search: string;
      authorization: string | null;
      session: string | null;
      rpc: Record<string, unknown> | null;
    }> = [];
    const harness = await openReadyHarness(mcpFetch({ calls }));
    const router = routerFor(harness);
    expect(
      (
        await router.request(
          '/memberResources/users/smartcore/E001/weknora/knowledgeBases?verify=0',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await router.request(
          '/memberResources/users/smartcore/E001/weknora/knowledgeBases?scope=own',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await router.request(
          '/memberResources/users/smartcore/E001/weknora/knowledgeBases?verify=1&verify=1',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await routerFor(harness, { signedIn: false }).request(
          '/memberResources/users/smartcore/E001/weknora/knowledgeBases',
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await routerFor(harness, { preview: false }).request(
          '/memberResources/users/smartcore/E001/weknora/knowledgeBases',
        )
      ).status,
    ).toBe(403);

    const isolated = await openReadyHarness(mcpFetch({ calls: [] }), {
      unsealBusinessKey: undefined,
      unseal: (sealed) => sealed,
    });
    const isolatedBody = (await (
      await routerFor(isolated).request(
        '/memberResources/users/smartcore/E001/weknora/knowledgeBases?verify=1',
      )
    ).json()) as { data?: { code?: string } };
    expect(isolatedBody.data?.code).toBe('SECRET_UNAVAILABLE');

    const missing = await createPortalHarness(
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
        fetchImpl: mcpFetch({ calls: [] }),
        env: {
          CASDOOR_CLIENT_ID: 'portal-client',
          CASDOOR_CLIENT_SECRET: 'portal-secret',
          MEMBER_INIT_ENABLED: 'true',
          WK_GATEWAY_BASE_URL: 'https://gateway.test',
          WK_GATEWAY_API_KEY: 'gw-admin-key',
        },
        unsealBusinessKey: (sealed) => sealed,
      },
    );
    opened.push(missing);
    const missingBody = (await (
      await routerFor(missing).request(
        '/memberResources/users/smartcore/E001/weknora/knowledgeBases',
      )
    ).json()) as { data?: { code?: string } };
    expect(missingBody.data?.code).toBe('MEMBER_MISSING');
    const members = await missing.database
      .connection()
      .query.selectFrom('enterprisePortalMembers')
      .select('id')
      .execute();
    expect(members).toEqual([]);
  });

  it('rejects shared or mismatched list payloads and ignores DELETE failures', async () => {
    const harness = await openReadyHarness(
      mcpFetch({
        calls: [],
        onMcp: ({ method, body }) => {
          if (method === 'DELETE') return json({ code: 'INTERNAL' }, 503);
          if (body?.method === 'initialize') {
            return new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                result: {
                  protocolVersion: '2025-11-25',
                  capabilities: { tools: {} },
                  serverInfo: { name: 'weknora-gateway', version: '1' },
                },
              }),
              {
                status: 200,
                headers: {
                  'content-type': 'application/json',
                  'mcp-session-id': SESSION_ID,
                },
              },
            );
          }
          if (body?.method === 'notifications/initialized') {
            return new Response(null, { status: 202 });
          }
          return rpc(3, {
            isError: false,
            structuredContent: {
              request_id: 'shared-01',
              code: 'OK',
              complete: true,
              scope: 'own',
              bases: [{ ...OWN_BASE, source: 'shared', writable: false }],
            },
          });
        },
      }),
    );
    const shared = await routerFor(harness).request(
      '/memberResources/users/smartcore/E001/weknora/knowledgeBases',
    );
    const sharedBody = (await shared.json()) as {
      data?: { code?: string; bases?: unknown };
    };
    expect(shared.status).toBe(200);
    expect(sharedBody.data?.code).toBe('MCP_RESPONSE_INVALID');
    expect(sharedBody.data?.bases).toBeUndefined();

    const okHarness = await openReadyHarness(mcpFetch({ calls: [] }));
    const ok = await routerFor(okHarness).request(
      '/memberResources/users/smartcore/E001/weknora/knowledgeBases?verify=1',
    );
    expect(((await ok.json()) as { data?: { code?: string } }).data?.code).toBe(
      'OK',
    );
  });
});
