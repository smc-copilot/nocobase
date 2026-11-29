#!/usr/bin/env node
/**
 * Clean-install smoke for the enterprise apps.
 *
 * Docker runs Ubuntu 24.04 with Node 24 and pm2, plus a temporary postgres:16.
 * `@nocobase/app-installer@beta` installs `dist.tar.gz`. The database password is
 * passed with `--set-from-env` and is never written to the report.
 * app-installer refuses Windows (`PLATFORM_UNSUPPORTED`), so the installer runs
 * in the container. When Docker is missing, or when `--dry-run` is set, the
 * report records BLOCKED and the process exits 0.
 */

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { normalizeRequestedAppKey } from './lib/app-artifact.mjs';
import { AppCatalogError, resolveAppFromRepo } from './lib/app-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_APPS = ['identity-center', 'enterprise-portal', 'meeting'];
export const HEALTH_PATH = '/main/api/healthz';
export const INSTALLER_PACKAGE = '@nocobase/app-installer@beta';
export const RUNTIME_IMAGE = 'nocobase-install-smoke:node24';
export const POSTGRES_IMAGE = 'postgres:16';
export const REPORT_RELATIVE_PATH =
  'reports/enterprise-platform/app-build-report.md';
export const DB_PASSWORD_VARIABLE = 'INSTALL_SMOKE_DB_PASSWORD';

const CHECKS = ['AC-APP-03', 'AC-APP-04', 'AC-APP-06', 'AC-APP-07'];
const NOT_RUN = Object.fromEntries(CHECKS.map((check) => [check, 'NOT RUN']));

const REPACK_SCRIPT = `import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [source, target, builtAt, brokenFlag] = process.argv.slice(2);
const broken = brokenFlag === '1';
const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'install-smoke-repack-'));
try {
  const untar = spawnSync('tar', ['-xzf', source, '-C', tree], { stdio: 'inherit' });
  if (untar.status !== 0) process.exit(untar.status ?? 1);
  const manifestFile = path.join(tree, 'dist', 'package.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.nocobase = { ...(manifest.nocobase ?? {}), builtAt };
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\\n');
  if (broken) {
    const entry = path.join(tree, 'dist', 'server', 'standalone.js');
    const body = fs.readFileSync(entry, 'utf8');
    fs.writeFileSync(entry, "throw new Error('install-smoke: this release fails to start');\\n" + body);
  }
  const pack = spawnSync('tar', ['-czf', target, '-C', tree, 'config.example.yml', 'dist'], { stdio: 'inherit' });
  if (pack.status !== 0) process.exit(pack.status ?? 1);
} finally {
  fs.rmSync(tree, { recursive: true, force: true });
}
`;

export class InstallSmokeUsageError extends Error {
  /**
   * @param {string} message
   */
  constructor(message) {
    super(message);
    this.name = 'InstallSmokeUsageError';
    this.exitCode = 2;
  }
}

/**
 * @param {string} text
 * @param {string | string[] | undefined} secrets
 */
export function redactText(text, secrets) {
  let value = String(text ?? '');
  const list = Array.isArray(secrets) ? secrets : [secrets];
  for (const secret of list) {
    if (typeof secret === 'string' && secret.length > 0)
      value = value.split(secret).join('[redacted]');
  }
  return value;
}

/**
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  /** @type {{ apps: string[], appsSpecified: boolean, dryRun: boolean, fromTar?: string, reportPath?: string, keep: boolean, target: string, help: boolean }} */
  const options = {
    apps: [],
    appsSpecified: false,
    dryRun: false,
    keep: false,
    target: 'linux-x64',
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }
    if (arg === '--keep') {
      options.keep = true;
      continue;
    }
    if (
      arg === '--app' ||
      arg === '--from-tar' ||
      arg === '--report' ||
      arg === '--target'
    ) {
      const value = argv[index + 1];
      if (!value || value.startsWith('--'))
        throw new InstallSmokeUsageError(`Missing value for ${arg}.`);
      index += 1;
      if (arg === '--app') {
        options.apps.push(value);
        options.appsSpecified = true;
      } else if (arg === '--from-tar') options.fromTar = value;
      else if (arg === '--report') options.reportPath = value;
      else options.target = value;
      continue;
    }
    throw new InstallSmokeUsageError(`Unknown argument: ${arg}.`);
  }
  if (!options.target.trim())
    throw new InstallSmokeUsageError('--target must be non-empty.');
  if (options.apps.length === 0) options.apps = [...DEFAULT_APPS];
  if (options.fromTar && options.apps.length !== 1) {
    throw new InstallSmokeUsageError('--from-tar requires exactly one --app.');
  }
  options.reportPath = path.resolve(
    options.reportPath ?? path.join(ROOT, REPORT_RELATIVE_PATH),
  );
  if (options.fromTar) options.fromTar = path.resolve(options.fromTar);
  return options;
}

export function printHelp() {
  console.log(`Usage: node scripts/install-smoke.mjs [--app <key>]... [--dry-run] [--from-tar <dist.tar.gz>] [--report <path>] [--keep] [--target linux-x64]

Installs identity-center, enterprise-portal, and meeting from a deployment archive into Ubuntu 24.04 (Node 24 and pm2) with a temporary postgres:16 container. The installer is \`npx --yes ${INSTALLER_PACKAGE}\`. The database password is supplied with --set-from-env ${DB_PASSWORD_VARIABLE}. The probe is ${HEALTH_PATH} and expects ok === true.

A later repack of the same archive is upgraded. A repack whose server entry throws must roll back (installer exit 3) and leave health ok. Each app then rolls back on its own directory.

When the docker executable or daemon is unavailable, or when --dry-run is set, the report records BLOCKED and the process exits 0.

--from-tar requires one --app and is forwarded to scripts/build-app-artifact.mjs. --keep leaves the containers, network, and work directory in place.

Exit codes: 0 when no app is FAIL, 1 when any app is FAIL, 2 for usage errors and unknown app keys.
`);
}

/**
 * @param {string} appKey
 */
export function plannedSteps(appKey) {
  return [
    `node scripts/build-app-artifact.mjs --app ${appKey} --target linux-x64`,
    'docker network create <run>',
    `docker run -d --name <pg> --network <run> ${POSTGRES_IMAGE} with POSTGRES_USER, POSTGRES_DB, and POSTGRES_PASSWORD from an env file`,
    `docker build -t ${RUNTIME_IMAGE} FROM ubuntu:24.04 with the Node 24 linux tarball and global pm2`,
    `docker run -d --name <app> --network <run> -p 127.0.0.1:<port>:13000 ${RUNTIME_IMAGE}`,
    `npx --yes ${INSTALLER_PACKAGE} install /srv/nocobase/${appKey} --archive /archives/dist.tar.gz --base-path /main --dialect postgres --set database.connections.main.host=<pg> --set-from-env database.connections.main.password=${DB_PASSWORD_VARIABLE} --host 0.0.0.0 --port 13000 --json`,
    `Probe http://127.0.0.1:13000${HEALTH_PATH} inside the container and the published host port. Expect ok === true.`,
    'Repack the archive in the container with a later nocobase.builtAt and upgrade --yes --backup-done.',
    'Repack a release whose server entry throws, upgrade it, and expect installer exit 3 with health still ok (AC-APP-06).',
    `rollback --yes --no-restore --dir /srv/nocobase/${appKey}, then probe the other apps (AC-APP-07).`,
  ];
}

/**
 * @param {{ installDir: string, archive: string, pgHost: string, port?: number }} input
 */
export function installerInstallArgs(input) {
  const port = input.port ?? 13000;
  return [
    'install',
    input.installDir,
    '--archive',
    input.archive,
    '--origin',
    `http://127.0.0.1:${port}`,
    '--base-path',
    '/main',
    '--host',
    '0.0.0.0',
    '--port',
    String(port),
    '--dialect',
    'postgres',
    '--set',
    `database.connections.main.host=${input.pgHost}`,
    '--set',
    'database.connections.main.port=5432',
    '--set',
    'database.connections.main.database=nocobase',
    '--set',
    'database.connections.main.username=nocobase',
    '--set-from-env',
    `database.connections.main.password=${DB_PASSWORD_VARIABLE}`,
    '--name',
    `nocobase-${path.posix.basename(input.installDir)}`,
    '--health-timeout',
    '180',
    '--json',
  ];
}

/**
 * @param {{ installDir: string, archive: string }} input
 */
export function installerUpgradeArgs(input) {
  return [
    'upgrade',
    '--dir',
    input.installDir,
    '--archive',
    input.archive,
    '--yes',
    '--backup-done',
    '--health-timeout',
    '180',
    '--json',
  ];
}

/**
 * @param {{ installDir: string }} input
 */
export function installerRollbackArgs(input) {
  return [
    'rollback',
    '--dir',
    input.installDir,
    '--yes',
    '--no-restore',
    '--health-timeout',
    '180',
    '--json',
  ];
}

/**
 * @param {string[]} installerArgs
 * @param {string} registry
 */
export function npxInstallerArgv(installerArgs, registry) {
  return [
    'npx',
    '--yes',
    '--registry',
    registry,
    INSTALLER_PACKAGE,
    ...installerArgs,
  ];
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
export function installerRegistry(env = process.env) {
  const value = env.NOCOBASE_REGISTRY?.trim();
  if (value && /^https?:\/\//u.test(value)) return value.replace(/\/+$/u, '');
  return 'https://registry.npmjs.org';
}

/**
 * @param {{ status?: number | null, stdout?: string, stderr?: string, error?: NodeJS.ErrnoException | null }} result
 */
export function interpretDockerVersion(result) {
  if (result?.error?.code === 'ENOENT') {
    return {
      available: false,
      reason: 'The docker executable was not found on PATH.',
      client: '',
      server: '',
      arch: '',
    };
  }
  const stdout = String(result?.stdout ?? '').trim();
  const stderr = String(result?.stderr ?? '').trim();
  if ((result?.status ?? 1) !== 0) {
    return {
      available: false,
      reason:
        stderr ||
        stdout ||
        result?.error?.message ||
        `docker version exited ${result?.status ?? 1}.`,
      client: '',
      server: '',
      arch: '',
    };
  }
  const [client = '', server = '', arch = ''] = stdout
    .split('|')
    .map((part) => part.trim());
  if (!server) {
    return {
      available: false,
      reason:
        stderr ||
        'Docker client responded but the daemon did not report a server version.',
      client,
      server: '',
      arch,
    };
  }
  return {
    available: true,
    reason: '',
    client,
    server,
    arch: arch || 'amd64',
  };
}

/**
 * @param {NodeJS.ProcessEnv} env
 */
function dockerCommandFromEnv(env) {
  const override = env.INSTALL_SMOKE_DOCKER_BIN;
  if (!override) return ['docker'];
  if (/\.(?:mjs|cjs|js)$/iu.test(override)) return [process.execPath, override];
  return [override];
}

function windowsDockerCandidates() {
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  return [
    path.join(
      programFiles,
      'Docker',
      'Docker',
      'resources',
      'bin',
      'docker.exe',
    ),
    path.join(programFiles, 'Docker', 'Docker', 'docker.exe'),
  ];
}

/**
 * @param {string[]} argv
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, timeout?: number, input?: string, maxBuffer?: number }} [options]
 */
function capture(argv, options = {}) {
  const result = spawnSync(argv[0], argv.slice(1), {
    cwd: options.cwd ?? ROOT,
    encoding: 'utf8',
    windowsHide: true,
    env: options.env ?? process.env,
    timeout: options.timeout,
    maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024,
    input: options.input,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
    signal: result.signal,
  };
}

/**
 * @param {string[]} argv
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, timeout?: number }} [options]
 */
function inherit(argv, options = {}) {
  const result = spawnSync(argv[0], argv.slice(1), {
    cwd: options.cwd ?? ROOT,
    stdio: 'inherit',
    windowsHide: true,
    env: options.env ?? process.env,
    timeout: options.timeout,
  });
  return {
    status: result.status ?? 1,
    error: result.error,
    signal: result.signal,
    timedOut: result.error?.code === 'ETIMEDOUT',
  };
}

/**
 * @param {string[]} command
 */
function dockerRunner(command) {
  return {
    /**
     * @param {string[]} args
     * @param {{ timeout?: number, secret?: string }} [options]
     */
    capture(args, options = {}) {
      const result = capture([...command, ...args], {
        timeout: options.timeout,
      });
      return {
        ...result,
        stdout: redactText(result.stdout, options.secret),
        stderr: redactText(result.stderr, options.secret),
      };
    },
    /**
     * @param {string[]} args
     * @param {{ timeout?: number }} [options]
     */
    inherit(args, options = {}) {
      return inherit([...command, ...args], { timeout: options.timeout });
    },
  };
}

export function detectDocker(env = process.env) {
  const attempts = [];
  let command = dockerCommandFromEnv(env);
  const format = '{{.Client.Version}}|{{.Server.Version}}|{{.Server.Arch}}';
  attempts.push(command.join(' '));
  let result = capture([...command, 'version', '--format', format], {
    timeout: 20_000,
  });
  let interpreted = interpretDockerVersion(result);
  if (
    !interpreted.available &&
    result.error?.code === 'ENOENT' &&
    process.platform === 'win32' &&
    !env.INSTALL_SMOKE_DOCKER_BIN
  ) {
    for (const candidate of windowsDockerCandidates()) {
      attempts.push(candidate);
      if (!existsSync(candidate)) continue;
      command = [candidate];
      result = capture([...command, 'version', '--format', format], {
        timeout: 20_000,
      });
      interpreted = interpretDockerVersion(result);
      if (interpreted.available || result.error?.code !== 'ENOENT') break;
    }
  }
  return { ...interpreted, command, attempts };
}

/**
 * @param {string} appKey
 * @param {{ packageName?: string, path?: string }} [app]
 * @param {string} reason
 * @param {string[]} [notes]
 */
export function blockedResult(appKey, app, reason, notes = []) {
  return {
    appKey,
    packageName: app?.packageName ?? '',
    appPath: app?.path ?? '',
    status: 'BLOCKED',
    reason,
    checks: { ...NOT_RUN },
    steps: plannedSteps(appKey),
    notes,
    containerName: null,
    installOk: false,
  };
}

/**
 * @param {string | undefined} tarPath
 */
export function readArchiveManifest(tarPath) {
  if (!tarPath || !existsSync(tarPath)) return null;
  const result = capture(['tar', '-xOzf', tarPath, 'dist/package.json']);
  if (result.status !== 0 || !result.stdout.trim()) return null;
  try {
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
}

/**
 * @param {Record<string, unknown> | null} manifest
 */
export function archiveMountNote(manifest) {
  if (!manifest)
    return 'No local dist/package.json was read from a deployment archive.';
  const nocobase =
    /** @type {{ relocatable?: boolean, basePath?: string } | undefined} */ (
      /** @type {Record<string, unknown>} */ (manifest).nocobase
    );
  const relocatable = nocobase?.relocatable === true;
  const basePath = nocobase?.basePath ?? '(absent)';
  return `Archive dist/package.json records nocobase.relocatable=${String(relocatable)} and nocobase.basePath=${String(basePath)}.`;
}

export function basePathParagraphs() {
  return [
    'The app-installer skill (`.agents/skills/nocobase-app-installer/SKILL.md`) says `APP_BASE_PATH` is compiled into the client at build time, defaults to `/main` when unset, and cannot be changed afterwards by editing `app.env`.',
    'The application Dockerfiles (`packages/apps/app-identity-center/Dockerfile`, `packages/apps/app-enterprise-portal/Dockerfile`, and `packages/apps/app-meeting/Dockerfile`) say the client is not tied to a mount path. Their build stage refuses a `dist/` whose `nocobase.relocatable` is not true, and the runtime image sets `ENV APP_BASE_PATH=/main` so a container can override it with `-e APP_BASE_PATH=<path>`. That image starts `node dist/server/standalone.js` and does not run app-installer.',
    'Current `@nocobase/app-installer` accepts `--base-path` and writes `APP_BASE_PATH` into `app.env`. A release with `nocobase.relocatable === true` can be mounted at another path. A release built before relocatable builds still runs only at the compiled path (`BASE_PATH_MISMATCH` in `packages/tools/app-installer/src/lib/mount-path.ts`). When `APP_BASE_PATH` is unset, the installer treats the server default as `/main` (`packages/tools/app-installer/src/lib/env-file.ts`).',
    'This smoke probes `/main/api/healthz` and passes `--base-path /main` at install time. The skill text still describes the pre-relocatable client. The Dockerfiles and the current installer agree for a relocatable archive: the mount path is chosen when the process starts, and `/main` is the default.',
  ];
}

/**
 * @param {string} value
 * @param {number} [limit]
 */
function clip(value, limit = 1200) {
  const text = String(value ?? '').trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}…`;
}

/**
 * @param {{
 *   generatedAt: string,
 *   branch: string,
 *   sha: string,
 *   command: string,
 *   docker: { available: boolean, client?: string, server?: string, arch?: string, reason?: string, attempts?: string[] },
 *   dryRun: boolean,
 *   results: Array<{ appKey: string, packageName?: string, appPath?: string, status: string, reason: string, checks: Record<string, string>, steps: string[], notes: string[] }>,
 *   secrets?: string[],
 *   kept?: string[],
 * }} model
 */
export function renderReport(model) {
  const secrets = model.secrets ?? [];
  const lines = [
    '# Enterprise Platform app install smoke',
    '',
    `Generated: ${model.generatedAt}. Branch \`${model.branch}\`. HEAD at generation time \`${model.sha}\`. This SHA is the parent of the commit that adds the report when the report is committed immediately after it is written.`,
    '',
    `Command: \`${model.command}\`.`,
    '',
    'An app result of PASS means the steps that ran did not fail. Read each AC column for coverage. NOT RUN was not executed. BLOCKED means Docker or `--dry-run` stopped the install before it started. This report does not treat BLOCKED as PASS.',
    '',
    '## Docker',
    '',
  ];
  if (model.docker.available) {
    lines.push(
      `Docker is available. Client ${model.docker.client || '(unknown)'}, server ${model.docker.server || '(unknown)'}, server arch ${model.docker.arch || '(unknown)'}.`,
    );
  } else {
    lines.push(
      `Docker is unavailable. ${model.docker.reason || 'docker version failed.'}`,
    );
  }
  if (model.docker.attempts?.length) {
    lines.push('');
    lines.push(
      `Version command attempts: ${model.docker.attempts.map((attempt) => `\`${attempt}\``).join(', ')}.`,
    );
  }
  if (model.dryRun) {
    lines.push('');
    lines.push(
      '`--dry-run` was set. The script detected Docker and did not build an artifact, start a container, install, upgrade, or roll back.',
    );
  }
  lines.push(
    '',
    'app-installer does not run on Windows (`PLATFORM_UNSUPPORTED` in `packages/tools/app-installer/src/lib/prechecks.ts`) because the release switch uses symbolic links. This smoke runs the installer inside the Ubuntu container.',
    '',
    '## APP_BASE_PATH',
    '',
  );
  for (const paragraph of basePathParagraphs()) {
    lines.push(paragraph, '');
  }
  lines.push(
    '## Acceptance',
    '',
    'AC-APP-03: a clean Ubuntu host installs and starts from the artifact plus environment configuration. AC-APP-04: `/main/api/healthz` returns `ok === true`, and the install or upgrade document identifies the release and migrations. AC-APP-06: a failed upgrade leaves the previous healthy release running (installer exit 3). AC-APP-07: rollback uses only that app directory, and any other app that was healthy is still healthy afterwards.',
    '',
    '| App | Package | Result | AC-APP-03 | AC-APP-04 | AC-APP-06 | AC-APP-07 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const result of model.results) {
    lines.push(
      `| ${result.appKey} | ${result.packageName || ''} | ${result.status} | ${result.checks['AC-APP-03']} | ${result.checks['AC-APP-04']} | ${result.checks['AC-APP-06']} | ${result.checks['AC-APP-07']} |`,
    );
  }
  lines.push('');
  for (const result of model.results) {
    lines.push(`## ${result.appKey}`, '');
    lines.push(
      `Result: ${result.status}. Package \`${result.packageName || '(unresolved)'}\`${result.appPath ? ` at \`${result.appPath}\`` : ''}.`,
      '',
      result.reason,
      '',
      'Steps:',
      '',
    );
    for (const step of result.steps) lines.push(`- ${step}`);
    lines.push('');
    if (result.notes.length > 0) {
      lines.push('Notes:', '');
      for (const note of result.notes) lines.push(note, '');
    }
  }
  lines.push(
    '## Summary',
    '',
    `Overall: ${overallLabel(model.results)}. Exit ${exitStatus(model.results)}.`,
  );
  if (model.kept?.length) {
    lines.push(
      '',
      `\`--keep\` left these Docker names in place: ${model.kept.join(', ')}.`,
    );
  }
  lines.push('');
  return redactText(`${lines.join('\n')}\n`, secrets);
}

/**
 * @param {Array<{ status: string }>} results
 */
export function overallLabel(results) {
  if (results.length === 0) return 'BLOCKED';
  if (results.every((result) => result.status === 'BLOCKED')) return 'BLOCKED';
  if (results.some((result) => result.status === 'FAIL')) return 'FAIL';
  if (results.every((result) => result.status === 'PASS')) return 'PASS';
  return 'MIXED';
}

/**
 * @param {Array<{ status: string }>} results
 */
export function exitStatus(results) {
  return results.some((result) => result.status === 'FAIL') ? 1 : 0;
}

/**
 * @param {{ appsSpecified: boolean, apps: string[], dryRun: boolean, keep: boolean, fromTar?: string, target: string }} options
 */
function commandLine(options) {
  const parts = ['node scripts/install-smoke.mjs'];
  if (options.dryRun) parts.push('--dry-run');
  if (options.keep) parts.push('--keep');
  if (options.target !== 'linux-x64') parts.push('--target', options.target);
  if (options.appsSpecified) {
    for (const app of options.apps) parts.push('--app', app);
  }
  if (options.fromTar) parts.push('--from-tar', options.fromTar);
  return parts.join(' ');
}

function gitValue(args) {
  const result = capture(['git', ...args]);
  return result.status === 0 && result.stdout.trim()
    ? result.stdout.trim()
    : 'unknown';
}

/**
 * @param {string} file
 * @param {string} text
 */
function writeReportFile(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * @param {string[]} keys
 */
async function loadApps(keys) {
  /** @type {Array<{ appKey: string, packageName: string, path: string }>} */
  const apps = [];
  const seen = new Set();
  for (const key of keys) {
    const normalized = normalizeRequestedAppKey(key);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    apps.push(await resolveAppFromRepo(ROOT, normalized));
  }
  return apps;
}

function buildEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('DB_') ||
      key === 'PROXY_TARGET_URL' ||
      key === 'DEBUG'
    ) {
      delete env[key];
    }
  }
  return env;
}

/**
 * @param {string} name
 * @param {number} fallback
 */
function timeoutMs(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * @param {{ appKey: string, packageName: string, path: string }} app
 */
function publishedTar(app) {
  const appRoot = path.join(ROOT, app.path);
  const packageJson = JSON.parse(
    readFileSync(path.join(appRoot, 'package.json'), 'utf8'),
  );
  const published = path.join(
    appRoot,
    'storage',
    'artifacts',
    app.appKey,
    String(packageJson.version),
    'dist.tar.gz',
  );
  if (existsSync(published)) return published;
  const exported = path.join(appRoot, 'storage', 'exports', 'dist.tar.gz');
  if (existsSync(exported)) return exported;
  return null;
}

function existingExportTar(appPath) {
  const exported = path.join(
    ROOT,
    appPath,
    'storage',
    'exports',
    'dist.tar.gz',
  );
  return existsSync(exported) ? exported : null;
}

/**
 * @param {string} nodeVersion
 * @param {string} nodeArch
 */
function runtimeDockerfile(nodeVersion, nodeArch) {
  return `FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
ARG NODE_VERSION=${nodeVersion}
ARG NODE_ARCH=${nodeArch}
RUN apt-get update \\
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils \\
 && curl -fsSL "https://nodejs.org/dist/v\${NODE_VERSION}/node-v\${NODE_VERSION}-linux-\${NODE_ARCH}.tar.xz" -o /tmp/node.tar.xz \\
 && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 \\
 && rm /tmp/node.tar.xz \\
 && npm install -g pm2 \\
 && node --version \\
 && pm2 --version \\
 && rm -rf /var/lib/apt/lists/* /root/.npm
CMD ["sleep", "infinity"]
`;
}

/**
 * @param {typeof fetch} [fetchImpl]
 */
export async function resolveNode24Version(fetchImpl = globalThis.fetch) {
  const fromEnv = process.env.INSTALL_SMOKE_NODE_VERSION?.trim();
  if (fromEnv) return fromEnv.replace(/^v/u, '');
  const response = await fetchImpl('https://nodejs.org/dist/index.json');
  if (!response.ok) {
    throw new Error(
      `Node release index returned HTTP ${response.status}. Set INSTALL_SMOKE_NODE_VERSION to a 24.x release.`,
    );
  }
  const releases = await response.json();
  const match = releases.find(
    (release) =>
      release &&
      typeof release.version === 'string' &&
      /^v24\.\d+\.\d+$/u.test(release.version),
  );
  if (!match) {
    throw new Error(
      'https://nodejs.org/dist/index.json did not list a Node 24 release. Set INSTALL_SMOKE_NODE_VERSION.',
    );
  }
  return match.version.slice(1);
}

function nodeArchOf(dockerArch) {
  if (dockerArch === 'arm64' || dockerArch === 'aarch64') return 'arm64';
  if (dockerArch === 'amd64' || dockerArch === 'x86_64' || !dockerArch)
    return 'x64';
  throw new Error(
    `Docker server architecture ${dockerArch} has no Node tarball mapping in this smoke.`,
  );
}

/**
 * @param {ReturnType<typeof dockerRunner>} docker
 * @param {{ arch?: string }} dockerInfo
 */
async function ensureRuntimeImage(docker, dockerInfo) {
  const inspect = docker.capture(['image', 'inspect', RUNTIME_IMAGE], {
    timeout: 30_000,
  });
  if (inspect.status === 0 && process.env.INSTALL_SMOKE_REBUILD_IMAGE !== '1') {
    console.log(`Reusing image ${RUNTIME_IMAGE}`);
    return;
  }
  const nodeVersion = await resolveNode24Version();
  const nodeArch = nodeArchOf(dockerInfo.arch);
  const directory = mkdtempSync(path.join(tmpdir(), 'install-smoke-image-'));
  try {
    writeFileSync(
      path.join(directory, 'Dockerfile'),
      runtimeDockerfile(nodeVersion, nodeArch),
    );
    console.log(
      `Building ${RUNTIME_IMAGE} from ubuntu:24.04 with Node ${nodeVersion} linux-${nodeArch}`,
    );
    const built = docker.inherit(['build', '-t', RUNTIME_IMAGE, directory], {
      timeout: timeoutMs('INSTALL_SMOKE_IMAGE_TIMEOUT_MS', 20 * 60 * 1000),
    });
    if (built.timedOut)
      throw new Error(`docker build of ${RUNTIME_IMAGE} timed out.`);
    if (built.status !== 0) {
      throw new Error(
        `docker build of ${RUNTIME_IMAGE} exited ${built.status}.`,
      );
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * @param {string[]} argv
 * @param {{ timeout?: number, secret?: string }} [options]
 */
function runStreaming(argv, options = {}) {
  const secret = options.secret;
  return new Promise((resolve) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd: ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const timeoutHandle = options.timeout
      ? setTimeout(() => {
          timedOut = true;
          child.kill();
        }, options.timeout)
      : null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timeoutHandle) clearTimeout(timeoutHandle);
      resolve(value);
    };
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk) => {
      const text = redactText(chunk, secret);
      stderr += text;
      process.stderr.write(text);
    });
    child.on('error', (error) => {
      finish({
        status: 1,
        stdout: redactText(stdout, secret),
        stderr,
        error,
        timedOut,
      });
    });
    child.on('close', (status) => {
      const out = redactText(stdout, secret);
      if (out) process.stdout.write(out.endsWith('\n') ? out : `${out}\n`);
      finish({
        status: timedOut ? 1 : (status ?? 1),
        stdout: out,
        stderr: timedOut ? `${stderr}\nTimed out.` : stderr,
        error: null,
        timedOut,
      });
    });
  });
}

/**
 * @param {string} stdout
 */
export function parseJsonDocument(stdout) {
  const text = String(stdout ?? '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

/**
 * @param {ReturnType<typeof dockerRunner>} docker
 * @param {string} container
 * @param {string} url
 * @param {string} [secret]
 */
async function probeUrl(docker, container, url, secret) {
  const expression = `fetch(process.argv[1],{signal:AbortSignal.timeout(8000)}).then(async (response)=>{const body=await response.json(); const payload={status:response.status,ok:response.ok===true&&body&&body.ok===true,body}; process.stdout.write(JSON.stringify(payload)); if(!payload.ok) process.exit(1);}).catch((error)=>{process.stderr.write(String(error&&error.message||error)); process.exit(1);})`;
  let last = { ok: false, detail: 'probe did not run' };
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const result = await runStreaming(
      [
        ...dockerCommandOf(docker),
        'exec',
        container,
        'node',
        '-e',
        expression,
        url,
      ],
      { timeout: 20_000, secret },
    );
    const document = parseJsonDocument(result.stdout);
    last = {
      ok:
        result.status === 0 &&
        document?.ok === true &&
        document?.body?.ok === true,
      detail: clip(result.stdout || result.stderr || `exit ${result.status}`),
    };
    if (last.ok) return last;
    await delay(2000);
  }
  return last;
}

/**
 * The runner closes over the docker binary. Streaming exec needs the same argv prefix.
 * @param {ReturnType<typeof dockerRunner>} docker
 */
function dockerCommandOf(docker) {
  return docker.command;
}

/**
 * @param {string[]} command
 */
function dockerRunnerWithCommand(command) {
  const runner = dockerRunner(command);
  runner.command = command;
  return runner;
}

/**
 * @param {string} hostPort
 */
async function probeHost(hostPort) {
  const url = `http://127.0.0.1:${hostPort}${HEALTH_PATH}`;
  let last = { ok: false, detail: 'host probe did not run', url };
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const body = await response.json();
      const ok = response.ok === true && body?.ok === true;
      last = {
        ok,
        url,
        detail: clip(JSON.stringify({ status: response.status, body })),
      };
      if (ok) return last;
    } catch (error) {
      last = {
        ok: false,
        url,
        detail: error instanceof Error ? error.message : String(error),
      };
    }
    await delay(2000);
  }
  return last;
}

function writeEnvFile(file, pairs) {
  writeFileSync(
    file,
    pairs.map(([key, value]) => `${key}=${value}\n`).join(''),
    { mode: 0o600 },
  );
}

/** Docker Desktop accepts a forward-slash host path on Windows. */
function dockerHostPath(file) {
  return file.replaceAll('\\', '/');
}

/**
 * @param {ReturnType<typeof dockerRunner>} docker
 * @param {string} name
 * @param {string} [secret]
 */
async function waitForPostgres(docker, name, secret) {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    const result = docker.capture(
      ['exec', name, 'pg_isready', '-U', 'nocobase', '-d', 'nocobase'],
      { timeout: 15_000, secret },
    );
    if (result.status === 0) return;
    await delay(2000);
  }
  throw new Error(`postgres container ${name} did not become ready.`);
}

/**
 * @param {{
 *   options: ReturnType<typeof parseArgs>,
 *   app: { appKey: string, packageName: string, path: string },
 *   index: number,
 *   docker: ReturnType<typeof dockerRunnerWithCommand>,
 *   network: string,
 *   runId: string,
 *   resources: { containers: string[], volumes: string[], workdirs: string[] },
 *   secrets: string[],
 * }} input
 */
async function installOne(input) {
  const { options, app, index, docker, network, runId, resources, secrets } =
    input;
  const result = blockedResult(app.appKey, app, '');
  result.status = 'FAIL';
  result.reason = 'Install did not finish.';
  result.notes = [];
  const secret = randomBytes(24).toString('base64url');
  secrets.push(secret);
  const pgName = `ispg${runId}${index}`;
  const appName = `isapp${runId}${index}`;
  const volume = `isvol${runId}${index}`;
  resources.containers.push(pgName, appName);
  resources.volumes.push(volume);
  try {
    const buildArgs = [
      process.execPath,
      path.join(ROOT, 'scripts', 'build-app-artifact.mjs'),
      '--app',
      app.appKey,
      '--target',
      options.target,
    ];
    if (options.fromTar) buildArgs.push('--from-tar', options.fromTar);
    console.log(`Building artifact for ${app.appKey}`);
    const built = inherit(buildArgs, {
      env: buildEnv(),
      timeout: timeoutMs('INSTALL_SMOKE_BUILD_TIMEOUT_MS', 45 * 60 * 1000),
    });
    if (built.timedOut || built.status !== 0) {
      result.checks['AC-APP-03'] = 'FAIL';
      result.reason = built.timedOut
        ? 'Artifact build timed out.'
        : `build-app-artifact.mjs exited ${built.status}.`;
      return { result, live: null };
    }
    const tarPath = publishedTar(app);
    if (!tarPath) {
      result.checks['AC-APP-03'] = 'FAIL';
      result.reason =
        'The artifact build finished and dist.tar.gz was not found.';
      return { result, live: null };
    }
    result.notes.push(archiveMountNote(readArchiveManifest(tarPath)));
    const work = mkdtempSync(path.join(tmpdir(), 'install-smoke-'));
    resources.workdirs.push(work);
    const archives = path.join(work, 'archives');
    const installRoot = path.join(work, 'root');
    mkdirSync(archives, { recursive: true });
    mkdirSync(installRoot, { recursive: true });
    copyFileSync(tarPath, path.join(archives, 'dist.tar.gz'));
    writeFileSync(path.join(archives, 'repack.mjs'), REPACK_SCRIPT);
    const pgEnv = path.join(work, 'pg.env');
    const appEnv = path.join(work, 'app.env');
    writeEnvFile(pgEnv, [
      ['POSTGRES_USER', 'nocobase'],
      ['POSTGRES_PASSWORD', secret],
      ['POSTGRES_DB', 'nocobase'],
    ]);
    writeEnvFile(appEnv, [[DB_PASSWORD_VARIABLE, secret]]);
    const volumeCreate = docker.capture(['volume', 'create', volume], {
      secret,
    });
    if (volumeCreate.status !== 0) {
      throw new Error(
        `docker volume create failed: ${clip(volumeCreate.stderr || volumeCreate.stdout)}`,
      );
    }
    const pgRun = docker.capture(
      [
        'run',
        '-d',
        '--name',
        pgName,
        '--network',
        network,
        '--env-file',
        dockerHostPath(pgEnv),
        '-v',
        `${volume}:/var/lib/postgresql/data`,
        POSTGRES_IMAGE,
      ],
      { secret },
    );
    if (pgRun.status !== 0) {
      throw new Error(
        `postgres container failed to start: ${clip(pgRun.stderr || pgRun.stdout)}`,
      );
    }
    await waitForPostgres(docker, pgName, secret);
    let hostPort = 23110 + index;
    let appRun = { status: 1, stderr: '', stdout: '' };
    for (let offset = 0; offset < 10; offset += 1) {
      hostPort = 23110 + index + offset;
      appRun = docker.capture(
        [
          'run',
          '-d',
          '--name',
          appName,
          '--network',
          network,
          '--env-file',
          dockerHostPath(appEnv),
          '-e',
          'PM2_HOME=/srv/nocobase/.pm2',
          '-e',
          'NPM_CONFIG_UPDATE_NOTIFIER=false',
          '-p',
          `127.0.0.1:${hostPort}:13000`,
          '-v',
          `${dockerHostPath(archives)}:/archives`,
          '-v',
          `${dockerHostPath(installRoot)}:/srv/nocobase`,
          RUNTIME_IMAGE,
        ],
        { secret },
      );
      if (appRun.status === 0) break;
      const busy = /port is already allocated|address already in use/iu.test(
        `${appRun.stderr}\n${appRun.stdout}`,
      );
      docker.capture(['rm', '-f', appName], { secret });
      if (!busy) break;
    }
    if (appRun.status !== 0) {
      throw new Error(
        `app container failed to start: ${clip(appRun.stderr || appRun.stdout)}`,
      );
    }
    const installDir = `/srv/nocobase/${app.appKey}`;
    const installArgs = npxInstallerArgv(
      installerInstallArgs({
        installDir,
        archive: '/archives/dist.tar.gz',
        pgHost: pgName,
        port: 13000,
      }),
      installerRegistry(),
    );
    result.notes.push(
      `Installer argv: docker exec ${appName} ${installArgs.join(' ')}`,
    );
    result.notes.push(
      `Published probe: http://127.0.0.1:${hostPort}${HEALTH_PATH}. Password variable: ${DB_PASSWORD_VARIABLE}.`,
    );
    const installed = await runStreaming(
      [...docker.command, 'exec', appName, ...installArgs],
      {
        timeout: timeoutMs('INSTALL_SMOKE_INSTALL_TIMEOUT_MS', 20 * 60 * 1000),
        secret,
      },
    );
    const document = parseJsonDocument(installed.stdout);
    result.notes.push(
      `Install exit ${installed.status}. ${clip(document?.error?.message || installed.stderr || installed.stdout)}`,
    );
    if (document?.ok !== true || !document.result?.releaseId) {
      result.checks['AC-APP-03'] = 'FAIL';
      result.reason =
        document?.error?.message ||
        `app-installer install exited ${installed.status}.`;
      return { result, live: null };
    }
    const inside = await probeUrl(
      docker,
      appName,
      `http://127.0.0.1:13000${HEALTH_PATH}`,
      secret,
    );
    const host = await probeHost(String(hostPort));
    result.notes.push(`Container probe: ${inside.detail}`);
    result.notes.push(`Host probe: ${host.detail}`);
    result.checks['AC-APP-03'] = 'PASS';
    result.notes.push(`Release ${document.result.releaseId}.`);
    if (inside.ok && host.ok) {
      result.checks['AC-APP-04'] = 'PASS';
      result.status = 'PASS';
      result.reason =
        'Install succeeded and /main/api/healthz returned ok true.';
    } else {
      result.checks['AC-APP-04'] = 'FAIL';
      result.status = 'FAIL';
      result.reason =
        'The installer reported success and the health probe did not return ok true.';
      return { result, live: null };
    }
    return {
      result,
      live: {
        result,
        appName,
        pgName,
        installDir,
        secret,
        hostPort,
      },
    };
  } catch (error) {
    result.checks['AC-APP-03'] = 'FAIL';
    result.status = 'FAIL';
    result.reason = error instanceof Error ? error.message : String(error);
    return { result, live: null };
  }
}

/**
 * @param {ReturnType<typeof dockerRunnerWithCommand>} docker
 * @param {string} container
 * @param {string} source
 * @param {string} target
 * @param {string} builtAt
 * @param {boolean} broken
 * @param {string} secret
 */
async function repack(
  docker,
  container,
  source,
  target,
  builtAt,
  broken,
  secret,
) {
  const result = await runStreaming(
    [
      ...docker.command,
      'exec',
      container,
      'node',
      '/archives/repack.mjs',
      source,
      target,
      builtAt,
      broken ? '1' : '0',
    ],
    { timeout: 10 * 60 * 1000, secret },
  );
  if (result.status !== 0) {
    throw new Error(
      `Repack of ${target} failed: ${clip(result.stderr || result.stdout)}`,
    );
  }
}

/**
 * @param {{
 *   live: { result: { checks: Record<string, string>, notes: string[], status: string, reason: string, appKey: string }, appName: string, installDir: string, secret: string },
 *   installed: Array<{ result: { appKey: string, installOk?: boolean }, appName: string, secret: string }>,
 *   docker: ReturnType<typeof dockerRunnerWithCommand>,
 * }} input
 */
async function upgradeAndRollback(input) {
  const { live, installed, docker } = input;
  const { result, appName, installDir, secret } = live;
  try {
    const upgradeBuiltAt = new Date(Date.now() + 60_000).toISOString();
    await repack(
      docker,
      appName,
      '/archives/dist.tar.gz',
      '/archives/upgrade.tar.gz',
      upgradeBuiltAt,
      false,
      secret,
    );
    const upgrade = await runStreaming(
      [
        ...docker.command,
        'exec',
        appName,
        ...npxInstallerArgv(
          installerUpgradeArgs({
            installDir,
            archive: '/archives/upgrade.tar.gz',
          }),
          installerRegistry(),
        ),
      ],
      {
        timeout: timeoutMs('INSTALL_SMOKE_INSTALL_TIMEOUT_MS', 20 * 60 * 1000),
        secret,
      },
    );
    const upgradeDoc = parseJsonDocument(upgrade.stdout);
    result.notes.push(
      `Upgrade exit ${upgrade.status}. migrations=${String(upgradeDoc?.result?.migrations ?? '(absent)')}. ${clip(upgradeDoc?.error?.message || '')}`,
    );
    if (upgrade.status !== 0 || upgradeDoc?.ok !== true) {
      result.checks['AC-APP-06'] = 'NOT RUN';
      result.checks['AC-APP-07'] = 'NOT RUN';
      result.status = 'FAIL';
      result.reason =
        upgradeDoc?.error?.message ||
        `Upgrade to the second archive exited ${upgrade.status}.`;
      return;
    }
    const brokenAt = new Date(Date.now() + 120_000).toISOString();
    await repack(
      docker,
      appName,
      '/archives/dist.tar.gz',
      '/archives/broken.tar.gz',
      brokenAt,
      true,
      secret,
    );
    const broken = await runStreaming(
      [
        ...docker.command,
        'exec',
        appName,
        ...npxInstallerArgv(
          installerUpgradeArgs({
            installDir,
            archive: '/archives/broken.tar.gz',
          }),
          installerRegistry(),
        ),
      ],
      {
        timeout: timeoutMs('INSTALL_SMOKE_INSTALL_TIMEOUT_MS', 20 * 60 * 1000),
        secret,
      },
    );
    const brokenDoc = parseJsonDocument(broken.stdout);
    result.notes.push(
      `Broken upgrade exit ${broken.status}. ${clip(brokenDoc?.error?.message || broken.stderr)}`,
    );
    const healthAfterBreak = await probeUrl(
      docker,
      appName,
      `http://127.0.0.1:13000${HEALTH_PATH}`,
      secret,
    );
    if (broken.status === 3 && healthAfterBreak.ok) {
      result.checks['AC-APP-06'] = 'PASS';
      result.notes.push(
        'Installer exit 3 restored the previous release and health still returned ok true. Postgres is external, so the installer does not restore that database. --backup-done records that the disposable database was accepted.',
      );
    } else {
      result.checks['AC-APP-06'] = 'FAIL';
      result.status = 'FAIL';
      result.reason = `Broken upgrade exit ${broken.status}. Expected exit 3 and a healthy previous release.`;
    }
    const rollback = await runStreaming(
      [
        ...docker.command,
        'exec',
        appName,
        ...npxInstallerArgv(
          installerRollbackArgs({ installDir }),
          installerRegistry(),
        ),
      ],
      {
        timeout: timeoutMs('INSTALL_SMOKE_INSTALL_TIMEOUT_MS', 20 * 60 * 1000),
        secret,
      },
    );
    const rollbackDoc = parseJsonDocument(rollback.stdout);
    const ownHealth = await probeUrl(
      docker,
      appName,
      `http://127.0.0.1:13000${HEALTH_PATH}`,
      secret,
    );
    result.notes.push(
      `Rollback exit ${rollback.status}. ${clip(rollbackDoc?.error?.message || '')} Own health ok=${String(ownHealth.ok)}.`,
    );
    if (rollback.status !== 0 || !ownHealth.ok) {
      result.checks['AC-APP-07'] = 'FAIL';
      result.status = 'FAIL';
      result.reason = `Rollback of ${installDir} exited ${rollback.status}.`;
      return;
    }
    const peers = installed.filter(
      (peer) => peer.result.appKey !== result.appKey,
    );
    if (peers.length === 0) {
      result.checks['AC-APP-07'] = 'NOT RUN';
      result.notes.push(
        'No other app was installed in this run, so cross-app rollback independence was not observed. Rollback used only this app directory and --no-restore because app-installer does not restore Postgres.',
      );
    } else {
      let peersOk = true;
      for (const peer of peers) {
        const peerHealth = await probeUrl(
          docker,
          peer.appName,
          `http://127.0.0.1:13000${HEALTH_PATH}`,
          peer.secret,
        );
        result.notes.push(
          `${peer.result.appKey} after this rollback: ok=${String(peerHealth.ok)}.`,
        );
        if (!peerHealth.ok) peersOk = false;
      }
      result.checks['AC-APP-07'] = peersOk ? 'PASS' : 'FAIL';
      if (!peersOk) {
        result.status = 'FAIL';
        result.reason =
          'Rollback of this app left another installed app unhealthy.';
      }
    }
    if (result.status !== 'FAIL' && result.checks['AC-APP-06'] === 'PASS') {
      result.status = 'PASS';
      result.reason =
        'Install, health, failed-upgrade rollback, and this app rollback completed.';
    }
  } catch (error) {
    result.status = 'FAIL';
    result.reason = error instanceof Error ? error.message : String(error);
    if (result.checks['AC-APP-06'] === 'NOT RUN')
      result.checks['AC-APP-06'] = 'FAIL';
  }
}

/**
 * @param {ReturnType<typeof dockerRunnerWithCommand>} docker
 * @param {{ network: string | null, containers: string[], volumes: string[], workdirs: string[] }} resources
 */
function cleanupResources(docker, resources) {
  for (const name of resources.containers) {
    docker.capture(['rm', '-f', name], { timeout: 60_000 });
  }
  if (resources.network)
    docker.capture(['network', 'rm', resources.network], { timeout: 60_000 });
  for (const volume of resources.volumes) {
    docker.capture(['volume', 'rm', volume], { timeout: 60_000 });
  }
  for (const directory of resources.workdirs) {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * @param {ReturnType<typeof parseArgs>} options
 * @param {Array<{ appKey: string, packageName: string, path: string }>} apps
 * @param {ReturnType<typeof detectDocker>} dockerInfo
 */
async function executeAll(options, apps, dockerInfo) {
  const docker = dockerRunnerWithCommand(dockerInfo.command);
  /** @type {ReturnType<typeof blockedResult>[]} */
  const results = [];
  const secrets = [];
  const resources = {
    network: /** @type {string | null} */ (null),
    containers: /** @type {string[]} */ ([]),
    volumes: /** @type {string[]} */ ([]),
    workdirs: /** @type {string[]} */ ([]),
  };
  const kept = [];
  try {
    const nodeArch = nodeArchOf(dockerInfo.arch || 'amd64');
    const targetArch = options.target.includes('arm64') ? 'arm64' : 'x64';
    if (nodeArch !== targetArch) {
      const reason = `Docker daemon architecture ${dockerInfo.arch || nodeArch} does not match artifact target ${options.target}. Native modules from that target would not load.`;
      for (const app of apps) {
        results.push({
          ...blockedResult(app.appKey, app, reason),
          status: 'FAIL',
        });
      }
      return { results, secrets, kept };
    }
    try {
      await ensureRuntimeImage(docker, dockerInfo);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      for (const app of apps) {
        results.push({
          ...blockedResult(app.appKey, app, reason),
          status: 'FAIL',
        });
      }
      return { results, secrets, kept };
    }
    const runId = randomBytes(3).toString('hex');
    const network = `is${runId}`;
    const created = docker.capture(['network', 'create', network]);
    if (created.status !== 0) {
      const reason = `docker network create failed: ${clip(created.stderr || created.stdout)}`;
      for (const app of apps) {
        results.push({
          ...blockedResult(app.appKey, app, reason),
          status: 'FAIL',
        });
      }
      return { results, secrets, kept };
    }
    resources.network = network;
    /** @type {Array<{ result: ReturnType<typeof blockedResult>, appName: string, installDir: string, secret: string }>} */
    const installed = [];
    for (let index = 0; index < apps.length; index += 1) {
      const outcome = await installOne({
        options,
        app: apps[index],
        index,
        docker,
        network,
        runId,
        resources,
        secrets,
      });
      results.push(outcome.result);
      if (outcome.live) installed.push(outcome.live);
    }
    for (const live of installed) {
      await upgradeAndRollback({ live, installed, docker });
    }
    for (const result of results) {
      if (
        result.status !== 'FAIL' &&
        Object.values(result.checks).includes('FAIL')
      ) {
        result.status = 'FAIL';
      }
    }
  } finally {
    if (options.keep) {
      kept.push(
        ...[
          resources.network,
          ...resources.containers,
          ...resources.volumes,
          ...resources.workdirs,
        ].filter(Boolean),
      );
      console.log(`Leaving Docker resources: ${kept.join(', ')}`);
    } else {
      cleanupResources(docker, resources);
    }
  }
  return { results, secrets, kept };
}

/**
 * @param {ReturnType<typeof parseArgs>} options
 * @param {ReturnType<typeof detectDocker>} dockerInfo
 * @param {ReturnType<typeof blockedResult>[]} results
 * @param {{ secrets?: string[], kept?: string[] }} [extra]
 */
function emitReport(options, dockerInfo, results, extra = {}) {
  const text = renderReport({
    generatedAt: new Date().toISOString(),
    branch: gitValue(['rev-parse', '--abbrev-ref', 'HEAD']),
    sha: gitValue(['rev-parse', 'HEAD']),
    command: commandLine(options),
    docker: dockerInfo,
    dryRun: options.dryRun,
    results,
    secrets: extra.secrets,
    kept: extra.kept,
  });
  writeReportFile(options.reportPath, text);
  const relative = path
    .relative(ROOT, options.reportPath)
    .replaceAll('\\', '/');
  console.log(`Wrote ${relative}`);
  console.log(
    `Overall: ${overallLabel(results)} (exit ${exitStatus(results)})`,
  );
}

/**
 * @param {string[]} argv
 */
export async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    printHelp();
    return 0;
  }
  const apps = await loadApps(options.apps);
  const dockerInfo = detectDocker();
  if (!dockerInfo.available || options.dryRun) {
    const reason = !dockerInfo.available
      ? dockerInfo.reason
      : '`--dry-run` was set, so install, upgrade, rollback, and the health probe did not run.';
    const results = apps.map((app) => {
      const tarPath = existingExportTar(app.path);
      const notes = [archiveMountNote(readArchiveManifest(tarPath))];
      if (!tarPath) {
        notes.push(
          `No archive at ${app.path}/storage/exports/dist.tar.gz in this checkout.`,
        );
      }
      return blockedResult(app.appKey, app, reason, notes);
    });
    emitReport(options, dockerInfo, results);
    return 0;
  }
  const executed = await executeAll(options, apps, dockerInfo);
  emitReport(options, dockerInfo, executed.results, {
    secrets: executed.secrets,
    kept: executed.kept,
  });
  return exitStatus(executed.results);
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  return (
    path.resolve(entry).toLowerCase() ===
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase()
  );
}

if (isDirectRun()) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      if (
        error instanceof InstallSmokeUsageError ||
        error instanceof AppCatalogError
      ) {
        console.error(error.message);
        process.exitCode = 2;
        return;
      }
      console.error(
        error instanceof Error ? error.stack || error.message : error,
      );
      process.exitCode = 2;
    },
  );
}
