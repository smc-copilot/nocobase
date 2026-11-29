import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  assert.match(result.stdout, /--with-source/);
  assert.match(result.stdout, /--check/);
});

test('export-identity-app-catalog fails closed for an unknown app', () => {
  const result = run(['--app', 'not-a-catalog-app', '--out', os.tmpdir()]);
  assert.equal(result.status, 1);
  const body = JSON.parse(result.stderr);
  assert.equal(body.ok, false);
  assert.equal(body.code, 'UNKNOWN_APP');
});

test('export-identity-app-catalog writes a static snapshot without source fields', () => {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), 'identity-app-catalog-'),
  );
  try {
    const one = path.join(directory, 'meeting.json');
    const selected = run(['--app', 'meeting', '--out', one]);
    assert.equal(selected.status, 0, selected.stderr || selected.stdout);
    const meeting = JSON.parse(readFileSync(one, 'utf8'));
    const packageJson = JSON.parse(
      readFileSync(
        path.join(root, 'packages/apps/app-meeting/package.json'),
        'utf8',
      ),
    );
    assert.deepEqual(Object.keys(meeting).sort(), ['apps', 'schemaVersion']);
    assert.equal(meeting.schemaVersion, 1);
    assert.deepEqual(meeting.apps, [
      {
        appId: 'meeting',
        sourcePath: 'packages/apps/app-meeting',
        packageName: '@nocobase/app-meeting',
        sourceVersion: packageJson.version,
        appKind: 'business',
        releaseEligible: true,
        deploymentProfile: 'meeting',
      },
    ]);

    const catalog = JSON.parse(
      readFileSync(path.join(root, 'deployment/apps.json'), 'utf8'),
    );
    const all = path.join(directory, 'all.json');
    const exported = run(['--out', all]);
    assert.equal(exported.status, 0, exported.stderr || exported.stdout);
    const snapshot = JSON.parse(readFileSync(all, 'utf8'));
    assert.deepEqual(Object.keys(snapshot).sort(), ['apps', 'schemaVersion']);
    assert.deepEqual(
      snapshot.apps.map((app) => app.appId),
      Object.keys(catalog.apps).sort(),
    );
    for (const app of snapshot.apps) {
      assert.deepEqual(Object.keys(app).sort(), [
        'appId',
        'appKind',
        'deploymentProfile',
        'packageName',
        'releaseEligible',
        'sourcePath',
        'sourceVersion',
      ]);
      assert.equal(app.sourcePath, `packages/apps/app-${app.appId}`);
      assert.equal(app.packageName, catalog.apps[app.appId].packageName);
      assert.equal(app.appKind, catalog.apps[app.appId].appKind);
      assert.equal(
        app.releaseEligible,
        catalog.apps[app.appId].releaseEligible,
      );
      assert.equal(
        app.deploymentProfile,
        catalog.apps[app.appId].deploymentProfile,
      );
      assert.equal(typeof app.sourceVersion, 'string');
      assert.notEqual(app.sourceVersion, '');
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('export-identity-app-catalog --with-source writes the git HEAD and exportedAt', () => {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), 'identity-app-catalog-'),
  );
  try {
    const one = path.join(directory, 'meeting.json');
    const selected = run(['--app', 'meeting', '--with-source', '--out', one]);
    assert.equal(selected.status, 0, selected.stderr || selected.stdout);
    const meeting = JSON.parse(readFileSync(one, 'utf8'));
    const head = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(head.status, 0);
    const sourceCommit = head.stdout.trim();
    assert.equal(meeting.sourceCommit, sourceCommit);
    assert.match(meeting.sourceCommit, COMMIT_PATTERN);
    assert.equal(typeof meeting.exportedAt, 'string');
    assert.equal(Number.isNaN(Date.parse(meeting.exportedAt)), false);
    assert.equal(meeting.apps[0].sourceCommit, sourceCommit);
    assert.equal(meeting.apps[0].appKind, 'business');
    assert.equal(meeting.apps[0].deploymentProfile, 'meeting');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('export-identity-app-catalog --check matches a static export and fails on drift', () => {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), 'identity-app-catalog-'),
  );
  try {
    const file = path.join(directory, 'catalog.json');
    const exported = run(['--out', file]);
    assert.equal(exported.status, 0, exported.stderr || exported.stdout);
    const checked = run(['--check', '--out', file]);
    assert.equal(checked.status, 0, checked.stderr || checked.stdout);
    const body = JSON.parse(checked.stdout);
    assert.equal(body.ok, true);
    assert.equal(body.check, true);

    const drifted = JSON.parse(readFileSync(file, 'utf8'));
    drifted.sourceCommit = 'a'.repeat(40);
    drifted.exportedAt = '2026-11-29T00:00:00.000Z';
    writeFileSync(file, `${JSON.stringify(drifted, null, 2)}\n`);
    const failed = run(['--check', '--out', file]);
    assert.equal(failed.status, 1);
    assert.equal(JSON.parse(failed.stderr).code, 'CATALOG_DRIFT');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('export-identity-app-catalog --check accepts the committed static catalog', () => {
  const checked = run(['--check']);
  assert.equal(checked.status, 0, checked.stderr || checked.stdout);
  const committed = JSON.parse(
    readFileSync(
      path.join(root, 'deployment/identity-app-catalog.json'),
      'utf8',
    ),
  );
  assert.equal(committed.sourceCommit, undefined);
  assert.equal(committed.exportedAt, undefined);
  assert.equal(
    committed.apps.some((app) => app.sourceCommit !== undefined),
    false,
  );
});
