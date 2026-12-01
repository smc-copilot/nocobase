#!/usr/bin/env node
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppCatalogError, resolveAppFromRepo } from './lib/app-catalog.mjs';
import {
  AppArtifactError,
  defaultArtifactDir,
  normalizeRequestedAppKey,
  verifyArtifactDirectory,
} from './lib/app-artifact.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  /** @type {{ appKey?: string, dir?: string, help?: boolean }} */
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--app') {
      const value = argv[++index];
      if (!value) {
        throw new AppArtifactError(
          'INVALID_ARGUMENTS',
          'Missing value for --app.',
        );
      }
      options.appKey = value;
      continue;
    }
    if (arg === '--dir') {
      const value = argv[++index];
      if (!value) {
        throw new AppArtifactError(
          'INVALID_ARGUMENTS',
          'Missing value for --dir.',
        );
      }
      options.dir = value;
      continue;
    }
    throw new AppArtifactError('INVALID_ARGUMENTS', `Unknown argument: ${arg}`);
  }
  return options;
}

function printHelp() {
  console.log(`Usage: node scripts/verify-app-artifact.mjs (--dir <artifactDir> | --app <key>)

Checks a bundle artifact directory:
  - dist.tar.gz has no .env*, config.yml, or storage/ outside dependency trees
  - member names and small text files do not contain a clear secret (password, secret, token, or a private key block); known dependency code paths still have their contents checked
  - JavaScript syntax checks use the workspace TypeScript from pnpm install --frozen-lockfile; without it heuristic findings stay errors
  - SHA-256 of dist.tar.gz matches manifest.artifactDigest
  - manifest.json has every PRD field; buildAttestation may be null (local builds, attestation NOT RUN)
  - when buildAttestation is present, its fields and signature are checked with APP_ARTIFACT_ATTESTATION_PUBLIC_KEY

--app reads the newest storage/artifacts/<appId>/<version>/ under that app. --app demo selects enterprise-demo.

Exit codes: 0 success, 1 verification failure, 2 unexpected error.
`);
}

/**
 * @param {string} appRoot
 * @param {string} appId
 * @param {string} version
 */
async function directoryTimestamp(appRoot, appId, version) {
  const dir = defaultArtifactDir(appRoot, appId, version);
  try {
    const manifest = JSON.parse(
      await readFile(path.join(dir, 'manifest.json'), 'utf8'),
    );
    const parsed = Date.parse(manifest?.buildTimestamp);
    if (!Number.isNaN(parsed)) return { dir, stamp: parsed };
  } catch {
    // Fall through to directory mtime when the manifest is unreadable.
  }
  const info = await stat(dir);
  return { dir, stamp: info.mtimeMs };
}

/**
 * @param {string} appRoot
 * @param {string} appId
 */
async function latestArtifactDir(appRoot, appId) {
  const root = path.join(appRoot, 'storage', 'artifacts', appId);
  let versions;
  try {
    versions = await readdir(root);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
      throw new AppArtifactError(
        'ARTIFACT_MISSING',
        `No artifact directory at ${root}. Build one with scripts/build-app-artifact.mjs.`,
        { appId },
      );
    }
    throw error;
  }
  if (versions.length === 0) {
    throw new AppArtifactError(
      'ARTIFACT_MISSING',
      `No versions under ${root}.`,
      { appId },
    );
  }
  /** @type {{ dir: string, stamp: number }} */
  let latest = { dir: '', stamp: -1 };
  for (const version of versions) {
    const candidate = await directoryTimestamp(appRoot, appId, version);
    if (candidate.stamp >= latest.stamp) latest = candidate;
  }
  return latest.dir;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.dir && options.appKey) {
    throw new AppArtifactError(
      'INVALID_ARGUMENTS',
      'Pass either --dir or --app, not both.',
    );
  }
  let artifactDir;
  if (options.dir) {
    artifactDir = path.resolve(options.dir);
  } else if (options.appKey) {
    const app = await resolveAppFromRepo(
      ROOT,
      normalizeRequestedAppKey(options.appKey),
    );
    artifactDir = await latestArtifactDir(
      path.join(ROOT, app.path),
      app.appKey,
    );
  } else {
    throw new AppArtifactError(
      'INVALID_ARGUMENTS',
      'Missing --dir <artifactDir> or --app <key>.',
    );
  }
  const errors = await verifyArtifactDirectory(artifactDir);
  if (errors.length > 0) {
    console.error(JSON.stringify({ ok: false, artifactDir, errors }, null, 2));
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify({ ok: true, artifactDir }, null, 2));
}

const invokedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() ===
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (invokedDirectly) {
  main().catch((error) => {
    if (error instanceof AppArtifactError || error instanceof AppCatalogError) {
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
    console.error(
      error instanceof Error ? error.stack || error.message : error,
    );
    process.exitCode = 2;
  });
}
