// STAB-09 integration E2E harness (skeleton).
//
// Required topology, all of it isolated from enterprise production:
//   Control (Releases / enterprise deployment) + Worker + Identity Hub + PostgreSQL + Host Docker
//
// This file prints E01–E14 and exits nonzero unless the caller asked for --help.
// Missing Docker, Host, Hub, Worker, Control, or Postgres is BLOCKED.
// Setting the variables does not execute the scenario. Stub lines are not PASS.
// There is no continue-on-error path and no successful exit that could fake a green Gate.

import { appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const STEPS = [
  [
    'E01',
    'Start Control, Host, Worker, and Identity Hub; migrate; create users and permissions',
  ],
  [
    'E02',
    'Register the app, test production environment, trusted CI source, artifacts v1 and v2, and releases',
  ],
  ['E03', 'Create the Binding (pending, no success pointer)'],
  [
    'E04',
    'Request the v1 deployment (production stays unapproved; Host unchanged)',
  ],
  ['E05', 'Approve as a separate approver and trigger stage-two admission'],
  [
    'E06',
    'Trigger the same admission from the API and the Worker concurrently',
  ],
  ['E07', 'Request, approve, and deploy v2 under the same policy'],
  ['E08', 'Roll back from D1 and record rollback source and target'],
  ['E09', 'Start a deployment with a deterministic failure'],
  ['E10', 'Clear the fault and retry on a new Attempt'],
  ['E11', 'Inject a response or writeback failure after a real deployment'],
  ['E12', 'Restart Worker and Control and reconcile from Host observation'],
  [
    'E13',
    'Check queue pressure, cross-permission negatives, and history queries',
  ],
  ['E14', 'Write the acceptance report and clean up isolated resources'],
];

const REQUIRED_ENV = [
  [
    'STABILIZATION_CONTROL_URL',
    'Control URL is missing (STABILIZATION_CONTROL_URL).',
  ],
  [
    'STABILIZATION_WORKER_URL',
    'Worker URL is missing (STABILIZATION_WORKER_URL).',
  ],
  [
    'STABILIZATION_IDENTITY_HUB_URL',
    'Identity Hub URL is missing (STABILIZATION_IDENTITY_HUB_URL).',
  ],
  [
    'STABILIZATION_POSTGRES_URL',
    'PostgreSQL URL for the isolated E2E database is missing (STABILIZATION_POSTGRES_URL).',
  ],
  [
    'STABILIZATION_HOST_DOCKER',
    'Host Docker endpoint is missing (STABILIZATION_HOST_DOCKER). A Docker CLI on PATH is not the deployment Host.',
  ],
];

const help = `STAB-09 stabilization E2E harness

Required topology:
  Control + Worker + Identity Hub + PostgreSQL + Host Docker

The Host is the deployment runtime (digest-addressed Docker). It is not the developer machine and not a local database used for unit tests.

Environment (all required, read from the process environment only):
  STABILIZATION_CONTROL_URL
  STABILIZATION_WORKER_URL
  STABILIZATION_IDENTITY_HUB_URL
  STABILIZATION_POSTGRES_URL
  STABILIZATION_HOST_DOCKER

The Docker CLI must also answer \`docker info\`. This script does not start the topology.

Steps:
${STEPS.map(([id, name]) => `  ${id}  ${name}`).join('\n')}

Exit status:
  0  --help only
  1  BLOCKED (missing topology, or topology present but steps are still stubs)

A nonzero exit is the expected result until a pre-production topology runs the real scenario.
Stabilization Gate stays NOT PASS. M1 stays locked.
`;

function writeSummary(lines) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  appendFileSync(file, `${lines.join('\n')}\n`, 'utf8');
}

function dockerCliReady() {
  const result = spawnSync('docker', ['info'], {
    encoding: 'utf8',
    timeout: 8000,
    windowsHide: true,
  });
  if (result.error) return false;
  return result.status === 0;
}

function missingReasons() {
  const reasons = [];
  for (const [name, reason] of REQUIRED_ENV) {
    const value = process.env[name];
    if (typeof value !== 'string' || value.trim() === '') reasons.push(reason);
  }
  if (!dockerCliReady()) {
    reasons.push(
      'Docker CLI is missing or `docker info` failed, so Host Docker is not reachable.',
    );
  }
  return reasons;
}

function emit(line) {
  process.stderr.write(`${line}\n`);
}

function failClosed(reasons) {
  emit('BLOCKED: STAB-09 E2E did not run.');
  emit(
    'Required topology: Control + Worker + Identity Hub + PostgreSQL + Host Docker.',
  );
  for (const reason of reasons) emit(`BLOCKED: ${reason}`);
  for (const [id, name] of STEPS) emit(`${id} ${name} BLOCKED`);
  emit('BLOCKED: E01–E14 were not executed. This output is not PASS.');
  emit('Stabilization Gate NOT PASS. M1 is not unlocked.');
  writeSummary([
    '## STAB-09 E2E',
    '',
    'BLOCKED: STAB-09 E2E did not run.',
    '',
    'Required topology: Control + Worker + Identity Hub + PostgreSQL + Host Docker.',
    '',
    ...reasons.map((reason) => `- BLOCKED: ${reason}`),
    '',
    'E01–E14 were not executed. Stabilization Gate is NOT PASS. M1 is not unlocked.',
  ]);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(help);
  process.exit(0);
}
if (args.length > 0) {
  console.error(`Unknown argument: ${args[0]}`);
  console.error('Run: node scripts/stabilization-e2e.mjs --help');
  process.exit(1);
}

const reasons = missingReasons();
if (reasons.length > 0) failClosed(reasons);

for (const [id, name] of STEPS) emit(`${id} ${name} STUB`);
emit(
  'BLOCKED: topology variables are set, but this harness does not execute E01–E14. Stub lines are not PASS.',
);
emit('Stabilization Gate NOT PASS. M1 is not unlocked.');
writeSummary([
  '## STAB-09 E2E',
  '',
  'BLOCKED: topology variables are set, but E01–E14 are stubs and were not executed.',
  '',
  'Stabilization Gate is NOT PASS. M1 is not unlocked.',
]);
process.exit(1);
