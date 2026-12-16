import { describe, expect, it } from 'vitest';

import { aggregateStatus } from '../../server/services/member-initialization/aggregate.js';
import { executeInitialization } from '../../server/services/member-initialization/execute.js';
import {
  directoryEmail,
  resolveMemberIdentity,
  tokenNameFromEmail,
} from '../../server/services/member-initialization/identity.js';
import {
  keyPolicyBlock,
  remainQuotaFromDisplayAmount,
  tokenPolicyBlock,
  tokenPolicyFromEnv,
} from '../../server/services/member-initialization/policy.js';
import type { MemberIdentity } from '../../server/services/member-initialization/identity.js';
import type { ExecuteInitInput } from '../../server/services/member-initialization/execute.js';

const verified: MemberIdentity = {
  locator: 'smartcore/alice',
  subjectId: 'uid-alice',
  identity: 'VERIFIED',
  employeeNo: 'smc-sz-hr10001',
  email: 'alice@example.com',
  displayName: 'Alice',
};

const models = {
  chat: 'deepseek-flash',
  vision: 'deepseek-flash',
  embedding: 'qwen3-vl-embedding',
  rerank: 'qwen3.7-text-rerank',
};

const policy = {
  group: 'fixture-group',
  unlimited: false,
  quota: 10000,
  ttlDays: 30,
  allowedModels: Object.values(models),
};

function input(overrides: Partial<ExecuteInitInput> = {}): ExecuteInitInput {
  return {
    mode: 'resourcesOnly',
    identity: verified,
    appAuthorized: true,
    bindingPresent: true,
    probeEnabled: true,
    hasProbeEvidence: false,
    tokenPolicy: policy,
    issuerGroups: ['fixture-group'],
    keyPolicy: { coverage: 'dedicated', knowledgeBaseIds: [], ttlDays: 30 },
    ownerConfirmed: false,
    serviceRole: 'admin',
    modelNames: models,
    existingProvenKey: false,
    boundUserName: null,
    boundEmail: null,
    duplicateEmployeeNo: false,
    ...overrides,
  };
}

function configured(shared = true) {
  const model = {
    modelId: 'chat-id',
    verified: true,
    configured: true,
    reused: false,
  };
  return {
    chat: model,
    vision: {
      ...model,
      modelId: shared ? model.modelId : 'vlm-id',
      reused: shared,
    },
    embedding: { ...model, modelId: 'embed-id' },
    rerank: { ...model, modelId: 'rank-id' },
    defaults: {
      state: 'VERIFIED' as const,
      matches: { chat: true, vision: true, embedding: true, rerank: true },
      configuredCount: 4,
      verifiedCount: 4,
      defaultWrites: 1,
    },
    chatVerified: true,
    visionVerified: true,
    embeddingVerified: true,
    rerankVerified: true,
    createdModels: shared ? 3 : 4,
    sharedChatVision: shared,
  };
}

describe('member initialization', () => {
  it('TEST-A-SYN-004 keeps owner/name unverified and issues nothing', async () => {
    const identity = resolveMemberIdentity({
      id: 'smartcore/alice',
      owner: 'smartcore',
      name: 'alice',
      email: 'alice@example.com',
      employeeNo: 'smc-sz-hr10001',
    });
    expect(identity.identity).toBe('UNVERIFIED');
    expect(identity.subjectId).toBeNull();
    const result = await executeInitialization(
      input({ identity, probeEnabled: true }),
      { issueModelKey: async () => ({ state: 'VERIFIED' }) },
    );
    expect(result.effects.issuedTokens).toBe(0);
    expect(
      result.steps.some((step) => step.errorCode === 'IDENTITY_UNVERIFIED'),
    ).toBe(true);
  });

  it('TEST-A-USR-001 uses the employee number and directory email', () => {
    const identity = resolveMemberIdentity({
      id: 'uid-1',
      owner: 'smartcore',
      name: 'login-name',
      email: ' Alice@Example.com ',
      employeeNo: ' smc-sz-hr10001 ',
    });
    expect(identity.employeeNo).toBe('smc-sz-hr10001');
    expect(identity.email).toBe('alice@example.com');
    expect(tokenNameFromEmail(identity.email)).toBe('alice');
    expect(directoryEmail('')).toBeNull();
    expect(
      resolveMemberIdentity({
        id: 'uid-2',
        owner: 'smartcore',
        name: 'SMC-SZ-HR21007',
        email: 'wangdonghui@smartcore-cloud.com',
      }).employeeNo,
    ).toBe('SMC-SZ-HR21007');
  });

  it('TEST-A-USR-004 blocks WeKnora without a binding, employee number, or email', async () => {
    const missing = [
      input({ bindingPresent: false }),
      input({ identity: { ...verified, employeeNo: null } }),
      input({ identity: { ...verified, email: null } }),
    ];
    const results = await Promise.all(
      missing.map((item) =>
        executeInitialization(item, {
          createWeKnoraUser: async () => ({ state: 'VERIFIED' }),
        }),
      ),
    );
    expect(results.every((result) => result.effects.userPosts === 0)).toBe(
      true,
    );
  });

  it('TEST-A-OCT-004 does not replay an unknown Octop create and still opens WeKnora', async () => {
    let octopCalls = 0;
    const result = await executeInitialization(
      input({ mode: 'grantAndInitialize' }),
      {
        runOctop: async () => {
          octopCalls += 1;
          return {
            state: 'UNKNOWN',
            errorCode: 'OCTOP_USER_CREATE_OUTCOME_UNKNOWN',
          };
        },
        createWeKnoraUser: async () => ({ state: 'VERIFIED', remoteId: 'u1' }),
        readSpace: async () => ({ state: 'VERIFIED', employeeIsOwner: true }),
      },
    );
    expect(octopCalls).toBe(1);
    expect(result.effects.replayedOctopCreates).toBe(0);
    expect(result.steps.find((step) => step.stepKey === 'WK_USER')?.state).toBe(
      'VERIFIED',
    );
  });

  it('TEST-A-UI-001 resourcesOnly does not write Octop', async () => {
    let octopCalls = 0;
    const result = await executeInitialization(input(), {
      runOctop: async () => {
        octopCalls += 1;
        return { state: 'VERIFIED' };
      },
      createWeKnoraUser: async () => ({ state: 'VERIFIED' }),
      readSpace: async () => ({ state: 'VERIFIED', employeeIsOwner: true }),
    });
    expect(octopCalls).toBe(0);
    expect(result.effects.octopWrites).toBe(0);
  });

  it('TEST-A-CAT-004 configures models while inference is off', async () => {
    let issued = 0;
    let configurations = 0;
    const result = await executeInitialization(input({ probeEnabled: false }), {
      createWeKnoraUser: async () => ({ state: 'VERIFIED' }),
      readSpace: async () => ({ state: 'VERIFIED', employeeIsOwner: true }),
      issueModelKey: async () => {
        issued += 1;
        return { state: 'VERIFIED', remoteId: 'tok-1' };
      },
      configureModels: async () => {
        configurations++;
        return configured();
      },
    });
    expect(issued).toBe(1);
    expect(configurations).toBe(1);
    expect(result.effects.issuedTokens).toBe(1);
    expect(result.effects.probeCalls).toBe(0);
    expect(result.steps.find((step) => step.stepKey === 'KEY')?.state).toBe(
      'VERIFIED',
    );
    expect(
      result.steps.some((step) => step.errorCode === 'PROBE_DISABLED'),
    ).toBe(false);
    expect(
      result.steps.find((step) => step.stepKey === 'DEFAULTS')?.state,
    ).toBe('VERIFIED');
  });

  it('TEST-A-KEY-002 refuses a group that the issuer does not have', () => {
    expect(tokenPolicyBlock(policy, ['other'], Object.values(models))).toBe(
      'GROUP_MISSING',
    );
    expect(
      tokenPolicyBlock(
        { ...policy, ttlDays: -1, amountCny: 300 },
        ['fixture-group'],
        Object.values(models),
      ),
    ).toBeNull();
    expect(
      tokenPolicyBlock(
        { ...policy, ttlDays: 0 },
        ['fixture-group'],
        Object.values(models),
      ),
    ).toBe('ISSUE_POLICY_BLOCKED');
    expect(
      tokenPolicyBlock(
        { ...policy, allowedModels: ['deepseek-flash'] },
        ['fixture-group'],
        Object.values(models),
      ),
    ).toBe('ISSUE_POLICY_BLOCKED');
  });

  it('converts the CNY display amount into NEW-API quota units', () => {
    expect(
      remainQuotaFromDisplayAmount(300, {
        quotaPerUnit: 500000,
        displayType: 'CNY',
        usdExchangeRate: 7.3,
        customCurrencyExchangeRate: 1,
      }),
    ).toBe(20547945);
    const fromEnv = tokenPolicyFromEnv(
      {
        NEW_API_TOKEN_GROUP: 'default',
        NEW_API_MODEL_AMOUNT: '300.00',
        NEW_API_MODEL_CHAT: models.chat,
        NEW_API_MODEL_VISION: models.vision,
        NEW_API_MODEL_EMBEDDING: models.embedding,
        NEW_API_MODEL_RERANK: models.rerank,
      },
      models,
    );
    expect(fromEnv).toMatchObject({
      group: 'default',
      unlimited: false,
      amountCny: 300,
      ttlDays: -1,
    });
    expect(tokenPolicyFromEnv({ NEW_API_TOKEN_GROUP: 'default' }, models)).toBe(
      null,
    );
  });

  it('TEST-A-WKY-003 rejects selected scope and allows dedicated empty lists', () => {
    expect(keyPolicyBlock(null)).toBe('KEY_SCOPE_REQUIRED');
    expect(
      keyPolicyBlock({
        coverage: 'selected',
        knowledgeBaseIds: [],
        ttlDays: 30,
      }),
    ).toBe('KEY_SCOPE_REQUIRED');
    expect(
      keyPolicyBlock({
        coverage: 'dedicated',
        knowledgeBaseIds: [],
        ttlDays: 30,
      }),
    ).toBeNull();
  });

  it('issues the space key only when management is the actual Owner', async () => {
    const result = await executeInitialization(
      input({ ownerConfirmed: false, serviceRole: 'none' }),
      {
        createWeKnoraUser: async () => ({ state: 'VERIFIED' }),
        readSpace: async () => ({
          state: 'VERIFIED',
          employeeIsOwner: true,
          managementIsOwner: true,
          managementRole: 'owner',
        }),
        issueSpaceKey: async () => ({ state: 'VERIFIED', remoteId: 'k1' }),
        issueModelKey: async () => ({ state: 'VERIFIED', remoteId: '9' }),
        configureModels: async () => configured(true),
      },
    );
    expect(result.steps.find((step) => step.stepKey === 'WK_KEY')?.state).toBe(
      'VERIFIED',
    );
  });

  it('TEST-A-WKY-002 waits for the space owner and still configures models', async () => {
    const result = await executeInitialization(
      input({ ownerConfirmed: false }),
      {
        createWeKnoraUser: async () => ({ state: 'VERIFIED' }),
        readSpace: async () => ({ state: 'VERIFIED', employeeIsOwner: true }),
        issueModelKey: async () => ({ state: 'VERIFIED', remoteId: '9' }),
        configureModels: async () => configured(true),
      },
    );
    expect(
      result.steps.find((step) => step.stepKey === 'WK_KEY')?.errorCode,
    ).toBe('WAIT_OWNER');
    expect(result.effects.issuedTokens).toBe(1);
    expect(
      result.steps.find((step) => step.stepKey === 'MODEL_VISION')?.action,
    ).toBe('REUSE');
    expect(result.status).toBe('PARTIAL');
  });

  it('blocks model steps when configureModels is not wired', async () => {
    const result = await executeInitialization(input({ probeEnabled: true }), {
      createWeKnoraUser: async () => ({ state: 'VERIFIED' }),
      readSpace: async () => ({ state: 'VERIFIED', employeeIsOwner: true }),
      issueModelKey: async () => ({ state: 'VERIFIED', remoteId: '9' }),
    });
    expect(
      result.steps
        .filter((step) => step.stepKey.startsWith('MODEL_'))
        .every((step) => step.errorCode === 'MODEL_EXECUTOR_UNAVAILABLE'),
    ).toBe(true);
    expect(
      result.steps.find((step) => step.stepKey === 'DEFAULTS')?.errorCode,
    ).toBe('MODEL_EXECUTOR_UNAVAILABLE');
    expect(
      result.steps.find((step) => step.stepKey === 'CATALOG')?.state,
    ).not.toBe('VERIFIED');
  });

  it('TEST-A-MDL-002 keeps separate models when the vision name differs', async () => {
    const result = await executeInitialization(
      input({
        ownerConfirmed: true,
        modelNames: { ...models, vision: 'vision-other' },
        tokenPolicy: {
          ...policy,
          allowedModels: [...Object.values(models), 'vision-other'],
        },
      }),
      {
        createWeKnoraUser: async () => ({ state: 'VERIFIED' }),
        readSpace: async () => ({ state: 'VERIFIED', employeeIsOwner: true }),
        issueSpaceKey: async () => ({ state: 'VERIFIED' }),
        issueModelKey: async () => ({ state: 'VERIFIED' }),
        configureModels: async () => configured(false),
      },
    );
    expect(
      result.steps.find((step) => step.stepKey === 'MODEL_VISION')?.action,
    ).toBe('CREATE');
    expect(aggregateStatus(result.steps)).toBe('SUCCEEDED');
  });
});
