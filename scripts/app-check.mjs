#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppCatalogError, resolveAppFromRepo } from './lib/app-catalog.mjs';
import {
  AppArtifactError,
  RELEASE_GATE_APP_KEYS,
  normalizeRequestedAppKey,
} from './lib/app-artifact.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_REPORT_DIR = path.join(
  ROOT,
  'reports',
  'enterprise-platform',
  'app-check',
);

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  /** @type {{ appKey?: string, target: string, reportDir: string, dryRun?: boolean, help?: boolean }} */
  const options = { target: 'linux-x64', reportDir: DEFAULT_REPORT_DIR };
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
    if (arg === '--report-dir') {
      const value = argv[++index];
      if (!value) {
        throw new AppArtifactError(
          'INVALID_ARGUMENTS',
          'Missing value for --report-dir.',
        );
      }
      options.reportDir = path.resolve(value);
      continue;
    }
    throw new AppArtifactError('INVALID_ARGUMENTS', `Unknown argument: ${arg}`);
  }
  return options;
}

function printHelp() {
  console.log(`Usage: node scripts/app-check.mjs [--app <key>] [--target linux-x64] [--report-dir <dir>] [--dry-run]

Runs the enterprise platform gate. With no --app, the product apps are identity-center, enterprise-portal, and meeting. enterprise-demo is not a gate target unless --app demo (or --app enterprise-demo).

Order, once per invocation for the shared steps and then per app:
  1. pnpm install --frozen-lockfile
  2. pnpm peers:check and pnpm deps:check when those root scripts exist
  3. pnpm --filter <pkg> lint
  4. pnpm --filter <pkg> format:check when the app defines it
  5. pnpm --filter <pkg> typecheck
  6. pnpm --filter <pkg> test
  7. node scripts/build-app-artifact.mjs --app <key> --target <target>
  8. node scripts/verify-app-artifact.mjs --dir <artifactDir>

test:e2e is probed and recorded as NOT RUN. A script that passes with --pass-with-no-tests is not pass evidence. buildAttestation stays null locally and is recorded as NOT RUN for Phase 2 CI.

One app failure does not stop the other apps. The process exits non-zero if any app failed. Each app writes reports/enterprise-platform/app-check/<appId>.md.

--dry-run resolves the apps, probes scripts, and writes the reports without install, lint, test, or build. Exit codes: 0 success, 1 a gate failed, 2 unexpected error.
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
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const output = `${stdout}${stderr}`;
  if (output) {
    process.stderr.write(output.endsWith('\n') ? output : `${output}\n`);
  }
  return {
    status: result.error ? 1 : (result.status ?? 1),
    stdout,
    stderr,
    output,
    error: result.error,
  };
}

/**
 * @param {string} text
 */
function tail(text) {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  return lines.slice(-15).join('\n');
}

/**
 * @param {Record<string, unknown>} packageJson
 */
function e2eStep(packageJson) {
  const scripts = packageJson.scripts;
  const command =
    scripts && typeof scripts === 'object'
      ? /** @type {Record<string, unknown>} */ (scripts)['test:e2e']
      : undefined;
  if (typeof command !== 'string') {
    return {
      name: 'test:e2e',
      result: 'NOT RUN',
      detail:
        'No test:e2e script. This is not pass evidence for an end-to-end gate.',
    };
  }
  const zeroTests = command.includes('--pass-with-no-tests');
  return {
    name: 'test:e2e',
    result: 'NOT RUN',
    detail: zeroTests
      ? `Script is "${command}". It would pass with zero tests (--pass-with-no-tests) and is not pass evidence.`
      : `Script is "${command}". This gate does not run it and does not treat it as pass evidence.`,
  };
}

/**
 * @param {{
 *   appId: string,
 *   packageName: string,
 *   appPath: string,
 *   overall: string,
 *   steps: Array<{ name: string, result: string, detail: string }>,
 * }} report
 */
function renderReport(report) {
  const rows = report.steps
    .map(
      (step) =>
        `| ${step.name} | ${step.result} | ${step.detail.replaceAll('|', '\\|').replaceAll('\n', '<br>')} |`,
    )
    .join('\n');
  return `# App check: ${report.appId}

Package \`${report.packageName}\` at \`${report.appPath}\`.

Overall: ${report.overall}

| Step | Result | Detail |
| --- | --- | --- |
${rows}

buildAttestation is null on a local bundle. Phase 2 CI fills it. This report records attestation as NOT RUN and does not treat a null attestation as pass evidence.

End-to-end coverage in this gate is NOT RUN. A test:e2e script that exits 0 because it passed with no tests is not evidence that an end-to-end suite ran.
`;
}

/**
 * @param {string} file
 */
async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  const requested = options.appKey
    ? [normalizeRequestedAppKey(options.appKey)]
    : [...RELEASE_GATE_APP_KEYS];
  const apps = [];
  for (const appKey of requested) {
    apps.push(await resolveAppFromRepo(ROOT, appKey));
  }
  const rootPackage = await readJson(path.join(ROOT, 'package.json'));
  const rootScripts = rootPackage.scripts ?? {};
  /** @type {Array<{ name: string, result: string, detail: string }>} */
  const shared = [];
  let sharedFailed = false;

  /**
   * @param {string} name
   * @param {string} command
   * @param {string[]} args
   * @param {boolean} enabled
   */
  function runShared(name, command, args, enabled) {
    if (sharedFailed) {
      shared.push({
        name,
        result: 'SKIPPED',
        detail: 'Skipped because an earlier shared step failed.',
      });
      return;
    }
    if (!enabled) {
      shared.push({
        name,
        result: 'SKIPPED',
        detail: `Root package.json has no ${name} script.`,
      });
      return;
    }
    if (options.dryRun) {
      shared.push({
        name,
        result: 'DRY RUN',
        detail: `${command} ${args.join(' ')} (once per invocation)`,
      });
      return;
    }
    const result = run(command, args, {
      shell: command === 'pnpm' && process.platform === 'win32',
    });
    if (result.status === 0) {
      shared.push({
        name,
        result: 'PASS',
        detail: `${command} ${args.join(' ')} (once per invocation)`,
      });
      return;
    }
    sharedFailed = true;
    shared.push({
      name,
      result: 'FAIL',
      detail: tail(
        result.output || result.error?.message || `exit ${result.status}`,
      ),
    });
  }

  runShared('install', 'pnpm', ['install', '--frozen-lockfile'], true);
  runShared(
    'peers:check',
    'pnpm',
    ['peers:check'],
    typeof rootScripts['peers:check'] === 'string',
  );
  runShared(
    'deps:check',
    'pnpm',
    ['deps:check'],
    typeof rootScripts['deps:check'] === 'string',
  );

  /** @type {Array<{ appId: string, overall: string, reportPath: string }>} */
  const summaries = [];
  await mkdir(options.reportDir, { recursive: true });

  for (const app of apps) {
    const packageJson = await readJson(
      path.join(ROOT, app.path, 'package.json'),
    );
    const scripts = packageJson.scripts ?? {};
    /** @type {Array<{ name: string, result: string, detail: string }>} */
    const steps = shared.map((step) => ({ ...step }));
    let failed = sharedFailed;

    /**
     * @param {string} name
     * @param {string[] | null} args
     * @param {string} [skipDetail]
     */
    function runFilter(name, args, skipDetail) {
      if (failed) {
        steps.push({
          name,
          result: 'SKIPPED',
          detail: 'Skipped because an earlier step failed.',
        });
        return null;
      }
      if (!args) {
        steps.push({
          name,
          result: 'SKIPPED',
          detail: skipDetail ?? `No ${name} script on ${app.packageName}.`,
        });
        return null;
      }
      if (options.dryRun) {
        steps.push({
          name,
          result: 'DRY RUN',
          detail: `pnpm ${args.join(' ')}`,
        });
        return null;
      }
      const result = run('pnpm', args, {
        shell: process.platform === 'win32',
      });
      if (result.status === 0) {
        steps.push({
          name,
          result: 'PASS',
          detail: `pnpm ${args.join(' ')}`,
        });
        return result;
      }
      failed = true;
      steps.push({
        name,
        result: 'FAIL',
        detail: tail(
          result.output || result.error?.message || `exit ${result.status}`,
        ),
      });
      return result;
    }

    runFilter(
      'lint',
      typeof scripts.lint === 'string'
        ? ['--filter', app.packageName, 'lint']
        : null,
    );
    runFilter(
      'format:check',
      typeof scripts['format:check'] === 'string'
        ? ['--filter', app.packageName, 'format:check']
        : null,
    );
    runFilter(
      'typecheck',
      typeof scripts.typecheck === 'string'
        ? ['--filter', app.packageName, 'typecheck']
        : null,
    );
    runFilter(
      'test',
      typeof scripts.test === 'string'
        ? ['--filter', app.packageName, 'test']
        : null,
    );

    /** @type {string | undefined} */
    let artifactDir;
    if (failed) {
      steps.push({
        name: 'build --tar',
        result: 'SKIPPED',
        detail: 'Skipped because an earlier step failed.',
      });
      steps.push({
        name: 'verify',
        result: 'SKIPPED',
        detail: 'Skipped because an earlier step failed.',
      });
    } else if (options.dryRun) {
      steps.push({
        name: 'build --tar',
        result: 'DRY RUN',
        detail: `node scripts/build-app-artifact.mjs --app ${app.appKey} --target ${options.target}`,
      });
      steps.push({
        name: 'verify',
        result: 'DRY RUN',
        detail: 'node scripts/verify-app-artifact.mjs --dir <artifactDir>',
      });
    } else {
      const build = run(process.execPath, [
        path.join(ROOT, 'scripts', 'build-app-artifact.mjs'),
        '--app',
        app.appKey,
        '--target',
        options.target,
      ]);
      if (build.status !== 0) {
        failed = true;
        steps.push({
          name: 'build --tar',
          result: 'FAIL',
          detail: tail(build.output || `exit ${build.status}`),
        });
        steps.push({
          name: 'verify',
          result: 'SKIPPED',
          detail: 'Skipped because the bundle build failed.',
        });
      } else {
        try {
          const parsed = JSON.parse(build.stdout);
          artifactDir =
            typeof parsed.artifactDir === 'string'
              ? parsed.artifactDir
              : undefined;
        } catch {
          artifactDir = undefined;
        }
        if (!artifactDir) {
          failed = true;
          steps.push({
            name: 'build --tar',
            result: 'FAIL',
            detail: 'Build exited 0 but did not print an artifactDir.',
          });
          steps.push({
            name: 'verify',
            result: 'SKIPPED',
            detail: 'Skipped because the artifact directory is unknown.',
          });
        } else {
          steps.push({
            name: 'build --tar',
            result: 'PASS',
            detail: artifactDir,
          });
          const verify = run(process.execPath, [
            path.join(ROOT, 'scripts', 'verify-app-artifact.mjs'),
            '--dir',
            artifactDir,
          ]);
          if (verify.status === 0) {
            steps.push({
              name: 'verify',
              result: 'PASS',
              detail: artifactDir,
            });
          } else {
            failed = true;
            steps.push({
              name: 'verify',
              result: 'FAIL',
              detail: tail(verify.output || `exit ${verify.status}`),
            });
          }
        }
      }
    }

    steps.push(e2eStep(packageJson));
    const overall =
      options.dryRun && !failed ? 'DRY RUN' : failed ? 'FAIL' : 'PASS';
    const reportPath = path.join(options.reportDir, `${app.appKey}.md`);
    await writeFile(
      reportPath,
      renderReport({
        appId: app.appKey,
        packageName: app.packageName,
        appPath: app.path,
        overall,
        steps,
      }),
      'utf8',
    );
    summaries.push({
      appId: app.appKey,
      overall,
      reportPath: path.relative(ROOT, reportPath).replaceAll('\\', '/'),
    });
  }

  const failedApps = summaries.filter((summary) => summary.overall === 'FAIL');
  console.log(
    JSON.stringify({ ok: failedApps.length === 0, apps: summaries }, null, 2),
  );
  if (failedApps.length > 0) process.exitCode = 1;
}

const invokedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() ===
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (invokedDirectly) {
  main().catch((error) => {
    if (
      error instanceof AppArtifactError ||
      error instanceof AppCatalogError ||
      error instanceof Error
    ) {
      const catalogError =
        error instanceof AppCatalogError || error instanceof AppArtifactError;
      if (catalogError) {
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
    }
    console.error(
      error instanceof Error ? error.stack || error.message : error,
    );
    process.exitCode =
      error instanceof Error && error.message.startsWith('Missing value')
        ? 1
        : 2;
  });
}
