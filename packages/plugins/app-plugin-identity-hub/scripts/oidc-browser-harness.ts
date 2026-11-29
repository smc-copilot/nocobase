/**
 * Local OIDC browser acceptance harness (OIDC-010 / OIDC-011).
 *
 * Public origin defaults to http://app.superic.com:13100 (override with
 * OIDC_HARNESS_PUBLIC_ORIGIN). Bind defaults to 0.0.0.0.
 *
 * Does not modify Portal or Meeting. Never prints client secrets or tokens.
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { serve } from '@hono/node-server';
import { createDatabaseManager } from '@nocobase/db';
import { postgres } from '@nocobase/db-postgres';
import { Hono } from 'hono';

import { ApiError } from '@nocobase/app-server/router';

import { InMemoryOutboxPublisher } from '../server/outbox.js';
import { HubRuntime } from '../server/runtime.js';
import { createIdentityHubServices } from '../server/services/create.js';

const BIND_HOST = process.env.OIDC_HARNESS_BIND?.trim() || '0.0.0.0';
const PORT = Number(process.env.OIDC_HARNESS_PORT?.trim() || '13100');
const PUBLIC_ORIGIN = (
  process.env.OIDC_HARNESS_PUBLIC_ORIGIN?.trim() ||
  `http://app.superic.com:${PORT}`
).replace(/\/+$/u, '');
const REDIRECT_URI = `${PUBLIC_ORIGIN}/identityHub/oidcCallback`;
const LOCAL_URL = `${PUBLIC_ORIGIN}/`;
const PROVIDER_ID = 'casdoor-primary';
const ROOT = path.resolve(
  fileURLToPath(new URL('../../../..', import.meta.url)),
);
const RESULT_PATH = path.resolve(
  fileURLToPath(new URL('../.harness-last-oidc-result.json', import.meta.url)),
);

function loadEnvFile(file: string): void {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const i = trimmed.indexOf('=');
    if (i <= 0) continue;
    const key = trimmed.slice(0, i);
    const value = trimmed.slice(i + 1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable ${name}.`);
  }
  return value;
}

function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function htmlPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: light; font-family: "Segoe UI", system-ui, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f4f6f8; color: #1a1a1a; }
    main { width: min(36rem, calc(100vw - 2rem)); background: #fff; border: 1px solid #d8dee4; padding: 1.75rem; }
    h1 { font-size: 1.25rem; margin: 0 0 0.75rem; }
    p, li { line-height: 1.5; color: #334; }
    code { font-family: ui-monospace, Consolas, monospace; font-size: 0.9em; }
    .cta { display: inline-block; margin-top: 1rem; padding: 0.7rem 1.1rem; background: #0b5fff; color: #fff; text-decoration: none; border: 0; cursor: pointer; font: inherit; }
    .cta:hover { background: #0847c7; }
    .meta { margin-top: 1.25rem; font-size: 0.9rem; color: #556; }
    .ok { border-left: 4px solid #1a7f37; padding-left: 0.75rem; }
    .err { border-left: 4px solid #cf222e; padding-left: 0.75rem; }
    dl { display: grid; grid-template-columns: 10rem 1fr; gap: 0.35rem 0.75rem; }
    dt { color: #556; } dd { margin: 0; word-break: break-all; }
  </style>
</head>
<body>
  <main>${body}</main>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function clearDbOverrides(): void {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('DB_')) delete process.env[key];
  }
}

async function main(): Promise<void> {
  loadEnvFile(path.join(ROOT, '.env'));
  applyTestDatabaseEnv();
  clearDbOverrides();

  const endpoint = requireEnv('CASDOOR_ENDPOINT').replace(/\/+$/u, '');
  const clientId = requireEnv('CASDOOR_CLIENT_ID');
  requireEnv('CASDOOR_CLIENT_SECRET');

  const host = process.env.POSTGRES_HOST?.trim() || '192.168.99.164';
  const port = Number(process.env.POSTGRES_PORT?.trim() || '5432');
  const user = process.env.POSTGRES_USER?.trim() || 'postgres';
  const password = process.env.POSTGRES_PASSWORD?.trim() || '';
  if (!password) {
    throw new Error('POSTGRES_PASSWORD is required (from .env TEST DATABASE).');
  }
  const database =
    process.env.POSTGRES_DATABASE?.trim() || 'nocobase_identity_test';

  process.env.IDENTITY_HUB_OIDC_TX_SEED =
    process.env.IDENTITY_HUB_OIDC_TX_SEED?.trim() ||
    'identity-hub-oidc-browser-harness';

  const allowSubjects = splitList(
    process.env.CASDOOR_TEST_ALLOW_SUBJECTS ?? 'admin',
  );
  const allowEmails = splitList(process.env.CASDOOR_TEST_ALLOW_EMAILS);
  const allowEmailDomains = splitList(
    process.env.CASDOOR_TEST_ALLOW_EMAIL_DOMAINS,
  );

  const databaseManager = createDatabaseManager({
    connections: {
      main: postgres({
        host,
        port,
        username: user,
        password,
        database,
      }),
    },
  });

  const migrationsDir = fileURLToPath(
    new URL('../database/migrations', import.meta.url),
  );
  await databaseManager
    .createMigrator({
      sources: [
        {
          packageName: '@nocobase/app-plugin-identity-hub',
          directory: migrationsDir,
        },
      ],
    })
    .latest();

  const services = createIdentityHubServices(
    new HubRuntime(databaseManager, new InMemoryOutboxPublisher()),
  );

  try {
    await services.providers.get(PROVIDER_ID);
    await services.providers.update(PROVIDER_ID, {
      enabled: true,
      displayName: 'Casdoor OIDC',
      issuer: endpoint,
      discoveryUrl: `${endpoint}/.well-known/openid-configuration`,
      secretRef: 'env:CASDOOR_CLIENT_SECRET',
      endpoints: {
        clientId,
        redirectUri: REDIRECT_URI,
        scope: 'openid profile email',
        tokenEndpointAuthMethod: 'client_secret_basic',
      },
      admissionPolicy: {
        allowSubjects,
        ...(allowEmails.length > 0 ? { allowEmails } : {}),
        ...(allowEmailDomains.length > 0 ? { allowEmailDomains } : {}),
      },
    });
  } catch (error) {
    if (
      !(error instanceof ApiError) ||
      error.reason !== 'IDENTITY_HUB_PROVIDER_NOT_FOUND'
    ) {
      throw error;
    }
    await services.providers.create({
      providerId: PROVIDER_ID,
      providerType: 'oidc',
      displayName: 'Casdoor OIDC',
      enabled: true,
      issuer: endpoint,
      discoveryUrl: `${endpoint}/.well-known/openid-configuration`,
      secretRef: 'env:CASDOOR_CLIENT_SECRET',
      endpoints: {
        clientId,
        redirectUri: REDIRECT_URI,
        scope: 'openid profile email',
        tokenEndpointAuthMethod: 'client_secret_basic',
      },
      admissionPolicy: {
        allowSubjects,
        ...(allowEmails.length > 0 ? { allowEmails } : {}),
        ...(allowEmailDomains.length > 0 ? { allowEmailDomains } : {}),
      },
    });
  }

  const app = new Hono();

  app.get('/', (context) =>
    context.html(
      htmlPage(
        'Identity Hub OIDC browser test',
        `
        <h1>Identity Hub · Casdoor OIDC 浏览器验收</h1>
        <p>入口域名：<code>${escapeHtml(PUBLIC_ORIGIN)}</code>。点下面按钮会跳到 Casdoor 登录。回调地址必须已在 Casdoor Application 中精确登记：</p>
        <p><code>${escapeHtml(REDIRECT_URI)}</code></p>
        <p class="meta">Admission allowSubjects: <code>${escapeHtml(allowSubjects.join(', ') || '(none)')}</code>
        ${allowEmails.length ? ` · allowEmails: <code>${escapeHtml(allowEmails.join(', '))}</code>` : ''}
        ${allowEmailDomains.length ? ` · allowEmailDomains: <code>${escapeHtml(allowEmailDomains.join(', '))}</code>` : ''}
        </p>
        <p class="meta">Postgres <code>${escapeHtml(host)}:${port}/${escapeHtml(database)}</code> · Provider <code>${PROVIDER_ID}</code></p>
        <form method="get" action="/start">
          <button class="cta" type="submit">用 Casdoor 登录</button>
        </form>
        `,
      ),
    ),
  );

  app.get('/start', async (context) => {
    const started = await services.oidcFlow.start(PROVIDER_ID, {
      actorId: 'oidc-browser-harness',
    });
    return context.redirect(started.authorizationUrl, 302);
  });

  app.get('/identityHub/oidcCallback', async (context) => {
    const code = context.req.query('code') ?? '';
    const state = context.req.query('state') ?? '';
    const error = context.req.query('error');
    if (error) {
      const description = context.req.query('error_description') ?? '';
      return context.html(
        htmlPage(
          'OIDC callback error',
          `<div class="err"><h1>Casdoor 返回错误</h1><p><code>${escapeHtml(error)}</code> ${escapeHtml(description)}</p><p><a href="/">返回</a></p></div>`,
        ),
        400,
      );
    }
    try {
      const result = await services.oidcFlow.callback(
        PROVIDER_ID,
        { code, state },
        { actorId: 'oidc-browser-harness' },
      );
      const payload = {
        at: new Date().toISOString(),
        oidc010: 'PASS',
        oidc011: 'PASS',
        providerId: result.providerId,
        personId: result.personId,
        firstLogin: result.firstLogin,
        repeatLogin: !result.firstLogin,
        issuerFingerprint: result.issuerFingerprint,
        subjectFingerprint: result.subjectFingerprint,
      };
      writeFileSync(
        RESULT_PATH,
        `${JSON.stringify(payload, null, 2)}\n`,
        'utf8',
      );
      return context.html(
        htmlPage(
          'OIDC login ok',
          `<div class="ok">
            <h1>登录成功（OIDC-010 / OIDC-011）</h1>
            <dl>
              <dt>providerId</dt><dd><code>${escapeHtml(result.providerId)}</code></dd>
              <dt>personId</dt><dd><code>${escapeHtml(result.personId)}</code></dd>
              <dt>firstLogin</dt><dd>${result.firstLogin ? 'true' : 'false'}</dd>
              <dt>repeatLogin</dt><dd>${result.firstLogin ? 'false' : 'true'}</dd>
              <dt>issuer fingerprint</dt><dd><code>${escapeHtml(result.issuerFingerprint)}</code></dd>
              <dt>subject fingerprint</dt><dd><code>${escapeHtml(result.subjectFingerprint)}</code></dd>
            </dl>
            <p class="meta">未展示 Token / Secret。结果已写入 <code>.harness-last-oidc-result.json</code>。</p>
            <p><a href="/">再测一次</a></p>
          </div>`,
        ),
      );
    } catch (err) {
      const reason =
        err instanceof ApiError
          ? err.reason
          : err instanceof Error
            ? err.message
            : String(err);
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unknown error';
      writeFileSync(
        RESULT_PATH,
        `${JSON.stringify(
          {
            at: new Date().toISOString(),
            oidc010: 'FAIL',
            oidc011: 'FAIL',
            reason,
            message,
          },
          null,
          2,
        )}\n`,
        'utf8',
      );
      return context.html(
        htmlPage(
          'OIDC callback failed',
          `<div class="err">
            <h1>回调失败</h1>
            <p><code>${escapeHtml(reason)}</code></p>
            <p>${escapeHtml(message)}</p>
            <p><a href="/">返回</a></p>
          </div>`,
        ),
        400,
      );
    }
  });

  app.get('/healthz', (context) =>
    context.json({
      ok: true,
      providerId: PROVIDER_ID,
      redirectUri: REDIRECT_URI,
    }),
  );

  mkdirSync(path.dirname(RESULT_PATH), { recursive: true });

  serve(
    {
      fetch: app.fetch,
      hostname: BIND_HOST,
      port: PORT,
      createServer,
    },
    (info) => {
      console.log(`Local: ${LOCAL_URL}`);
      console.log(`Listen: http://${BIND_HOST}:${info.port}/`);
      console.log(`Callback (register in Casdoor): ${REDIRECT_URI}`);
      console.log(
        `Postgres: ${host}:${port}/${database} · allowSubjects=${allowSubjects.join(',')}`,
      );
    },
  );
}

/** Prefer the root .env TEST DATABASE block for Postgres credentials. */
function applyTestDatabaseEnv(): void {
  try {
    const lines = readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/u);
    let inTest = false;
    for (const line of lines) {
      if (line.includes('TEST DATABASE')) {
        inTest = true;
        continue;
      }
      if (inTest && line.startsWith('######')) break;
      if (!inTest) continue;
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const i = trimmed.indexOf('=');
      if (i <= 0) continue;
      const key = trimmed.slice(0, i);
      const value = trimmed.slice(i + 1);
      if (key === 'DB_HOST') process.env.POSTGRES_HOST = value;
      if (key === 'DB_PORT') process.env.POSTGRES_PORT = value;
      if (key === 'DB_USER' || key === 'DB_USERNAME') {
        process.env.POSTGRES_USER = value;
      }
      if (key === 'DB_PASSWORD') process.env.POSTGRES_PASSWORD = value;
    }
  } catch {
    // Caller may still provide POSTGRES_* explicitly.
  }
  if (!process.env.POSTGRES_DATABASE) {
    process.env.POSTGRES_DATABASE = 'nocobase_identity_test';
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
