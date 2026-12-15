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
  defaultWrites: number;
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
  /** True when this call issued a WeKnora user-create POST. */
  readonly posted?: boolean;
}

export interface PurposeResult {
  readonly verified: boolean;
  readonly configured: boolean;
  readonly reused: boolean;
  readonly modelId?: string;
  readonly name?: string;
  readonly errorCode?: string;
}

export interface DefaultsResult {
  readonly state: 'VERIFIED' | 'BLOCKED' | 'FAILED' | 'UNKNOWN';
  readonly errorCode?: string;
  readonly matches: {
    readonly chat: boolean;
    readonly vision: boolean;
    readonly embedding: boolean;
    readonly rerank: boolean;
  };
  readonly configuredCount: number;
  readonly verifiedCount: number;
  readonly defaultWrites: number;
}

export interface ModelPortResult {
  readonly catalog?: RemoteResult;
  readonly chat?: PurposeResult;
  readonly vision?: PurposeResult;
  readonly embedding?: PurposeResult;
  readonly rerank?: PurposeResult;
  readonly defaults?: DefaultsResult;
  readonly createdModels: number;
  readonly modelWrites?: number;
  readonly probeCalls?: number;
  readonly sharedChatVision: boolean;
  readonly chatVerified: boolean;
  readonly visionVerified: boolean;
  readonly embeddingVerified: boolean;
  readonly rerankVerified: boolean;
}

export interface MemberInitPorts {
  runOctop?: () => Promise<OctopPortResult>;
  issueModelKey?: () => Promise<RemoteResult>;
  createWeKnoraUser?: () => Promise<RemoteResult>;
  readSpace?: () => Promise<
    RemoteResult & {
      readonly employeeIsOwner?: boolean;
      readonly managementIsOwner?: boolean;
      readonly managementRole?: 'admin' | 'owner' | 'none';
    }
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
    defaultWrites: 0,
    probeCalls: 0,
    replayedOctopCreates: 0,
  };
}

function purposeStep(key: string, result: PurposeResult): StepView {
  const state = result.verified
    ? 'VERIFIED'
    : result.errorCode
      ? result.errorCode === 'PROBE_FAILED'
        ? 'FAILED'
        : 'BLOCKED'
      : 'BLOCKED';
  return step(
    key,
    result.reused ? 'REUSE' : 'CREATE',
    state,
    result.verified ? undefined : (result.errorCode ?? 'PROBE_FAILED'),
  );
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
  let spaceManagementRole = input.serviceRole;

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
      effects.userPosts += created.posted
        ? 1
        : created.state === 'VERIFIED' &&
            !created.reused &&
            !input.boundUserName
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
          const spaceCode = space?.errorCode ?? 'WAIT_SPACE';
          steps.push(
            step('WK_SPACE', 'BLOCK', 'BLOCKED', spaceCode, 'RECHECK'),
          );
          steps.push(
            step(
              'WK_KEY',
              'BLOCK',
              'BLOCKED',
              spaceCode === 'WAIT_OWNER' ? 'WAIT_OWNER' : spaceCode,
              spaceCode === 'WAIT_OWNER' ? 'ASK_OWNER' : 'RECHECK',
            ),
          );
        } else {
          effects.spaceWrites += 0;
          steps.push(step('WK_SPACE', 'REUSE', 'VERIFIED'));
          if (space.managementRole) spaceManagementRole = space.managementRole;
          const scope = keyPolicyBlock(input.keyPolicy);
          const managementOwns =
            space.managementIsOwner ?? input.ownerConfirmed;
          if (scope || !managementOwns) {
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
            effects.keyWrites += key?.posted
              ? 1
              : key?.state === 'VERIFIED' && !key.reused
                ? 1
                : 0;
            steps.push(
              step(
                'WK_KEY',
                key?.reused ? 'REUSE' : 'CREATE',
                key?.state ?? 'BLOCKED',
                key?.errorCode ?? (key ? undefined : 'CONFIG_MISSING'),
                key?.state === 'BLOCKED' ? 'ASK_OWNER' : 'NONE',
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
    spaceManagementRole === 'admin' || spaceManagementRole === 'owner';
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

  const modelKeys = [
    'CATALOG',
    'MODEL_CHAT',
    'MODEL_VISION',
    'MODEL_EMBEDDING',
    'MODEL_RERANK',
    'DEFAULTS',
  ] as const;

  if (modelCode) {
    for (const key of modelKeys) {
      steps.push(step(key, 'BLOCK', 'BLOCKED', modelCode, 'FIX_CONFIG'));
    }
  } else if (!ports.configureModels) {
    for (const key of modelKeys) {
      steps.push(
        step(
          key,
          'BLOCK',
          'BLOCKED',
          'MODEL_EXECUTOR_UNAVAILABLE',
          'FIX_CONFIG',
        ),
      );
    }
  } else {
    const models = await ports.configureModels();
    effects.probeCalls += models.probeCalls ?? 0;
    effects.modelWrites += models.modelWrites ?? models.createdModels;
    const names = input.modelNames!;
    const share = names.chat === names.vision && models.visionVerified;
    const chat = models.chat ?? {
      verified: models.chatVerified,
      configured: models.chatVerified,
      reused: false,
      errorCode: models.chatVerified ? undefined : 'PROBE_FAILED',
    };
    const vision = models.vision ?? {
      verified: models.visionVerified,
      configured: models.visionVerified,
      reused: share,
      errorCode: models.visionVerified ? undefined : 'PROBE_FAILED',
    };
    const embedding = models.embedding ?? {
      verified: models.embeddingVerified,
      configured: models.embeddingVerified,
      reused: false,
      errorCode: models.embeddingVerified ? undefined : 'PROBE_FAILED',
    };
    const rerank = models.rerank ?? {
      verified: models.rerankVerified,
      configured: models.rerankVerified,
      reused: false,
      errorCode: models.rerankVerified ? undefined : 'PROBE_FAILED',
    };
    const allVerified =
      chat.verified && vision.verified && embedding.verified && rerank.verified;
    const catalog = models.catalog ?? {
      state: allVerified ? 'VERIFIED' : 'BLOCKED',
      reused: true,
      errorCode: allVerified ? undefined : 'MODEL_MISSING',
    };
    const defaults = models.defaults ?? {
      state: allVerified ? 'VERIFIED' : 'BLOCKED',
      errorCode: allVerified ? undefined : 'PROBE_FAILED',
      matches: {
        chat: chat.verified,
        vision: vision.verified,
        embedding: embedding.verified,
        rerank: rerank.verified,
      },
      configuredCount: [chat, vision, embedding, rerank].filter(
        (item) => item.configured,
      ).length,
      verifiedCount: [chat, vision, embedding, rerank].filter(
        (item) => item.verified,
      ).length,
      defaultWrites: 0,
    };
    effects.defaultWrites += defaults.defaultWrites;
    steps.push(
      step(
        'CATALOG',
        catalog.reused ? 'REUSE' : 'CREATE',
        catalog.state,
        catalog.errorCode,
      ),
    );
    steps.push(purposeStep('MODEL_CHAT', chat));
    steps.push(
      purposeStep('MODEL_VISION', {
        ...vision,
        reused: share || vision.reused,
      }),
    );
    steps.push(purposeStep('MODEL_EMBEDDING', embedding));
    steps.push(purposeStep('MODEL_RERANK', rerank));
    steps.push(
      step(
        'DEFAULTS',
        defaults.state === 'VERIFIED' ? 'UPDATE' : 'BLOCK',
        defaults.state,
        defaults.errorCode,
      ),
    );
  }

  return { status: aggregateStatus(steps), steps, effects };
}
