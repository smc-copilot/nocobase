import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const script = path.join(root, 'scripts/export-identity-app-catalog.mjs');
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

/**
 * @param {string[]} args
 */
function run(args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
  });
}

test('export-identity-app-catalog prints help and exits 0', () => {
  const result = run(['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /--out <path>/);
});

test('export-identity-app-catalog fails closed for an unknown app', () => {
  const result = run(['--app', 'not-a-catalog-app', '--out', os.tmpdir()]);
  assert.equal(result.status, 1);
  const body = JSON.parse(result.stderr);
  assert.equal(body.ok, false);
  assert.equal(body.code, 'UNKNOWN_APP');
});

test('export-identity-app-catalog writes a snapshot for one app and the full catalog', () => {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), 'identity-app-catalog-'),
  );
  try {
    const one = path.join(directory, 'meeting.json');
    const selected = run(['--app', 'meeting', '--out', one]);
    assert.equal(selected.status, 0, selected.stderr || selected.stdout);
    const meeting = JSON.parse(readFileSync(one, 'utf8'));
    const head = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(head.status, 0);
    const sourceCommit = head.stdout.trim();
    const packageJson = JSON.parse(
      readFileSync(
        path.join(root, 'packages/apps/app-meeting/package.json'),
        'utf8',
      ),
    );
    assert.equal(meeting.schemaVersion, 1);
    assert.equal(meeting.sourceCommit, sourceCommit);
    assert.match(meeting.sourceCommit, COMMIT_PATTERN);
    assert.equal(typeof meeting.exportedAt, 'string');
    assert.equal(Number.isNaN(Date.parse(meeting.exportedAt)), false);
    assert.deepEqual(meeting.apps, [
      {
        appId: 'meeting',
        sourcePath: 'packages/apps/app-meeting',
        packageName: '@nocobase/app-meeting',
        sourceVersion: packageJson.version,
        sourceCommit,
      },
    ]);

    const catalog = JSON.parse(
      readFileSync(path.join(root, 'deployment/apps.json'), 'utf8'),
    );
    const all = path.join(directory, 'all.json');
    const exported = run(['--out', all]);
    assert.equal(exported.status, 0, exported.stderr || exported.stdout);
    const snapshot = JSON.parse(readFileSync(all, 'utf8'));
    assert.deepEqual(
      snapshot.apps.map((app) => app.appId),
      Object.keys(catalog.apps).sort(),
    );
    for (const app of snapshot.apps) {
      assert.equal(app.sourcePath, `packages/apps/app-${app.appId}`);
      assert.equal(app.packageName, catalog.apps[app.appId].packageName);
      assert.equal(app.sourceCommit, sourceCommit);
      assert.equal(typeof app.sourceVersion, 'string');
      assert.notEqual(app.sourceVersion, '');
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
