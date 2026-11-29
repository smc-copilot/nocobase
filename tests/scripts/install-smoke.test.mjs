import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_APPS,
  DB_PASSWORD_VARIABLE,
  exitStatus,
  installerInstallArgs,
  installerRollbackArgs,
  installerUpgradeArgs,
  interpretDockerVersion,
  parseArgs,
  plannedSteps,
  redactText,
  renderReport,
} from '../../scripts/install-smoke.mjs';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const script = path.join(root, 'scripts/install-smoke.mjs');

/**
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} [env]
 */
function run(args, env = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('parseArgs defaults to the three production apps', () => {
  const options = parseArgs([]);
  assert.deepEqual(options.apps, DEFAULT_APPS);
  assert.equal(options.dryRun, false);
  assert.equal(options.target, 'linux-x64');
});

test('parseArgs rejects --from-tar without a single app', () => {
  assert.throws(
    () => parseArgs(['--from-tar', 'dist.tar.gz']),
    /exactly one --app/,
  );
});

test('installer arguments pass the database password by environment name', () => {
  const args = installerInstallArgs({
    installDir: '/srv/nocobase/meeting',
    archive: '/archives/dist.tar.gz',
    pgHost: 'ispgabc0',
  });
  const text = args.join(' ');
  assert.match(
    text,
    new RegExp(
      `--set-from-env database\\.connections\\.main\\.password=${DB_PASSWORD_VARIABLE}`,
    ),
  );
  assert.equal(text.includes('--base-path'), true);
  assert.equal(text.includes('/main'), true);
  assert.equal(
    args.some(
      (arg) =>
        arg.startsWith('database.connections.main.password=') &&
        !arg.endsWith(DB_PASSWORD_VARIABLE),
    ),
    false,
  );
  assert.deepEqual(
    installerUpgradeArgs({
      installDir: '/srv/nocobase/meeting',
      archive: '/archives/upgrade.tar.gz',
    }).slice(0, 6),
    [
      'upgrade',
      '--dir',
      '/srv/nocobase/meeting',
      '--archive',
      '/archives/upgrade.tar.gz',
      '--yes',
    ],
  );
  assert.equal(
    installerRollbackArgs({ installDir: '/srv/nocobase/meeting' }).includes(
      '--no-restore',
    ),
    true,
  );
});

test('a missing daemon is unavailable and a server version is available', () => {
  const missing = interpretDockerVersion({
    status: 1,
    stdout: '',
    stderr: '',
    error: Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' }),
  });
  assert.equal(missing.available, false);
  const ready = interpretDockerVersion({
    status: 0,
    stdout: '28.3.2|28.3.2|amd64\n',
    stderr: '',
    error: null,
  });
  assert.equal(ready.available, true);
  assert.equal(ready.server, '28.3.2');
  assert.equal(ready.arch, 'amd64');
  const daemonDown = interpretDockerVersion({
    status: 1,
    stdout: '',
    stderr: 'Cannot connect to the Docker daemon',
    error: null,
  });
  assert.equal(daemonDown.available, false);
  assert.match(daemonDown.reason, /Cannot connect/);
});

test('the report redacts secrets and records BLOCKED without a PASS cell', () => {
  const secret = 'super-secret-db-password';
  const text = renderReport({
    generatedAt: '2026-11-30T00:00:00.000Z',
    branch: 'feat/v3-enterprise-platform-core',
    sha: 'abc123',
    command: 'node scripts/install-smoke.mjs',
    docker: {
      available: false,
      reason: `docker missing ${secret}`,
      attempts: ['docker'],
    },
    dryRun: false,
    secrets: [secret],
    results: DEFAULT_APPS.map((appKey) => ({
      appKey,
      packageName: `@example/${appKey}`,
      appPath: `packages/apps/app-${appKey}`,
      status: 'BLOCKED',
      reason: `Blocked ${secret}`,
      checks: {
        'AC-APP-03': 'NOT RUN',
        'AC-APP-04': 'NOT RUN',
        'AC-APP-06': 'NOT RUN',
        'AC-APP-07': 'NOT RUN',
      },
      steps: plannedSteps(appKey),
      notes: [`note ${secret}`],
    })),
  });
  assert.equal(text.includes(secret), false);
  assert.match(text, /\[redacted\]/);
  assert.equal(text.includes('| PASS |'), false);
  assert.match(text, /\| BLOCKED \|/);
  assert.match(text, /APP_BASE_PATH/);
  assert.match(text, /relocatable/);
  assert.match(text, /AC-APP-06/);
  assert.match(text, /ubuntu:24\.04/);
  assert.equal(exitStatus([{ status: 'BLOCKED' }, { status: 'PASS' }]), 0);
  assert.equal(exitStatus([{ status: 'FAIL' }]), 1);
  assert.equal(
    redactText(`keep ${secret} here`, secret).includes(secret),
    false,
  );
});

test('--help exits 0 and does not write the report', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'install-smoke-help-'));
  const report = path.join(directory, 'report.md');
  const result = run(['--help', '--report', report]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.includes('install-smoke'), true);
  assert.throws(() => readFileSync(report, 'utf8'));
});

test('an unknown app key exits 2 before writing a report', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'install-smoke-unknown-'));
  const report = path.join(directory, 'report.md');
  const result = run(['--app', 'not-a-real-app', '--report', report]);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /Unknown application key/);
  assert.throws(() => readFileSync(report, 'utf8'));
});

test('docker version failure writes BLOCKED and exits 0', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'install-smoke-missing-'));
  const report = path.join(directory, 'report.md');
  const fake = path.join(directory, 'docker.mjs');
  const log = path.join(directory, 'calls.log');
  writeFileSync(
    fake,
    `import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_DOCKER_LOG, args.join(' ') + '\\n');
console.error('docker: not found');
process.exit(127);
`,
  );
  const result = run(['--report', report], {
    INSTALL_SMOKE_DOCKER_BIN: fake,
    FAKE_DOCKER_LOG: log,
  });
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(report, 'utf8');
  assert.match(text, /BLOCKED/);
  assert.equal(text.includes('| PASS |'), false);
  assert.match(text, /identity-center/);
  assert.match(text, /enterprise-portal/);
  assert.match(text, /\| meeting \|/);
  assert.match(text, /docker: not found/);
  const calls = readFileSync(log, 'utf8').trim().split(/\n/u);
  assert.equal(
    calls.every((call) => call.startsWith('version')),
    true,
    calls.join('\n'),
  );
});

test('--dry-run with a working docker client stays BLOCKED and only runs docker version', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'install-smoke-dry-'));
  const report = path.join(directory, 'report.md');
  const fake = path.join(directory, 'docker.mjs');
  const log = path.join(directory, 'calls.log');
  writeFileSync(
    fake,
    `import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_DOCKER_LOG, args.join(' ') + '\\n');
if (args[0] !== 'version') {
  console.error('unexpected ' + args.join(' '));
  process.exit(99);
}
process.stdout.write('28.3.2|28.3.2|amd64\\n');
`,
  );
  const result = run(['--dry-run', '--report', report, '--app', 'meeting'], {
    INSTALL_SMOKE_DOCKER_BIN: fake,
    FAKE_DOCKER_LOG: log,
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const text = readFileSync(report, 'utf8');
  assert.match(text, /28\.3\.2/);
  assert.match(text, /dry-run/);
  assert.match(text, /BLOCKED/);
  assert.equal(text.includes('| PASS |'), false);
  assert.match(text, /\| meeting \|/);
  const calls = readFileSync(log, 'utf8').trim().split(/\n/u);
  assert.deepEqual(calls, [
    'version --format {{.Client.Version}}|{{.Server.Version}}|{{.Server.Arch}}',
  ]);
});
