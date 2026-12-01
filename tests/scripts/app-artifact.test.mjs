import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync } from 'node:crypto';
import {
  MANIFEST_FIELDS,
  inspectTarEntries,
  packTarGz,
  publishBundleArtifact,
  readTarGz,
  verifyArtifactDirectory,
} from '../../scripts/lib/app-artifact.mjs';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const buildScript = path.join(root, 'scripts/build-app-artifact.mjs');
const verifyScript = path.join(root, 'scripts/verify-app-artifact.mjs');
const checkScript = path.join(root, 'scripts/app-check.mjs');
const COMMIT = 'a'.repeat(40);

/**
 * @param {string} script
 * @param {string[]} args
 */
function run(script, args, env = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_ACTIONS: '',
      GITHUB_SHA: '',
      GITHUB_REPOSITORY: '',
      APP_ARTIFACT_ATTESTATION_PRIVATE_KEY: '',
      APP_ARTIFACT_ATTESTATION_PUBLIC_KEY: '',
      APP_ARTIFACT_ATTESTATION_KEY_ID: '',
      ...env,
    },
  });
}

/**
 * @param {Record<string, string>} files
 */
function entriesOf(files) {
  return readTarGz(packTarGz(files));
}

/**
 * @param {Record<string, string>} [extra]
 */
function bundleFiles(extra = {}) {
  return {
    'config.example.yml': 'app: example\n',
    'dist/package.json': `${JSON.stringify(
      {
        name: '@example/app',
        version: '1.2.3',
        dependencies: {
          '@nocobase/app-plugin-users': '1.0.0',
          jsonwebtoken: '9.0.0',
        },
      },
      null,
      2,
    )}\n`,
    'dist/database/main/migrations/001.js': 'export const name = "001";\n',
    'dist/server/config/secrets.js':
      'export default function secrets() { return "token"; }\n',
    'dist/readme.txt': 'refresh token handling is not a secret\n',
    'node_modules/jsonwebtoken/index.js': 'module.exports = "jsonwebtoken";\n',
    ...extra,
  };
}

/**
 * @param {string} destination
 * @param {Record<string, string>} files
 */
async function publishFixture(destination, files = bundleFiles()) {
  const directory = mkdtempSync(path.join(tmpdir(), 'app-artifact-tar-'));
  const tarPath = path.join(directory, 'dist.tar.gz');
  writeFileSync(tarPath, packTarGz(files));
  try {
    return await publishBundleArtifact({
      tarPath,
      destination,
      appId: 'example',
      packageName: '@example/app',
      appVersion: '1.2.3',
      sourceRepo: 'https://example.invalid/nocobase.git',
      sourceBranch: 'feat/v3-enterprise-platform-core',
      sourceCommit: COMMIT,
      buildRunId: 'local-test',
      buildTimestamp: '2026-11-30T00:00:00.000Z',
      nodeVersion: process.version,
      pnpmVersion: '11.11.0',
      templatePackage: '@nocobase/app-template-default',
      templateVersion: '1.0.0-beta.93',
      catalog: {
        schemaVersion: 1,
        sourceCommit: COMMIT,
        apps: [{ appId: 'example' }],
      },
      buildAttestation: null,
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('manifest field list is the 18 PRD fields', () => {
  assert.deepEqual(MANIFEST_FIELDS, [
    'appId',
    'packageName',
    'appVersion',
    'sourceRepo',
    'sourceBranch',
    'sourceCommit',
    'buildRunId',
    'buildTimestamp',
    'nodeVersion',
    'pnpmVersion',
    'templatePackage',
    'templateVersion',
    'pluginManifest',
    'migrationManifest',
    'artifactType',
    'artifactDigest',
    'sbom',
    'buildAttestation',
  ]);
});

test('tar round-trip keeps a long member name and file bytes', () => {
  const name = `dist/database/main/migrations/${'migration-'.repeat(12)}001.js`;
  const entries = entriesOf({ [name]: 'export const name = "long";\n' });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, name);
  assert.equal(
    entries[0].content.toString('utf8'),
    'export const name = "long";\n',
  );
});

test('secret scan ignores dependency package names and source basenames', () => {
  const findings = inspectTarEntries(entriesOf(bundleFiles()));
  assert.deepEqual(findings, { forbidden: [], secrets: [] });
});

test('secret scan rejects env files, config.yml, storage, leaked names, and clear secrets', () => {
  const cases = [
    {
      files: { 'dist/.env': 'TOKEN=1\n' },
      forbidden: true,
    },
    {
      files: { 'dist/config.yml': 'db: true\n' },
      forbidden: true,
    },
    {
      files: { 'dist/storage/keep.txt': 'plain\n' },
      forbidden: true,
    },
    {
      files: { 'dist/password.txt': 'plain\n' },
      secrets: true,
    },
    {
      files: {
        'dist/server/leaked.js':
          'const pem = "-----BEGIN RSA PRIVATE KEY-----\\nABC\\n";\n',
      },
      secrets: true,
    },
    {
      files: {
        'dist/notes.txt': 'password: "s3cr3t-Value-99xx"\n',
      },
      secrets: true,
    },
  ];
  for (const item of cases) {
    const findings = inspectTarEntries(entriesOf(item.files));
    if (item.forbidden)
      assert.ok(findings.forbidden.length > 0, JSON.stringify(item.files));
    if (item.secrets)
      assert.ok(findings.secrets.length > 0, JSON.stringify(item.files));
  }
  const dependencyEnv = inspectTarEntries(
    entriesOf({ 'node_modules/jsonwebtoken/.env.example': 'TOKEN=example\n' }),
  );
  assert.deepEqual(dependencyEnv.forbidden, []);
});

test('minified JavaScript credential fields can reference values and compare identifiers', () => {
  const entries = entriesOf({
    'dist/client/assets/login.js':
      'import{r}from"./react-runtime.js";const[value1,setValue1]=r.useState("");send({email:user.email,password:value1}).then(done2);',
    'dist/client/assets/security.js':
      'function view({value2}){return session.token===value2?row.content1:row.content2}',
  });
  assert.deepEqual(inspectTarEntries(entries), { forbidden: [], secrets: [] });
});

test('JavaScript scanning still rejects literals and notices later assignments in a chunk', () => {
  const fake = 'FixtureCredential1A2B3C4D';
  const cases = [
    `send({password:"${fake}"});`,
    `send({"password":"${fake}"});`,
    `session['token']='${fake}';`,
    `const token=\`${fake}\`;`,
    `check(session.token==="${fake}");`,
    `check(session.token===id2&&password="${fake}");`,
    `send({password:id2});password="${fake}";`,
    `const a='${fake}',b=a; send({password:b});`,
    `let a; a='${fake}'; send({password:a});`,
    `const [value1] = ['${fake}']; send({password:value1}).then(done2);`,
    `const value1 = 'A1' + '${fake}'; send({password:value1}).then(done2);`,
    `function view({value2='${fake}'}){return session.token===value2?row.content1:row.content2}`,
    `import{r}from"./react-runtime.js";let[value1]=r.useState("");value1='X1'+'${fake}';send({password:value1}).then(done2);`,
    `send({password:unbound12}).then(done3);`,
    `const =; send({password:value12}).then(done4);`,
  ];
  for (const [index, content] of cases.entries()) {
    const name = `dist/client/assets/leaked-${index}.js`;
    assert.deepEqual(
      inspectTarEntries(entriesOf({ [name]: content })).secrets,
      [`${name} contains a credential assignment`],
    );
  }
});

test('only known dependency source directories get a narrow path exception', () => {
  const server = 'dist/node_modules/@nocobase/app-server/dist/secrets';
  const cli = 'dist/node_modules/@nocobase/app-cli/dist/commands/secrets';
  const auth = 'dist/node_modules/better-auth/dist/plugins/one-time-token';
  assert.deepEqual(
    inspectTarEntries(
      entriesOf({
        [`${server}/service.js`]: 'export const store = getStore();',
        [`${cli}/rotate.d.ts.map`]: '{"version":3}',
        [`${auth}/index.mjs`]: 'export { issue };',
      }),
    ),
    { forbidden: [], secrets: [] },
  );
  const bad = {
    [`${server}/secret.txt`]: 'private data',
    [`${server}/payload.js`]: 'export { value };',
    [`${server}/config.js`]: ' '.repeat(256 * 1024 + 1),
    [`${server}/nested/token.js`]: 'export { value };',
    'dist/client/vendor/@nocobase/app-server/dist/secrets/service.js':
      'export { value };',
    'dist/node_modules/another-dependency/dist/secrets/index.js':
      'export { value };',
  };
  for (const name of Object.keys(bad)) {
    assert.equal(
      inspectTarEntries(entriesOf({ [name]: bad[name] })).secrets.length,
      1,
    );
  }
  const privateKey = `${server}/service.js`;
  const literal = `${auth}/utils.mjs`;
  const findings = inspectTarEntries(
    entriesOf({
      [privateKey]: 'export const key = "-----BEGIN PRIVATE KEY-----";',
      [literal]: 'const data = { token: "FixtureCredential1A2B3C4D" };',
    }),
  );
  assert.deepEqual(
    new Set(findings.secrets),
    new Set([
      `${privateKey} contains a private key block`,
      `${literal} contains a credential assignment`,
    ]),
  );
});

test('dependency hardlinks in either direction must point at a matching scanned regular member', () => {
  const target = 'dist/node_modules/@nocobase/app-server/dist/secrets/index.js';
  const name = 'dist/vendor/@nocobase/app-server/dist/secrets/index.js';
  const regular = entriesOf({ [target]: 'export const enable = true;' });
  const alias = {
    name,
    type: 'hardlink',
    linkTarget: target,
    size: 0,
    content: Buffer.alloc(0),
  };
  assert.deepEqual(inspectTarEntries([...regular, alias]), {
    forbidden: [],
    secrets: [],
  });
  const reverse = entriesOf({ [name]: 'export const enable = true;' });
  assert.deepEqual(
    inspectTarEntries([
      ...reverse,
      { ...alias, name: target, linkTarget: `./${name}` },
    ]),
    { forbidden: [], secrets: [] },
  );
  for (const item of [
    [alias],
    [...regular, ...regular, alias],
    [...regular, { ...alias, type: 'other' }],
    [...regular, { ...alias, linkTarget: 'dist/server/leak.js' }],
  ]) {
    assert.equal(inspectTarEntries(item).secrets.length, 1);
  }
});

test('publishBundleArtifact writes a manifest verify accepts', async () => {
  const destination = mkdtempSync(path.join(tmpdir(), 'app-artifact-ok-'));
  try {
    const published = await publishFixture(destination);
    const manifest = JSON.parse(
      readFileSync(path.join(destination, 'manifest.json'), 'utf8'),
    );
    assert.deepEqual(Object.keys(manifest), MANIFEST_FIELDS);
    assert.equal(manifest.artifactType, 'bundle');
    assert.equal(manifest.buildAttestation, null);
    assert.equal(manifest.artifactDigest, published.artifactDigest);
    assert.equal(manifest.sbom, 'sbom.cdx.json');
    assert.deepEqual(manifest.pluginManifest, {
      '@nocobase/app-plugin-users': '1.0.0',
      jsonwebtoken: '9.0.0',
    });
    assert.deepEqual(manifest.migrationManifest.files, [
      'main/migrations/001.js',
    ]);
    const sbom = JSON.parse(
      readFileSync(path.join(destination, 'sbom.cdx.json'), 'utf8'),
    );
    assert.equal(sbom.bomFormat, 'CycloneDX');
    assert.equal(sbom.components.length, 2);
    assert.deepEqual(await verifyArtifactDirectory(destination), []);
    const cli = run(verifyScript, ['--dir', destination]);
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(JSON.parse(cli.stdout).ok, true);
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
});

test('verify fails when the digest or a required manifest field changes', async () => {
  const destination = mkdtempSync(path.join(tmpdir(), 'app-artifact-bad-'));
  try {
    await publishFixture(destination);
    const manifestPath = path.join(destination, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.artifactDigest = `sha256:${'b'.repeat(64)}`;
    delete manifest.templateVersion;
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const errors = await verifyArtifactDirectory(destination);
    assert.ok(errors.some((error) => error.includes('templateVersion')));
    assert.ok(errors.some((error) => error.includes('artifactDigest')));
    const cli = run(verifyScript, ['--dir', destination]);
    assert.equal(cli.status, 1);
    assert.equal(JSON.parse(cli.stderr).ok, false);
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
});

test('a second bundle with a different digest is refused', async () => {
  const destination = mkdtempSync(path.join(tmpdir(), 'app-artifact-lock-'));
  try {
    await publishFixture(destination);
    await assert.rejects(
      publishFixture(
        destination,
        bundleFiles({ 'dist/readme.txt': 'changed\n' }),
      ),
      /artifactDigest/,
    );
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
});

test('artifact scripts print help', () => {
  for (const script of [buildScript, verifyScript, checkScript]) {
    const result = run(script, ['--help']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /--app/);
  }
  const buildHelp = run(buildScript, ['--help']);
  assert.match(buildHelp.stdout, /NOT RUN/);
  assert.match(buildHelp.stdout, /buildAttestation/);
});

test('build-app-artifact --from-tar assembles a real app manifest without building', () => {
  const identityPackage = JSON.parse(
    readFileSync(
      path.join(root, 'packages/apps/app-identity-center/package.json'),
      'utf8',
    ),
  );
  const tarDirectory = mkdtempSync(
    path.join(tmpdir(), 'app-artifact-from-tar-'),
  );
  const out = mkdtempSync(path.join(tmpdir(), 'app-artifact-from-out-'));
  const tarPath = path.join(tarDirectory, 'dist.tar.gz');
  writeFileSync(
    tarPath,
    packTarGz(
      bundleFiles({
        'dist/package.json': `${JSON.stringify(
          {
            name: identityPackage.name,
            version: identityPackage.version,
            dependencies: {
              '@nocobase/app-plugin-identity-hub': '0.1.0',
            },
          },
          null,
          2,
        )}\n`,
      }),
    ),
  );
  try {
    const built = run(buildScript, [
      '--app',
      'identity-center',
      '--target',
      'linux-x64',
      '--from-tar',
      tarPath,
      '--out',
      out,
    ]);
    assert.equal(built.status, 0, built.stderr);
    const summary = JSON.parse(built.stdout);
    assert.equal(summary.ok, true);
    assert.equal(summary.buildAttestation, 'NOT RUN');
    const manifest = JSON.parse(
      readFileSync(path.join(out, 'manifest.json'), 'utf8'),
    );
    assert.equal(manifest.appId, 'identity-center');
    assert.equal(manifest.packageName, identityPackage.name);
    assert.equal(manifest.appVersion, identityPackage.version);
    assert.equal(
      manifest.templatePackage,
      identityPackage.nocobase.templatePackage,
    );
    assert.equal(
      manifest.templateVersion,
      identityPackage.nocobase.defaultTemplateVersion,
    );
    assert.equal(manifest.buildAttestation, null);
    assert.equal(manifest.artifactType, 'bundle');
    const verified = run(verifyScript, ['--dir', out]);
    assert.equal(verified.status, 0, verified.stderr);
  } finally {
    rmSync(tarDirectory, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test('a CI attestation is signed and a bad signature fails verification', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
  const destination = mkdtempSync(path.join(tmpdir(), 'app-artifact-attest-'));
  const previous = {
    key: process.env.APP_ARTIFACT_ATTESTATION_PRIVATE_KEY,
    id: process.env.APP_ARTIFACT_ATTESTATION_KEY_ID,
    pub: process.env.APP_ARTIFACT_ATTESTATION_PUBLIC_KEY,
  };
  process.env.APP_ARTIFACT_ATTESTATION_PRIVATE_KEY = privatePem;
  process.env.APP_ARTIFACT_ATTESTATION_KEY_ID = 'test-key';
  process.env.APP_ARTIFACT_ATTESTATION_PUBLIC_KEY = publicPem;
  try {
    const directory = mkdtempSync(path.join(tmpdir(), 'app-artifact-tar-'));
    const tarPath = path.join(directory, 'dist.tar.gz');
    writeFileSync(tarPath, packTarGz(bundleFiles()));
    const published = await publishBundleArtifact({
      tarPath,
      destination,
      appId: 'example',
      packageName: '@example/app',
      appVersion: '1.2.3',
      sourceRepo: 'https://example.invalid/nocobase.git',
      sourceBranch: 'main',
      sourceCommit: COMMIT,
      buildRunId: 'ci-test',
      buildTimestamp: '2026-11-30T00:00:00.000Z',
      nodeVersion: process.version,
      pnpmVersion: '11.11.0',
      templatePackage: '@nocobase/app-template-default',
      templateVersion: '1.0.0-beta.93',
      catalog: {
        schemaVersion: 1,
        sourceCommit: COMMIT,
        apps: [{ appId: 'example' }],
      },
      buildAttestation: {
        repository: 'nocobase/nocobase',
        branch: 'main',
        commitSha: COMMIT,
        builder: 'ci',
        workflowId: 'v3-app-artifact-attestation.yml',
        buildTimestamp: '2026-11-30T00:00:00.000Z',
      },
    });
    rmSync(directory, { recursive: true, force: true });
    const attestation = published.manifest.buildAttestation;
    assert.equal(attestation.artifactSha256, published.artifactDigest);
    assert.equal(attestation.keyId, 'test-key');
    assert.equal(typeof attestation.signature, 'string');
    assert.ok(attestation.signature.length > 0);
    assert.deepEqual(await verifyArtifactDirectory(destination), []);
    attestation.signature = Buffer.from('not-the-signature').toString('base64');
    writeFileSync(
      path.join(destination, 'manifest.json'),
      `${JSON.stringify(published.manifest, null, 2)}\n`,
    );
    const errors = await verifyArtifactDirectory(destination);
    assert.ok(errors.some((error) => error.includes('signature')));
  } finally {
    for (const [name, value] of [
      ['APP_ARTIFACT_ATTESTATION_PRIVATE_KEY', previous.key],
      ['APP_ARTIFACT_ATTESTATION_KEY_ID', previous.id],
      ['APP_ARTIFACT_ATTESTATION_PUBLIC_KEY', previous.pub],
    ]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(destination, { recursive: true, force: true });
  }
});
