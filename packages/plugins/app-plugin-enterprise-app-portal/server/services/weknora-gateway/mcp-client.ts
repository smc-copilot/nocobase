const OVERALL_TIMEOUT_MS = 15_000;
const CLEANUP_TIMEOUT_MS = 3_000;
const BUSINESS_KEY = /^wkg_[A-Za-z0-9_-]+$/u;
const REQUEST_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/u;
const BASE_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/u;
const SESSION_ID = /^[A-Za-z0-9]{32}$/u;
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18'] as const;
const SUCCESS_CODES = ['OK', 'NO_AVAILABLE_KB', 'SCOPE_INCOMPLETE'] as const;
const BASE_KEYS = ['id', 'name', 'type', 'source', 'writable'] as const;

export type McpStage =
  'PRECHECK' | 'INITIALIZE' | 'INITIALIZED' | 'TOOLS_LIST' | 'LIST_BASES';

export type VerificationStatus = 'PASSED' | 'PARTIAL' | 'FAILED';

export interface OwnKnowledgeBase {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly source: 'own';
  readonly writable: boolean;
}

export interface McpVerification {
  readonly status: VerificationStatus;
  readonly stage: McpStage;
  readonly protocolVersion?: string;
  readonly checkedAt: string;
  readonly durationMs: number;
}

export interface KnowledgeBasesResult {
  readonly requestId: string;
  readonly code: string;
  readonly complete: boolean;
  readonly scope?: 'own';
  readonly bases?: readonly OwnKnowledgeBase[];
  readonly verification?: McpVerification;
}

interface SessionState {
  readonly id: string;
  readonly protocolVersion: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function safeRequestId(value: unknown): string | null {
  return typeof value === 'string' && REQUEST_ID.test(value) ? value : null;
}

function headerRequestId(response: Response): string | null {
  return safeRequestId(response.headers.get('x-request-id'));
}

function durationMs(started: number): number {
  return Math.max(0, Math.round(performance.now() - started));
}

function remainingMs(deadline: number): number {
  return Math.max(1, Math.ceil(deadline - performance.now()));
}

export function knowledgeBasesFailure(input: {
  readonly code: string;
  readonly stage: McpStage;
  readonly verify: boolean;
  readonly started: number;
  readonly requestId: string;
  readonly protocolVersion?: string;
}): KnowledgeBasesResult {
  return {
    requestId: input.requestId,
    code: input.code,
    complete: false,
    ...(input.verify
      ? {
          verification: {
            status: 'FAILED' as const,
            stage: input.stage,
            ...(input.protocolVersion
              ? { protocolVersion: input.protocolVersion }
              : {}),
            checkedAt: new Date().toISOString(),
            durationMs: durationMs(input.started),
          },
        }
      : {}),
  };
}

function knowledgeBasesSuccess(input: {
  readonly requestId: string;
  readonly code: string;
  readonly complete: boolean;
  readonly bases: readonly OwnKnowledgeBase[];
  readonly verify: boolean;
  readonly status: VerificationStatus;
  readonly started: number;
  readonly protocolVersion: string;
}): KnowledgeBasesResult {
  return {
    requestId: input.requestId,
    code: input.code,
    complete: input.complete,
    scope: 'own',
    bases: input.bases,
    ...(input.verify
      ? {
          verification: {
            status: input.status,
            stage: 'LIST_BASES' as const,
            protocolVersion: input.protocolVersion,
            checkedAt: new Date().toISOString(),
            durationMs: durationMs(input.started),
          },
        }
      : {}),
  };
}

async function readJsonBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();
  if (!text) return null;
  if (contentType.includes('text/event-stream')) {
    const data = text
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean)
      .at(-1);
    if (!data) return null;
    return JSON.parse(data) as unknown;
  }
  return JSON.parse(text) as unknown;
}

function classifyHttpFailure(
  status: number,
  body: Record<string, unknown> | null,
): string {
  const code = typeof body?.code === 'string' ? body.code : '';
  if (status === 401) return 'MCP_AUTH_REJECTED';
  if (status === 403 && code === 'ORIGIN') return 'MCP_ORIGIN_REJECTED';
  if (status === 403) return 'MCP_FORBIDDEN';
  if (status === 404 && code === 'SESSION_INVALID')
    return 'MCP_SESSION_INVALID';
  if (status === 404) return 'MCP_ENDPOINT_NOT_FOUND';
  if (status >= 500) return 'MCP_UPSTREAM_ERROR';
  return 'MCP_PROTOCOL';
}

function validateBases(value: unknown): readonly OwnKnowledgeBase[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const bases: OwnKnowledgeBase[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (!row) return null;
    const keys = Object.keys(row);
    if (
      keys.length !== BASE_KEYS.length ||
      BASE_KEYS.some((key) => !keys.includes(key))
    ) {
      return null;
    }
    if (
      typeof row.id !== 'string' ||
      !BASE_ID.test(row.id) ||
      seen.has(row.id) ||
      typeof row.name !== 'string' ||
      typeof row.type !== 'string' ||
      row.source !== 'own' ||
      typeof row.writable !== 'boolean'
    ) {
      return null;
    }
    seen.add(row.id);
    bases.push({
      id: row.id,
      name: row.name,
      type: row.type,
      source: 'own',
      writable: row.writable,
    });
  }
  return bases;
}

function classifyListContent(
  content: Record<string, unknown>,
  isError: boolean,
):
  | {
      readonly ok: true;
      readonly code: string;
      readonly complete: boolean;
      readonly bases: readonly OwnKnowledgeBase[];
      readonly status: VerificationStatus;
      readonly requestId: string;
    }
  | { readonly ok: false; readonly code: string } {
  const requestId = safeRequestId(content.request_id);
  if (!requestId) return { ok: false, code: 'MCP_RESPONSE_INVALID' };
  const code = typeof content.code === 'string' ? content.code : '';
  if (isError) {
    if (code === 'ACCESS_DENIED' || code === 'UPSTREAM_DENIED') {
      return { ok: false, code };
    }
    if (code === 'SPACE_MISMATCH') return { ok: false, code };
    return { ok: false, code: code || 'MCP_TOOL_ERROR' };
  }
  if (!(SUCCESS_CODES as readonly string[]).includes(code)) {
    return { ok: false, code: code || 'MCP_RESPONSE_INVALID' };
  }
  if (content.scope !== 'own') return { ok: false, code: 'MCP_SCOPE_INVALID' };
  const bases = validateBases(content.bases);
  if (!bases) return { ok: false, code: 'MCP_RESPONSE_INVALID' };
  if (code === 'OK') {
    if (content.complete !== true || bases.length === 0) {
      return { ok: false, code: 'MCP_RESPONSE_INVALID' };
    }
    return {
      ok: true,
      code,
      complete: true,
      bases,
      status: 'PASSED',
      requestId,
    };
  }
  if (code === 'NO_AVAILABLE_KB') {
    if (content.complete !== true || bases.length !== 0) {
      return { ok: false, code: 'MCP_RESPONSE_INVALID' };
    }
    return {
      ok: true,
      code,
      complete: true,
      bases,
      status: 'PASSED',
      requestId,
    };
  }
  if (content.complete !== false) {
    return { ok: false, code: 'MCP_RESPONSE_INVALID' };
  }
  return {
    ok: true,
    code,
    complete: false,
    bases,
    status: 'PARTIAL',
    requestId,
  };
}

export class WeKnoraGatewayMcpClient {
  public constructor(
    private readonly env: () => Readonly<Record<string, string | undefined>>,
    private readonly fetchImpl: typeof fetch,
  ) {}

  public endpoint(): URL | null {
    const raw = this.env().WK_GATEWAY_BASE_URL?.trim().replace(/\/+$/u, '');
    if (!raw) return null;
    try {
      const base = new URL(`${raw}/`);
      if (base.protocol !== 'https:' || base.search || base.hash) return null;
      const mcp = new URL('/mcp', base);
      if (mcp.origin !== base.origin || mcp.search) return null;
      return mcp;
    } catch {
      return null;
    }
  }

  public async listOwnKnowledgeBases(input: {
    readonly businessKey: string;
    readonly verify: boolean;
    readonly correlationId: string;
  }): Promise<KnowledgeBasesResult> {
    const started = performance.now();
    const deadline = started + OVERALL_TIMEOUT_MS;
    const fallbackId = input.correlationId;
    if (!BUSINESS_KEY.test(input.businessKey)) {
      return knowledgeBasesFailure({
        code: 'SECRET_UNAVAILABLE',
        stage: 'PRECHECK',
        verify: input.verify,
        started,
        requestId: fallbackId,
      });
    }
    const endpoint = this.endpoint();
    if (!endpoint) {
      return knowledgeBasesFailure({
        code: 'MCP_ENDPOINT_INVALID',
        stage: 'PRECHECK',
        verify: input.verify,
        started,
        requestId: fallbackId,
      });
    }

    let session: SessionState | undefined;
    let protocolVersion: string | undefined;
    let stage: McpStage = 'INITIALIZE';
    try {
      const initialized = await this.postJson({
        endpoint,
        businessKey: input.businessKey,
        deadline,
        body: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            clientInfo: { name: 'nocobase-portal', version: '1' },
            capabilities: {},
          },
        },
      });
      if (!initialized.ok) {
        return knowledgeBasesFailure({
          code: initialized.code,
          stage: 'INITIALIZE',
          verify: input.verify,
          started,
          requestId: initialized.requestId ?? fallbackId,
        });
      }
      const initResult = asRecord(initialized.rpc.result);
      const serverInfo = asRecord(initResult?.serverInfo);
      const capabilities = asRecord(initResult?.capabilities);
      const negotiated =
        typeof initResult?.protocolVersion === 'string'
          ? initResult.protocolVersion
          : '';
      const sessionId =
        initialized.response.headers.get('mcp-session-id') ?? '';
      if (
        initialized.rpc.jsonrpc !== '2.0' ||
        initialized.rpc.id !== 1 ||
        initialized.rpc.error !== undefined ||
        serverInfo?.name !== 'weknora-gateway' ||
        !asRecord(capabilities?.tools) ||
        !(PROTOCOL_VERSIONS as readonly string[]).includes(negotiated) ||
        !SESSION_ID.test(sessionId)
      ) {
        return knowledgeBasesFailure({
          code: 'MCP_PROTOCOL',
          stage: 'INITIALIZE',
          verify: input.verify,
          started,
          requestId:
            headerRequestId(initialized.response) ??
            initialized.requestId ??
            fallbackId,
        });
      }
      session = { id: sessionId, protocolVersion: negotiated };
      protocolVersion = negotiated;

      stage = 'INITIALIZED';
      const notified = await this.postNotify({
        endpoint,
        businessKey: input.businessKey,
        session,
        deadline,
      });
      if (!notified.ok) {
        return knowledgeBasesFailure({
          code: notified.code,
          stage: 'INITIALIZED',
          verify: input.verify,
          started,
          requestId: notified.requestId ?? fallbackId,
          protocolVersion,
        });
      }

      if (input.verify) {
        stage = 'TOOLS_LIST';
        const listed = await this.postJson({
          endpoint,
          businessKey: input.businessKey,
          session,
          deadline,
          body: {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/list',
            params: {},
          },
        });
        if (!listed.ok) {
          return knowledgeBasesFailure({
            code: listed.code,
            stage: 'TOOLS_LIST',
            verify: true,
            started,
            requestId: listed.requestId ?? fallbackId,
            protocolVersion,
          });
        }
        const toolsResult = asRecord(listed.rpc.result);
        const tools = Array.isArray(toolsResult?.tools)
          ? toolsResult.tools
          : [];
        const hasList = tools.some(
          (tool) => asRecord(tool)?.name === 'list_knowledge_bases',
        );
        if (
          listed.rpc.jsonrpc !== '2.0' ||
          listed.rpc.id !== 2 ||
          listed.rpc.error !== undefined ||
          !hasList
        ) {
          return knowledgeBasesFailure({
            code: hasList ? 'MCP_PROTOCOL' : 'MCP_TOOL_MISSING',
            stage: 'TOOLS_LIST',
            verify: true,
            started,
            requestId:
              headerRequestId(listed.response) ??
              listed.requestId ??
              fallbackId,
            protocolVersion,
          });
        }
      }

      stage = 'LIST_BASES';
      const called = await this.postJson({
        endpoint,
        businessKey: input.businessKey,
        session,
        deadline,
        body: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'list_knowledge_bases',
            arguments: { scope: 'own' },
          },
        },
      });
      if (!called.ok) {
        return knowledgeBasesFailure({
          code: called.code,
          stage: 'LIST_BASES',
          verify: input.verify,
          started,
          requestId: called.requestId ?? fallbackId,
          protocolVersion,
        });
      }
      if (
        called.rpc.jsonrpc !== '2.0' ||
        called.rpc.id !== 3 ||
        called.rpc.error !== undefined
      ) {
        return knowledgeBasesFailure({
          code: 'MCP_PROTOCOL',
          stage: 'LIST_BASES',
          verify: input.verify,
          started,
          requestId:
            headerRequestId(called.response) ?? called.requestId ?? fallbackId,
          protocolVersion,
        });
      }
      const callResult = asRecord(called.rpc.result);
      const content = asRecord(callResult?.structuredContent);
      if (!callResult || !content) {
        return knowledgeBasesFailure({
          code: 'MCP_RESPONSE_INVALID',
          stage: 'LIST_BASES',
          verify: input.verify,
          started,
          requestId:
            headerRequestId(called.response) ?? called.requestId ?? fallbackId,
          protocolVersion,
        });
      }
      const classified = classifyListContent(
        content,
        callResult.isError === true,
      );
      if (!classified.ok) {
        return knowledgeBasesFailure({
          code: classified.code,
          stage: 'LIST_BASES',
          verify: input.verify,
          started,
          requestId:
            safeRequestId(content.request_id) ??
            headerRequestId(called.response) ??
            fallbackId,
          protocolVersion,
        });
      }
      return knowledgeBasesSuccess({
        requestId: classified.requestId,
        code: classified.code,
        complete: classified.complete,
        bases: classified.bases,
        verify: input.verify,
        status: classified.status,
        started,
        protocolVersion,
      });
    } catch {
      return knowledgeBasesFailure({
        code: 'MCP_TIMEOUT',
        stage,
        verify: input.verify,
        started,
        requestId: fallbackId,
        protocolVersion,
      });
    } finally {
      if (session) {
        await this.closeSession({
          endpoint,
          businessKey: input.businessKey,
          session,
        });
      }
    }
  }

  private headers(input: {
    readonly businessKey: string;
    readonly session?: SessionState;
  }): Record<string, string> {
    return {
      authorization: `Bearer ${input.businessKey}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...(input.session
        ? {
            'mcp-session-id': input.session.id,
            'mcp-protocol-version': input.session.protocolVersion,
          }
        : {}),
    };
  }

  private async postJson(input: {
    readonly endpoint: URL;
    readonly businessKey: string;
    readonly session?: SessionState;
    readonly deadline: number;
    readonly body: Record<string, unknown>;
  }): Promise<
    | {
        readonly ok: true;
        readonly response: Response;
        readonly rpc: Record<string, unknown>;
        readonly requestId: string | null;
      }
    | {
        readonly ok: false;
        readonly code: string;
        readonly requestId: string | null;
      }
  > {
    let response: Response;
    try {
      response = await this.fetchImpl(input.endpoint, {
        method: 'POST',
        headers: this.headers(input),
        body: JSON.stringify(input.body),
        redirect: 'manual',
        signal: AbortSignal.timeout(remainingMs(input.deadline)),
      });
    } catch {
      return { ok: false, code: 'MCP_TIMEOUT', requestId: null };
    }
    if (response.status >= 300 && response.status < 400) {
      return { ok: false, code: 'MCP_ENDPOINT_INVALID', requestId: null };
    }
    let payload: unknown;
    try {
      payload = await readJsonBody(response);
    } catch {
      payload = null;
    }
    const record = asRecord(payload);
    const requestId =
      safeRequestId(record?.request_id) ?? headerRequestId(response);
    if (response.status !== 200) {
      return {
        ok: false,
        code: classifyHttpFailure(response.status, record),
        requestId,
      };
    }
    if (!record) {
      return { ok: false, code: 'MCP_PROTOCOL', requestId };
    }
    return { ok: true, response, rpc: record, requestId };
  }

  private async postNotify(input: {
    readonly endpoint: URL;
    readonly businessKey: string;
    readonly session: SessionState;
    readonly deadline: number;
  }): Promise<
    | { readonly ok: true }
    | {
        readonly ok: false;
        readonly code: string;
        readonly requestId: string | null;
      }
  > {
    let response: Response;
    try {
      response = await this.fetchImpl(input.endpoint, {
        method: 'POST',
        headers: this.headers(input),
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'notifications/initialized',
        }),
        redirect: 'manual',
        signal: AbortSignal.timeout(remainingMs(input.deadline)),
      });
    } catch {
      return { ok: false, code: 'MCP_TIMEOUT', requestId: null };
    }
    if (response.status >= 300 && response.status < 400) {
      return { ok: false, code: 'MCP_ENDPOINT_INVALID', requestId: null };
    }
    if (response.status !== 202) {
      let payload: unknown;
      try {
        payload = await readJsonBody(response);
      } catch {
        payload = null;
      }
      return {
        ok: false,
        code: classifyHttpFailure(response.status, asRecord(payload)),
        requestId: headerRequestId(response),
      };
    }
    return { ok: true };
  }

  private async closeSession(input: {
    readonly endpoint: URL;
    readonly businessKey: string;
    readonly session: SessionState;
  }): Promise<void> {
    try {
      await this.fetchImpl(input.endpoint, {
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${input.businessKey}`,
          'mcp-session-id': input.session.id,
          'mcp-protocol-version': input.session.protocolVersion,
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(CLEANUP_TIMEOUT_MS),
      });
    } catch {
      // Cleanup must not replace the list or verification result.
    }
  }
}
