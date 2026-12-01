#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppCatalogError, resolveAppFromRepo } from './lib/app-catalog.mjs';
import {
  AppArtifactError,
  ciBuildAttestation,
  defaultArtifactDir,
  normalizeRequestedAppKey,
  publishBundleArtifact,
} from './lib/app-artifact.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  /** @type {{ appKey?: string, target: string, fromTar?: string, out?: string, help?: boolean }} */
  const options = { target: 'linux-x64' };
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
    if (arg === '--target') {
      const value = argv[++index];
      if (!value) {
        throw new AppArtifactError(
          'INVALID_ARGUMENTS',
          'Missing value for --target.',
        );
      }
      options.target = value;
      continue;
    }
    if (arg === '--from-tar') {
      const value = argv[++index];
      if (!value) {
        throw new AppArtifactError(
          'INVALID_ARGUMENTS',
          'Missing value for --from-tar.',
        );
      }
      options.fromTar = value;
      continue;
    }
    if (arg === '--out') {
      const value = argv[++index];
      if (!value) {
        throw new AppArtifactError(
          'INVALID_ARGUMENTS',
          'Missing value for --out.',
        );
      }
      options.out = value;
      continue;
    }
    throw new AppArtifactError('INVALID_ARGUMENTS', `Unknown argument: ${arg}`);
  }
  return options;
}

function printHelp() {
  console.log(`Usage: node scripts/build-app-artifact.mjs --app <key> [--target linux-x64] [--from-tar <dist.tar.gz>] [--out <dir>]

Resolves the app from deployment/apps.json, builds a deployment bundle, and writes an immutable artifact directory.

Default target is linux-x64. The build command is:
  pnpm --filter <package> build -- --tar --target <target>

The bundle is copied from packages/apps/app-<key>/storage/exports/dist.tar.gz into:
  packages/apps/app-<key>/storage/artifacts/<appId>/<version>/

That directory contains dist.tar.gz, manifest.json (the 18 PRD fields), sbom.cdx.json (CycloneDX), and identity-app-catalog.json exported with --with-source.

artifactType is "bundle". artifactDigest is sha256:<hex> of dist.tar.gz. buildAttestation is null for a local build (NOT RUN). GitHub Actions fills it from GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_REF_NAME, GITHUB_ACTOR, and GITHUB_WORKFLOW_REF, and signs it when APP_ARTIFACT_ATTESTATION_PRIVATE_KEY is set.

--from-tar skips the package build and assembles the artifact from an existing dist.tar.gz. Same version with a different digest is refused.

--app demo selects enterprise-demo. Exit codes: 0 success, 1 validation failure, 2 unexpected error.
`);
}

/**
 * @param {string} command
 * @param {string[]} args
 * @param {{ shell?: boolean }} [options]
 */
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: options.shell === true,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  };
}

/**
 * @param {string[]} args
 */
function git(args) {
  const result = run('git', args);
  if (result.status !== 0) {
    throw new AppArtifactError(
      'GIT_METADATA_UNAVAILABLE',
      (
        result.stderr ||
        result.stdout ||
        result.error?.message ||
        'git failed'
      ).trim(),
      { args },
    );
  }
  return result.stdout.trim();
}

/**
 * @param {string} appKey
 */
async function exportCatalog(appKey) {
  const directory = await mkdtemp(path.join(tmpdir(), 'app-artifact-catalog-'));
  const outFile = path.join(directory, 'identity-app-catalog.json');
  try {
    const script = path.join(
      ROOT,
      'scripts',
      'export-identity-app-catalog.mjs',
    );
    const result = run(process.execPath, [
      script,
      '--app',
      appKey,
      '--with-source',
      '--out',
      outFile,
    ]);
    if (result.status !== 0) {
      throw new AppArtifactError(
        'CATALOG_EXPORT_FAILED',
        (
          result.stderr ||
          result.stdout ||
          result.error?.message ||
          'identity catalog export failed'
        ).trim(),
      );
    }
    return JSON.parse(await readFile(outFile, 'utf8'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/**
 * @param {string} packageName
 * @param {string} target
 */
function runPackageBuild(packageName, target) {
  console.error(
    `Building ${packageName} for ${target} (pnpm --filter ${packageName} build -- --tar --target ${target})`,
  );
  const result = run(
    'pnpm',
    ['--filter', packageName, 'build', '--', '--tar', '--target', target],
    { shell: process.platform === 'win32' },
  );
  const output = `${result.stdout}${result.stderr}`;
  if (output)
    process.stderr.write(output.endsWith('\n') ? output : `${output}\n`);
  if (result.status !== 0) {
    throw new AppArtifactError(
      'BUILD_FAILED',
      `pnpm build --tar failed for ${packageName} with status ${result.status}.`,
      { packageName, target, status: result.status },
    );
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (!options.appKey) {
    throw new AppArtifactError(
      'INVALID_ARGUMENTS',
      'Missing --app <key>. Use --help for usage.',
    );
  }
  if (!options.target.trim()) {
    throw new AppArtifactError(
      'INVALID_ARGUMENTS',
      '--target must be non-empty.',
    );
  }
  const appKey = normalizeRequestedAppKey(options.appKey);
  const app = await resolveAppFromRepo(ROOT, appKey);
  const appRoot = path.join(ROOT, app.path);
  const packageJson = JSON.parse(
    await readFile(path.join(appRoot, 'package.json'), 'utf8'),
  );
  const templatePackage = packageJson?.nocobase?.templatePackage;
  const templateVersion = packageJson?.nocobase?.defaultTemplateVersion;
  if (
    typeof packageJson.version !== 'string' ||
    packageJson.version.trim() === ''
  ) {
    throw new AppArtifactError(
      'APP_VERSION_MISSING',
      `Application "${app.appKey}" package.json is missing a version.`,
    );
  }
  if (typeof templatePackage !== 'string' || templatePackage.trim() === '') {
    throw new AppArtifactError(
      'TEMPLATE_METADATA_MISSING',
      `Application "${app.appKey}" package.json is missing nocobase.templatePackage.`,
    );
  }
  if (typeof templateVersion !== 'string' || templateVersion.trim() === '') {
    throw new AppArtifactError(
      'TEMPLATE_METADATA_MISSING',
      `Application "${app.appKey}" package.json is missing nocobase.defaultTemplateVersion.`,
    );
  }
  if (!options.fromTar) runPackageBuild(app.packageName, options.target);
  const tarPath = path.resolve(
    options.fromTar ?? path.join(appRoot, 'storage', 'exports', 'dist.tar.gz'),
  );
  const rootPackage = JSON.parse(
    await readFile(path.join(ROOT, 'package.json'), 'utf8'),
  );
  const declaredPnpm = String(rootPackage.packageManager ?? '').match(
    /^pnpm@(.+)$/,
  )?.[1];
  const pnpm = run('pnpm', ['--version'], {
    shell: process.platform === 'win32',
  });
  const pnpmVersion =
    pnpm.status === 0 && pnpm.stdout.trim() ? pnpm.stdout.trim() : declaredPnpm;
  if (!pnpmVersion) {
    throw new AppArtifactError(
      'PNPM_VERSION_UNAVAILABLE',
      'Could not read the pnpm version from the CLI or the root packageManager field.',
    );
  }
  const catalog = await exportCatalog(app.appKey);
  const buildTimestamp = new Date().toISOString();
  const published = await publishBundleArtifact({
    tarPath,
    destination: options.out
      ? path.resolve(options.out)
      : defaultArtifactDir(appRoot, app.appKey, packageJson.version),
    appId: app.appKey,
    packageName: app.packageName,
    appVersion: packageJson.version,
    sourceRepo: git(['remote', 'get-url', 'origin']),
    sourceBranch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
    sourceCommit: git(['rev-parse', 'HEAD']),
    buildRunId:
      process.env.GITHUB_RUN_ID ||
      `local-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`,
    buildTimestamp,
    nodeVersion: process.version,
    pnpmVersion,
    templatePackage,
    templateVersion,
    catalog,
    buildAttestation: ciBuildAttestation(),
  });
  const attestation = published.manifest.buildAttestation;
  const signature =
    attestation &&
    typeof attestation === 'object' &&
    typeof attestation.signature === 'string'
      ? attestation.signature.trim()
      : '';
  console.error(
    signature
      ? 'buildAttestation was signed with the configured private key.'
      : attestation != null
        ? 'buildAttestation was filled from the CI environment and is unsigned. An unsigned attestation is not Gate PASS evidence.'
        : 'buildAttestation is null. Phase 2 CI fills it; this local build records attestation as NOT RUN.',
  );
  console.log(
    JSON.stringify(
      {
        ok: true,
        appId: app.appKey,
        artifactDir: published.artifactDir,
        artifactDigest: published.artifactDigest,
        buildAttestation: signature
          ? 'signed'
          : attestation != null
            ? 'unsigned'
            : 'NOT RUN',
      },
      null,
      2,
    ),
  );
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
