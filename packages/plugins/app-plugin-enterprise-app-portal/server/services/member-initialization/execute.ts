import type { MemberIdentity } from './identity.js';
import {
  keyPolicyBlock,
  tokenPolicyBlock,
  type KeyPolicy,
  type ModelNames,
  type TokenPolicy,
} from './policy.js';
import { aggregateStatus, type StepView } from './aggregate.js';

export interface InitEffects {
  octopWrites: number;
  issuedTokens: number;
  userPosts: number;
  spaceWrites: number;
  keyWrites: number;
  modelWrites: number;
  probeCalls: number;
  replayedOctopCreates: number;
}

export interface OctopPortResult {
  readonly state: 'VERIFIED' | 'FAILED' | 'UNKNOWN' | 'PENDING';
  readonly errorCode?: string;
}

export interface RemoteResult {
  readonly state: 'VERIFIED' | 'FAILED' | 'UNKNOWN' | 'BLOCKED' | 'PENDING';
  readonly errorCode?: string;
  readonly remoteId?: string;
  readonly homeTenantId?: string;
  /** True when the remote user already existed and was adopted. */
  readonly reused?: boolean;
}

export interface ModelPortResult {
  readonly chatVerified: boolean;
  readonly visionVerified: boolean;
  readonly embeddingVerified: boolean;
  readonly rerankVerified: boolean;
  readonly sharedChatVision: boolean;
  readonly createdModels: number;
}

export interface MemberInitPorts {
  runOctop?: () => Promise<OctopPortResult>;
  issueModelKey?: () => Promise<RemoteResult>;
  createWeKnoraUser?: () => Promise<RemoteResult>;
  readSpace?: () => Promise<
    RemoteResult & { readonly employeeIsOwner?: boolean }
  >;
  issueSpaceKey?: () => Promise<RemoteResult>;
  configureModels?: () => Promise<ModelPortResult>;
}

export interface ExecuteInitInput {
  readonly mode: 'resourcesOnly' | 'grantAndInitialize';
  readonly identity: MemberIdentity;
  readonly appAuthorized: boolean;
  readonly bindingPresent: boolean;
  readonly probeEnabled: boolean;
  readonly hasProbeEvidence: boolean;
  readonly tokenPolicy: TokenPolicy | null;
  readonly issuerGroups: readonly string[];
  readonly keyPolicy: KeyPolicy | null;
  readonly ownerConfirmed: boolean;
  readonly serviceRole: 'admin' | 'owner' | 'none';
  readonly modelNames: ModelNames | null;
  readonly existingProvenKey: boolean;
  readonly boundUserName: string | null;
  readonly boundEmail: string | null;
  readonly duplicateEmployeeNo: boolean;
}

export interface ExecuteInitResult {
  readonly status: string;
  readonly steps: StepView[];
  readonly effects: InitEffects;
}

function step(
  stepKey: string,
  action: StepView['action'],
  state: string,
  errorCode?: string,
  nextAction = 'NONE',
): StepView {
  return {
    stepKey,
    action,
    state,
    attempt: 1,
    ...(errorCode ? { errorCode } : {}),
    retryable: state === 'FAILED',
    nextAction:
      state === 'UNKNOWN'
        ? 'RECHECK'
        : state === 'BLOCKED'
          ? nextAction
          : nextAction,
  };
}

function emptyEffects(): InitEffects {
  return {
    octopWrites: 0,
    issuedTokens: 0,
    userPosts: 0,
    spaceWrites: 0,
    keyWrites: 0,
    modelWrites: 0,
    probeCalls: 0,
    replayedOctopCreates: 0,
  };
}

export async function executeInitialization(
  input: ExecuteInitInput,
  ports: MemberInitPorts,
): Promise<ExecuteInitResult> {
  const steps: StepView[] = [];
  const effects = emptyEffects();
  const requiredModels = input.modelNames
    ? [
        input.modelNames.chat,
        input.modelNames.vision,
        input.modelNames.embedding,
        input.modelNames.rerank,
      ]
    : [];

  if (input.mode === 'grantAndInitialize') {
    if (!ports.runOctop) {
      steps.push(
        step('OCTOP', 'BLOCK', 'BLOCKED', 'CONFIG_MISSING', 'FIX_CONFIG'),
      );
    } else {
      const octop = await ports.runOctop();
      effects.octopWrites += 1;
      steps.push(
        step(
          'OCTOP',
          'CREATE',
          octop.state,
          octop.errorCode,
          octop.state === 'UNKNOWN' ? 'RECHECK' : 'NONE',
        ),
      );
    }
  } else {
    steps.push(step('OCTOP', 'SKIP', 'SKIPPED'));
  }

  const identityBlocked = input.identity.identity !== 'VERIFIED';
  const weknoraBlocked =
    identityBlocked ||
    !input.appAuthorized ||
    !input.bindingPresent ||
    !input.identity.employeeNo ||
    !input.identity.email ||
    input.duplicateEmployeeNo;

  if (weknoraBlocked) {
    const code = !input.bindingPresent
      ? 'WK_INSTANCE_UNBOUND'
      : !input.identity.employeeNo
        ? 'EMPLOYEE_NO_MISSING'
        : !input.identity.email
          ? 'EMAIL_MISSING'
          : input.duplicateEmployeeNo
            ? 'USER_CONFLICT'
            : 'IDENTITY_UNVERIFIED';
    steps.push(step('WK_USER', 'BLOCK', 'BLOCKED', code, 'RESOLVE_IDENTITY'));
    steps.push(step('WK_SPACE', 'BLOCK', 'BLOCKED', code, 'RESOLVE_IDENTITY'));
    steps.push(step('WK_KEY', 'BLOCK', 'BLOCKED', code, 'RESOLVE_IDENTITY'));
  } else if (
    input.boundUserName &&
    input.boundUserName !== input.identity.employeeNo
  ) {
    steps.push(
      step('WK_USER', 'BLOCK', 'BLOCKED', 'USER_CONFLICT', 'RESOLVE_IDENTITY'),
    );
    steps.push(
      step('WK_SPACE', 'BLOCK', 'BLOCKED', 'USER_CONFLICT', 'RESOLVE_IDENTITY'),
    );
    steps.push(
      step('WK_KEY', 'BLOCK', 'BLOCKED', 'USER_CONFLICT', 'RESOLVE_IDENTITY'),
    );
  } else if (input.boundEmail && input.boundEmail !== input.identity.email) {
    steps.push(
      step('WK_USER', 'BLOCK', 'BLOCKED', 'USER_CONFLICT', 'RESOLVE_IDENTITY'),
    );
    steps.push(
      step('WK_SPACE', 'BLOCK', 'BLOCKED', 'USER_CONFLICT', 'RESOLVE_IDENTITY'),
    );
    steps.push(
      step('WK_KEY', 'BLOCK', 'BLOCKED', 'USER_CONFLICT', 'RESOLVE_IDENTITY'),
    );
  } else {
    const created = await ports.createWeKnoraUser?.();
    if (!created) {
      steps.push(
        step('WK_USER', 'BLOCK', 'BLOCKED', 'CONFIG_MISSING', 'FIX_CONFIG'),
      );
      steps.push(
        step('WK_SPACE', 'BLOCK', 'BLOCKED', 'CONFIG_MISSING', 'FIX_CONFIG'),
      );
      steps.push(
        step('WK_KEY', 'BLOCK', 'BLOCKED', 'CONFIG_MISSING', 'FIX_CONFIG'),
      );
    } else {
      effects.userPosts +=
        created.state === 'VERIFIED' && !created.reused && !input.boundUserName
          ? 1
          : 0;
      steps.push(
        step(
          'WK_USER',
          created.reused || input.boundUserName ? 'REUSE' : 'CREATE',
          created.state,
          created.errorCode,
        ),
      );
      if (created.state !== 'VERIFIED') {
        steps.push(
          step(
            'WK_SPACE',
            'BLOCK',
            'BLOCKED',
            created.errorCode ?? 'WAIT_SPACE',
          ),
        );
        steps.push(
          step('WK_KEY', 'BLOCK', 'BLOCKED', created.errorCode ?? 'WAIT_SPACE'),
        );
      } else {
        const space = await ports.readSpace?.();
        if (!space || space.state !== 'VERIFIED' || !space.employeeIsOwner) {
          steps.push(
            step(
              'WK_SPACE',
              'BLOCK',
              'BLOCKED',
              space?.errorCode ?? 'WAIT_SPACE',
              'RECHECK',
            ),
          );
          steps.push(
            step('WK_KEY', 'BLOCK', 'BLOCKED', 'WAIT_SPACE', 'RECHECK'),
          );
        } else {
          effects.spaceWrites += 0;
          steps.push(step('WK_SPACE', 'REUSE', 'VERIFIED'));
          const scope = keyPolicyBlock(input.keyPolicy);
          if (scope || !input.ownerConfirmed) {
            steps.push(
              step(
                'WK_KEY',
                'BLOCK',
                'BLOCKED',
                scope ?? 'WAIT_OWNER',
                scope ? 'FIX_CONFIG' : 'ASK_OWNER',
              ),
            );
          } else {
            const key = await ports.issueSpaceKey?.();
            effects.keyWrites += key?.state === 'VERIFIED' ? 1 : 0;
            steps.push(
              step(
                'WK_KEY',
                'CREATE',
                key?.state ?? 'BLOCKED',
                key?.errorCode ?? (key ? undefined : 'CONFIG_MISSING'),
                'ASK_OWNER',
              ),
            );
          }
        }
      }
    }
  }

  const spaceReady = steps.some(
    (item) => item.stepKey === 'WK_SPACE' && item.state === 'VERIFIED',
  );
  const policyCode = tokenPolicyBlock(
    input.tokenPolicy,
    input.issuerGroups,
    requiredModels,
  );
  const identityReady =
    input.identity.identity === 'VERIFIED' &&
    Boolean(input.identity.employeeNo && input.identity.email);

  if (!identityReady) {
    steps.push(
      step(
        'KEY',
        'BLOCK',
        'BLOCKED',
        'IDENTITY_UNVERIFIED',
        'RESOLVE_IDENTITY',
      ),
    );
  } else if (input.existingProvenKey) {
    steps.push(step('KEY', 'REUSE', 'VERIFIED'));
  } else if (policyCode) {
    steps.push(step('KEY', 'BLOCK', 'BLOCKED', policyCode, 'FIX_CONFIG'));
  } else if (!input.modelNames) {
    steps.push(step('KEY', 'BLOCK', 'BLOCKED', 'MODEL_MISSING', 'FIX_CONFIG'));
  } else {
    const issued = await ports.issueModelKey?.();
    const state = issued?.state ?? 'BLOCKED';
    if (state === 'VERIFIED' && !issued?.reused) effects.issuedTokens += 1;
    steps.push(
      step(
        'KEY',
        issued?.reused ? 'REUSE' : 'CREATE',
        state,
        state === 'VERIFIED'
          ? undefined
          : (issued?.errorCode ?? 'CONFIG_MISSING'),
      ),
    );
  }

  const keyReady = steps.some(
    (item) => item.stepKey === 'KEY' && item.state === 'VERIFIED',
  );
  const probeReady = input.probeEnabled || input.hasProbeEvidence;
  const roleReady =
    input.serviceRole === 'admin' || input.serviceRole === 'owner';
  const modelCode = !keyReady
    ? 'NEW_API_REQUIRED'
    : !probeReady
      ? 'PROBE_DISABLED'
      : !spaceReady
        ? 'WAIT_SPACE'
        : !roleReady
          ? 'MODEL_ROLE_DENIED'
          : !input.modelNames
            ? 'MODEL_MISSING'
            : null;

  if (modelCode) {
    for (const key of [
      'MODEL_CHAT',
      'MODEL_VISION',
      'MODEL_EMBEDDING',
      'MODEL_RERANK',
      'DEFAULTS',
    ]) {
      steps.push(step(key, 'BLOCK', 'BLOCKED', modelCode, 'FIX_CONFIG'));
    }
  } else if (input.probeEnabled && ports.configureModels) {
    const models = await ports.configureModels();
    effects.probeCalls += 1;
    effects.modelWrites += models.createdModels;
    const names = input.modelNames!;
    const share = names.chat === names.vision && models.visionVerified;
    steps.push(
      step(
        'MODEL_CHAT',
        'CREATE',
        models.chatVerified ? 'VERIFIED' : 'FAILED',
        models.chatVerified ? undefined : 'PROBE_FAILED',
      ),
    );
    steps.push(
      step(
        'MODEL_VISION',
        share ? 'REUSE' : 'CREATE',
        models.visionVerified ? 'VERIFIED' : 'FAILED',
        models.visionVerified ? undefined : 'PROBE_FAILED',
      ),
    );
    steps.push(
      step(
        'MODEL_EMBEDDING',
        'CREATE',
        models.embeddingVerified ? 'VERIFIED' : 'FAILED',
        models.embeddingVerified ? undefined : 'PROBE_FAILED',
      ),
    );
    steps.push(
      step(
        'MODEL_RERANK',
        'CREATE',
        models.rerankVerified ? 'VERIFIED' : 'FAILED',
        models.rerankVerified ? undefined : 'PROBE_FAILED',
      ),
    );
    const verifiedModels = [
      models.chatVerified,
      models.visionVerified,
      models.embeddingVerified,
      models.rerankVerified,
    ].every(Boolean);
    steps.push(
      step(
        'DEFAULTS',
        verifiedModels ? 'UPDATE' : 'BLOCK',
        verifiedModels ? 'VERIFIED' : 'BLOCKED',
        verifiedModels ? undefined : 'PROBE_FAILED',
      ),
    );
  } else {
    for (const key of [
      'MODEL_CHAT',
      'MODEL_VISION',
      'MODEL_EMBEDDING',
      'MODEL_RERANK',
      'DEFAULTS',
    ]) {
      steps.push(step(key, 'REUSE', 'VERIFIED'));
    }
  }

  return { status: aggregateStatus(steps), steps, effects };
}
