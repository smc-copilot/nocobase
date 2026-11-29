import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { RELEASE_GATE_APP_KEYS } from '../../scripts/lib/app-artifact.mjs';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const script = path.join(root, 'scripts/app-check.mjs');

/**
 * @param {string[]} args
 */
function run(args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
  });
}

test('app:check gate targets are the three product apps', () => {
  assert.deepEqual(RELEASE_GATE_APP_KEYS, [
    'identity-center',
    'enterprise-portal',
    'meeting',
  ]);
});

test('app-check --dry-run records e2e as NOT RUN and skips enterprise-demo', () => {
  const reportDir = mkdtempSync(path.join(tmpdir(), 'app-check-reports-'));
  try {
    const result = run(['--dry-run', '--report-dir', reportDir]);
    assert.equal(result.status, 0, result.stderr);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.ok, true);
    assert.deepEqual(
      summary.apps.map((app) => app.appId),
      ['identity-center', 'enterprise-portal', 'meeting'],
    );
    assert.deepEqual(readdirSync(reportDir).sort(), [
      'enterprise-portal.md',
      'identity-center.md',
      'meeting.md',
    ]);
    const report = readFileSync(path.join(reportDir, 'meeting.md'), 'utf8');
    assert.match(report, /Overall: DRY RUN/);
    assert.match(report, /\| test:e2e \| NOT RUN \|/);
    assert.match(report, /--pass-with-no-tests/);
    assert.match(report, /not pass evidence/);
    assert.match(report, /buildAttestation is null/);
    assert.match(report, /NOT RUN/);
    assert.doesNotMatch(report, /\| test:e2e \| PASS \|/);
  } finally {
    rmSync(reportDir, { recursive: true, force: true });
  }
});

test('app-check --app demo is the only way the dry run selects enterprise-demo', () => {
  const reportDir = mkdtempSync(path.join(tmpdir(), 'app-check-demo-'));
  try {
    const result = run([
      '--dry-run',
      '--app',
      'demo',
      '--report-dir',
      reportDir,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readdirSync(reportDir), ['enterprise-demo.md']);
    const unknown = run(['--app', 'not-a-catalog-app', '--dry-run']);
    assert.equal(unknown.status, 1);
    assert.equal(JSON.parse(unknown.stderr).code, 'UNKNOWN_APP');
  } finally {
    rmSync(reportDir, { recursive: true, force: true });
  }
});
