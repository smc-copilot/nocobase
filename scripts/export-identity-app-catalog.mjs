#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  AppCatalogError,
  CATALOG_RELATIVE_PATH,
  readAppCatalog,
  resolveApp,
} from './lib/app-catalog.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = 'deployment/identity-app-catalog.json';
const SCHEMA_VERSION = 1;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  /** @type {{ appKey?: string, catalogPath?: string, outPath?: string, withSource?: boolean, check?: boolean, help?: boolean }} */
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--with-source') {
      options.withSource = true;
      continue;
    }
    if (arg === '--check') {
      options.check = true;
      continue;
    }
    if (arg === '--app') {
      const value = argv[++i];
      if (!value) throw new Error('Missing value for --app.');
      options.appKey = value;
      continue;
    }
    if (arg === '--catalog') {
      const value = argv[++i];
      if (!value) throw new Error('Missing value for --catalog.');
      options.catalogPath = value;
      continue;
    }
    if (arg === '--out') {
      const value = argv[++i];
      if (!value) throw new Error('Missing value for --out.');
      options.outPath = value;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function printHelp() {
  console.log(`Usage: node scripts/export-identity-app-catalog.mjs [--app <key>] [--out <path>] [--catalog <path>] [--with-source] [--check]

Writes a static identity-app catalog snapshot from deployment/apps.json:
  - schemaVersion
  - one entry per catalog app: appId, sourcePath, packageName, sourceVersion, appKind, releaseEligible, deploymentProfile

The default output omits sourceCommit and exportedAt so the committed file stays stable.
--with-source adds sourceCommit (git HEAD, 40 lowercase hex characters) and exportedAt for build artifacts.
--check compares the file at --out (default deployment/identity-app-catalog.json) with a fresh static export and exits non-zero on drift. It does not write.

sourceVersion is the app package.json version.
Unknown --app keys fail closed. The default output is deployment/identity-app-catalog.json.

Exit codes: 0 success, 1 validation failure, 2 unexpected error.
`);
}

/**
 * @param {string} repoRoot
 */
async function readSourceCommit(repoRoot) {
  let stdout;
  try {
    const result = await execFileAsync('git', ['rev-parse', 'HEAD'], {
      cwd: repoRoot,
    });
    stdout = result.stdout;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new AppCatalogError(
      'SOURCE_COMMIT_UNAVAILABLE',
      `Could not read git HEAD: ${message}`,
    );
  }
  const sourceCommit = stdout.trim();
  if (!COMMIT_PATTERN.test(sourceCommit)) {
    throw new AppCatalogError(
      'INVALID_SOURCE_COMMIT',
      `git rev-parse HEAD returned ${JSON.stringify(sourceCommit)}; expected 40 lowercase hex characters.`,
      { sourceCommit },
    );
  }
  return sourceCommit;
}

/**
 * @param {string} repoRoot
 * @param {string} appId
 * @param {string} sourcePath
 */
async function readSourceVersion(repoRoot, appId, sourcePath) {
  const packageJsonPath = path.join(repoRoot, sourcePath, 'package.json');
  const packageJson = JSON.parse(await readFile(packageJsonPath, 'utf8'));
  const sourceVersion = packageJson?.version;
  if (typeof sourceVersion !== 'string' || sourceVersion.trim() === '') {
    throw new AppCatalogError(
      'INVALID_SOURCE_VERSION',
      `Application "${appId}" package.json is missing a non-empty version.`,
      { appId, sourcePath },
    );
  }
  if (sourceVersion !== sourceVersion.trim() || sourceVersion.length > 128) {
    throw new AppCatalogError(
      'INVALID_SOURCE_VERSION',
      `Application "${appId}" version ${JSON.stringify(sourceVersion)} must be a non-empty string of at most 128 characters without surrounding whitespace.`,
      { appId, sourcePath, sourceVersion },
    );
  }
  return sourceVersion;
}

/**
 * @param {string} repoRoot
 * @param {{ catalogPath?: string, appKey?: string, withSource?: boolean }} options
 */
async function buildSnapshot(repoRoot, options) {
  const catalog = await readAppCatalog(repoRoot, {
    catalogPath: options.catalogPath ?? CATALOG_RELATIVE_PATH,
  });
  const sourceCommit = options.withSource
    ? await readSourceCommit(repoRoot)
    : undefined;
  const appIds = options.appKey
    ? [resolveApp(catalog, options.appKey).appKey]
    : Object.keys(catalog.apps).sort();

  const apps = [];
  for (const appId of appIds) {
    const entry = catalog.apps[appId];
    /** @type {Record<string, unknown>} */
    const app = {
      appId,
      sourcePath: entry.path,
      packageName: entry.packageName,
      sourceVersion: await readSourceVersion(repoRoot, appId, entry.path),
      appKind: entry.appKind,
      releaseEligible: entry.releaseEligible,
      deploymentProfile: entry.deploymentProfile,
    };
    if (sourceCommit !== undefined) {
      app.sourceCommit = sourceCommit;
    }
    apps.push(app);
  }

  /** @type {Record<string, unknown>} */
  const snapshot = {
    schemaVersion: SCHEMA_VERSION,
  };
  if (sourceCommit !== undefined) {
    snapshot.sourceCommit = sourceCommit;
    snapshot.exportedAt = new Date().toISOString();
  }
  snapshot.apps = apps;
  return snapshot;
}

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function canonicalize(value) {
  if (Array.isArray(value)) return value.map((item) => canonicalize(item));
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonicalize(
        /** @type {Record<string, unknown>} */ (value)[key],
      );
    }
    return sorted;
  }
  return value;
}

/**
 * @param {string} file
 * @param {Record<string, unknown>} snapshot
 * @param {string} displayPath
 */
async function assertMatchesCommitted(file, snapshot, displayPath) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    if (code === 'ENOENT') {
      throw new AppCatalogError(
        'IDENTITY_CATALOG_MISSING',
        `Identity app catalog not found at ${displayPath}. Export the static catalog before checking it.`,
        { out: displayPath },
      );
    }
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new AppCatalogError(
      'CATALOG_DRIFT',
      `Identity app catalog ${displayPath} is not valid JSON: ${/** @type {Error} */ (error).message}`,
      { out: displayPath },
    );
  }
  if (
    JSON.stringify(canonicalize(parsed)) !==
    JSON.stringify(canonicalize(snapshot))
  ) {
    throw new AppCatalogError(
      'CATALOG_DRIFT',
      `Identity app catalog at ${displayPath} does not match a fresh static export. Re-export without --with-source.`,
      { out: displayPath },
    );
  }
}

/**
 * @param {string} outAbsolute
 */
function displayOut(outAbsolute) {
  const outRelative = path.relative(ROOT, outAbsolute).replaceAll('\\', '/');
  return outRelative.startsWith('..') ? outAbsolute : outRelative;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.check && options.withSource) {
    throw new AppCatalogError(
      'INVALID_ARGUMENTS',
      '--check compares the static catalog and cannot be combined with --with-source.',
    );
  }
  if (options.check && options.appKey) {
    throw new AppCatalogError(
      'INVALID_ARGUMENTS',
      '--check compares the full catalog and cannot be combined with --app.',
    );
  }

  const snapshot = await buildSnapshot(ROOT, {
    catalogPath: options.catalogPath,
    appKey: options.appKey,
    withSource: options.withSource === true,
  });
  const outAbsolute = path.resolve(ROOT, options.outPath ?? DEFAULT_OUT);
  const out = displayOut(outAbsolute);
  const appIds = /** @type {Array<{ appId: string }>} */ (snapshot.apps).map(
    (app) => app.appId,
  );

  if (options.check) {
    await assertMatchesCommitted(outAbsolute, snapshot, out);
    console.log(
      JSON.stringify(
        {
          ok: true,
          check: true,
          out,
          schemaVersion: snapshot.schemaVersion,
          apps: appIds,
        },
        null,
        2,
      ),
    );
    return;
  }

  await mkdir(path.dirname(outAbsolute), { recursive: true });
  await writeFile(
    outAbsolute,
    `${JSON.stringify(snapshot, null, 2)}\n`,
    'utf8',
  );
  /** @type {Record<string, unknown>} */
  const result = {
    ok: true,
    out,
    schemaVersion: snapshot.schemaVersion,
    apps: appIds,
  };
  if (options.withSource) {
    result.sourceCommit = snapshot.sourceCommit;
  }
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  if (error instanceof AppCatalogError) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          code: error.code,
          message: error.message,
          details: error.details,
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
    return;
  }
  console.error(error instanceof Error ? error.stack || error.message : error);
  process.exitCode = 2;
});
