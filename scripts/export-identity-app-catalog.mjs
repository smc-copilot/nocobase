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
  /** @type {{ appKey?: string, catalogPath?: string, outPath?: string, help?: boolean }} */
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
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
  console.log(`Usage: node scripts/export-identity-app-catalog.mjs [--app <key>] [--out <path>] [--catalog <path>]

Writes a versioned identity-app catalog snapshot from deployment/apps.json:
  - schemaVersion, sourceCommit (git HEAD), exportedAt
  - one entry per catalog app: appId, sourcePath, packageName, sourceVersion, sourceCommit

sourceVersion is the app package.json version. sourceCommit must be 40 lowercase hex characters.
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const catalog = await readAppCatalog(ROOT, {
    catalogPath: options.catalogPath ?? CATALOG_RELATIVE_PATH,
  });
  const sourceCommit = await readSourceCommit(ROOT);
  const appIds = options.appKey
    ? [resolveApp(catalog, options.appKey).appKey]
    : Object.keys(catalog.apps).sort();

  const apps = [];
  for (const appId of appIds) {
    const entry = catalog.apps[appId];
    apps.push({
      appId,
      sourcePath: entry.path,
      packageName: entry.packageName,
      sourceVersion: await readSourceVersion(ROOT, appId, entry.path),
      sourceCommit,
    });
  }

  const snapshot = {
    schemaVersion: SCHEMA_VERSION,
    sourceCommit,
    exportedAt: new Date().toISOString(),
    apps,
  };
  const outAbsolute = path.resolve(ROOT, options.outPath ?? DEFAULT_OUT);
  await mkdir(path.dirname(outAbsolute), { recursive: true });
  await writeFile(
    outAbsolute,
    `${JSON.stringify(snapshot, null, 2)}\n`,
    'utf8',
  );
  const outRelative = path.relative(ROOT, outAbsolute).replaceAll('\\', '/');
  console.log(
    JSON.stringify(
      {
        ok: true,
        out: outRelative.startsWith('..') ? outAbsolute : outRelative,
        schemaVersion: snapshot.schemaVersion,
        sourceCommit,
        apps: apps.map((app) => app.appId),
      },
      null,
      2,
    ),
  );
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
