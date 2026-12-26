/**
 * Model Context Protocol (MCP) Manager, Streamable HTTP Client & Tool Registry for WA AGENT.
 *
 * Truthfulness & Security guarantees:
 * - Implements JSON-RPC 2.0 Streamable HTTP MCP handshake (`initialize`),
 *   `tools/list`, `resources/list`, `prompts/list`, and `tools/call`.
 * - Explicitly marks `stdio` transport as disabled/restricted in sandboxed/Android runtimes
 *   so arbitrary shell processes are never spawned blindly.
 * - Prepared connector manifests are clearly labeled `manifest_ready` — never
 *   falsely presented as connected live servers.
 * - Explicit owner approval required before any server can connect or run tools.
 * - SSRF & redirect protection enforced on all Streamable HTTP endpoints.
 * - Tool permission ceiling: MCP tool never receives greater permission than caller agent.
 */
import crypto from 'node:crypto';
import type { VortexDatabase } from './database.ts';
import { safeProviderFetch, validateAiBaseUrl, type FetchOverride } from './aiEcosystem.ts';
import { sanitizeErrorMessage } from './logger.ts';

export type McpTransport = 'streamable_http' | 'stdio';
export type McpRiskLevel = 'low' | 'medium' | 'high';
export type McpServerStatus = 'DISCONNECTED' | 'CONNECTED' | 'UNAVAILABLE' | 'APPROVAL_REQUIRED' | 'RESTRICTED';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export interface McpServerRecord {
  id: string;
  accountId: string;
  name: string;
  transport: McpTransport;
  endpointOrCmd: string;
  args: string[];
  hasAuthToken: boolean;
  enabled: boolean;
  approved: boolean;
  approvalNote: string | null;
  protocolVersion: string | null;
  status: McpServerStatus;
  lastCheckedAt: number | null;
  lastError: string | null;
  allowedTools: string[];
  riskLevel: McpRiskLevel;
  timeoutMs: number;
  createdAt: number;
  updatedAt: number;
}

export interface McpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  serverId: string;
  serverName: string;
  requiredPermission: string;
  timeoutMs: number;
  available: boolean;
  riskLevel: McpRiskLevel;
}

export interface McpPreparedConnector {
  id: string;
  name: string;
  category: string;
  transport: McpTransport;
  status: 'manifest_ready';
  riskLevel: McpRiskLevel;
  requiredPermission: string;
  description: string;
  runtimeCompatibility: 'node22_and_android' | 'node22_desktop_only';
}

export const MCP_PREPARED_CONNECTORS: readonly McpPreparedConnector[] = Object.freeze([
  {
    id: 'wa-agent-internal',
    name: 'WA AGENT Internal Services',
    category: 'Internal',
    transport: 'streamable_http',
    status: 'manifest_ready',
    riskLevel: 'low',
    requiredPermission: 'read_only_research',
    description: 'Read-only access to WA AGENT health, capability matrix, and document metadata.',
    runtimeCompatibility: 'node22_and_android',
  },
  {
    id: 'filesystem-scoped',
    name: 'Scoped Filesystem',
    category: 'Storage',
    transport: 'stdio',
    status: 'manifest_ready',
    riskLevel: 'high',
    requiredPermission: 'document_analysis',
    description: 'Read-only directory-scoped document access (never unrestricted root access).',
    runtimeCompatibility: 'node22_desktop_only',
  },
  {
    id: 'database-readonly',
    name: 'Database (Read-Only)',
    category: 'Data',
    transport: 'streamable_http',
    status: 'manifest_ready',
    riskLevel: 'medium',
    requiredPermission: 'database_read',
    description: 'Parameterized read-only queries against approved tables (zero DELETE/DROP).',
    runtimeCompatibility: 'node22_and_android',
  },
  {
    id: 'browser-automation',
    name: 'Browser / Web Fetch',
    category: 'Web',
    transport: 'streamable_http',
    status: 'manifest_ready',
    riskLevel: 'medium',
    requiredPermission: 'read_only_research',
    description: 'SSRF-guarded public page reading without credential forwarding.',
    runtimeCompatibility: 'node22_and_android',
  },
  {
    id: 'web-search',
    name: 'Search Connector',
    category: 'Web',
    transport: 'streamable_http',
    status: 'manifest_ready',
    riskLevel: 'low',
    requiredPermission: 'read_only_research',
    description: 'External search API bridge for Research Agent.',
    runtimeCompatibility: 'node22_and_android',
  },
  {
    id: 'github-readonly',
    name: 'GitHub Repository Connector',
    category: 'Developer',
    transport: 'streamable_http',
    status: 'manifest_ready',
    riskLevel: 'medium',
    requiredPermission: 'read_only_research',
    description: 'Inspect issues, PRs, and files via user-supplied token (read-only default).',
    runtimeCompatibility: 'node22_and_android',
  },
  {
    id: 'document-studio',
    name: 'Document Processing',
    category: 'Productivity',
    transport: 'streamable_http',
    status: 'manifest_ready',
    riskLevel: 'low',
    requiredPermission: 'document_analysis',
    description: 'Integrates with WA AGENT Document Studio (PDF/DOCX/XLSX/PPTX/CSV/MD/TXT).',
    runtimeCompatibility: 'node22_and_android',
  },
  {
    id: 'media-engine',
    name: 'Media Processing',
    category: 'Media',
    transport: 'streamable_http',
    status: 'manifest_ready',
    riskLevel: 'medium',
    requiredPermission: 'media_processing',
    description: 'Exposes FFmpeg/FFprobe metadata & safe media inspection.',
    runtimeCompatibility: 'node22_and_android',
  },
  {
    id: 'automation-drafts',
    name: 'Automation Rules (Draft Only)',
    category: 'Automation',
    transport: 'streamable_http',
    status: 'manifest_ready',
    riskLevel: 'medium',
    requiredPermission: 'read_only_research',
    description: 'Proposes automation drafts for explicit owner review; never auto-activates.',
    runtimeCompatibility: 'node22_and_android',
  },
]);

function mapServerRow(row: Record<string, unknown>): McpServerRecord {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    name: String(row.name),
    transport: String(row.transport) as McpTransport,
    endpointOrCmd: String(row.endpoint_or_cmd),
    args: JSON.parse(String(row.args_json || '[]')) as string[],
    hasAuthToken: Boolean(row.encrypted_auth_token),
    enabled: Number(row.enabled) === 1,
    approved: Number(row.approved) === 1,
    approvalNote: row.approval_note ? String(row.approval_note) : null,
    protocolVersion: row.protocol_version ? String(row.protocol_version) : null,
    status: String(row.status || 'DISCONNECTED') as McpServerStatus,
    lastCheckedAt: row.last_checked_at ? Number(row.last_checked_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    allowedTools: JSON.parse(String(row.allowed_tools_json || '[]')) as string[],
    riskLevel: String(row.risk_level || 'medium') as McpRiskLevel,
    timeoutMs: Number(row.timeout_ms) || 15_000,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export class McpEcosystemService {
  private readonly db: VortexDatabase;
  private readonly fetchFn: FetchOverride;
  private toolCache = new Map<string, McpToolSpec[]>();

  constructor(db: VortexDatabase, fetchImpl?: FetchOverride) {
    this.db = db;
    this.fetchFn = fetchImpl ?? safeProviderFetch;
  }

  getPreparedConnectors(): readonly McpPreparedConnector[] {
    return MCP_PREPARED_CONNECTORS;
  }

  addServer(
    accountId: string,
    input: {
      name: string;
      transport: McpTransport;
      endpointOrCmd: string;
      args?: string[];
      authToken?: string;
      riskLevel?: McpRiskLevel;
      timeoutMs?: number;
      allowedTools?: string[];
    }
  ): McpServerRecord {
    const endpoint = String(input.endpointOrCmd ?? '').trim();
    if (!endpoint) throw new Error('MCP endpoint or command is required.');

    if (input.transport === 'streamable_http') {
      const urlCheck = validateAiBaseUrl(endpoint, { allowLocal: false, requireHttpsRemote: true });
      if (!urlCheck.ok) {
        throw new Error(`SSRF/URL check blocked MCP endpoint: ${urlCheck.error ?? 'Invalid URL'}`);
      }
    }

    const id = `mcp_${crypto.randomBytes(5).toString('hex')}`;
    const now = Date.now();
    const encryptedToken = input.authToken?.trim()
      ? this.db.encryptSecretForAccount(input.authToken.trim())
      : null;

    this.db
      .getRawDb()
      .prepare(
        `INSERT INTO mcp_servers (
          id, account_id, name, transport, endpoint_or_cmd, args_json,
          encrypted_auth_token, enabled, approved, protocol_version, status,
          allowed_tools_json, risk_level, timeout_ms, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 'APPROVAL_REQUIRED', ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        accountId,
        input.name.trim().slice(0, 80),
        input.transport,
        endpoint.slice(0, 300),
        JSON.stringify(input.args ?? []),
        encryptedToken,
        MCP_PROTOCOL_VERSION,
        JSON.stringify(input.allowedTools ?? []),
        input.riskLevel ?? 'medium',
        Math.max(2000, Math.min(45_000, Math.floor(input.timeoutMs ?? 15_000))),
        now,
        now
      );

    return this.getServer(accountId, id)!;
  }

  listServers(accountId: string): McpServerRecord[] {
    const rows = this.db
      .getRawDb()
      .prepare('SELECT * FROM mcp_servers WHERE account_id = ? ORDER BY created_at DESC')
      .all(accountId) as Array<Record<string, unknown>>;
    return rows.map(mapServerRow);
  }

  getServer(accountId: string, serverId: string): McpServerRecord | null {
    const row = this.db
      .getRawDb()
      .prepare('SELECT * FROM mcp_servers WHERE account_id = ? AND id = ?')
      .get(accountId, serverId) as Record<string, unknown> | undefined;
    return row ? mapServerRow(row) : null;
  }

  approveServer(accountId: string, serverId: string, approved: boolean, note?: string): McpServerRecord | null {
    const srv = this.getServer(accountId, serverId);
    if (!srv) return null;
    this.db
      .getRawDb()
      .prepare(
        'UPDATE mcp_servers SET approved = ?, approval_note = ?, status = ?, updated_at = ? WHERE account_id = ? AND id = ?'
      )
      .run(
        approved ? 1 : 0,
        note ? note.slice(0, 200) : null,
        approved ? 'DISCONNECTED' : 'APPROVAL_REQUIRED',
        Date.now(),
        accountId,
        serverId
      );
    return this.getServer(accountId, serverId);
  }

  setServerEnabled(accountId: string, serverId: string, enabled: boolean): McpServerRecord | null {
    const srv = this.getServer(accountId, serverId);
    if (!srv) return null;
    if (enabled && !srv.approved) {
      throw new Error('MCP server must be explicitly approved before enabling.');
    }
    this.db
      .getRawDb()
      .prepare('UPDATE mcp_servers SET enabled = ?, status = ?, updated_at = ? WHERE account_id = ? AND id = ?')
      .run(enabled ? 1 : 0, enabled ? srv.status : 'DISCONNECTED', Date.now(), accountId, serverId);
    if (!enabled) this.toolCache.delete(`${accountId}:${serverId}`);
    return this.getServer(accountId, serverId);
  }

  deleteServer(accountId: string, serverId: string): boolean {
    this.toolCache.delete(`${accountId}:${serverId}`);
    const info = this.db
      .getRawDb()
      .prepare('DELETE FROM mcp_servers WHERE account_id = ? AND id = ?')
      .run(accountId, serverId);
    return Number(info.changes ?? 0) > 0;
  }

  private async jsonRpcCall(
    accountId: string,
    srv: McpServerRecord,
    method: string,
    params: Record<string, unknown> = {}
  ): Promise<Record<string, unknown>> {
    if (!srv.approved) {
      throw new Error('MCP server has not been explicitly approved.');
    }
    if (srv.transport === 'stdio') {
      throw new Error('stdio transport is restricted in WA AGENT Preview/Android runtimes for safety (no arbitrary shell spawning). Use streamable_http instead.');
    }
    const urlCheck = validateAiBaseUrl(srv.endpointOrCmd, { allowLocal: false, requireHttpsRemote: true });
    if (!urlCheck.ok || !urlCheck.url) {
      throw new Error(`SSRF/URL check blocked MCP endpoint: ${urlCheck.error ?? 'Invalid URL'}`);
    }

    const row = this.db
      .getRawDb()
      .prepare('SELECT encrypted_auth_token FROM mcp_servers WHERE account_id = ? AND id = ?')
      .get(accountId, srv.id) as { encrypted_auth_token?: string | null } | undefined;
    const token = this.db.decryptSecretForAccount(row?.encrypted_auth_token);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await this.fetchFn(
      urlCheck.url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: crypto.randomBytes(4).toString('hex'),
          method,
          params,
        }),
      },
      srv.timeoutMs
    );

    if (!res.ok) {
      throw new Error(`MCP server returned HTTP ${res.status}.`);
    }

    const json = (await res.json()) as {
      result?: Record<string, unknown>;
      error?: { code?: number; message?: string };
    };
    if (json?.error) {
      throw new Error(`MCP error ${json.error.code ?? ''}: ${json.error.message ?? 'Unknown error'}`);
    }
    if (!json || typeof json.result !== 'object' || json.result === null) {
      throw new Error('Invalid MCP JSON-RPC response (missing result object).');
    }
    return json.result;
  }

  async connectAndDiscover(accountId: string, serverId: string): Promise<{
    server: McpServerRecord;
    tools: McpToolSpec[];
    resources: unknown[];
    prompts: unknown[];
  }> {
    const srv = this.getServer(accountId, serverId);
    if (!srv) throw new Error('MCP server not found.');
    if (!srv.approved) {
      throw new Error('Explicit owner approval required before connecting to MCP server.');
    }

    try {
      if (srv.transport === 'stdio') {
        this.db
          .getRawDb()
          .prepare('UPDATE mcp_servers SET status = ?, last_checked_at = ?, last_error = ?, updated_at = ? WHERE account_id = ? AND id = ?')
          .run('RESTRICTED', Date.now(), 'stdio transport is restricted in Preview/Android runtimes.', Date.now(), accountId, serverId);
        return {
          server: this.getServer(accountId, serverId)!,
          tools: [],
          resources: [],
          prompts: [],
        };
      }

      const initRes = await this.jsonRpcCall(accountId, srv, 'initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'WA AGENT', version: '1.0.0' },
      });

      const toolsRes = await this.jsonRpcCall(accountId, srv, 'tools/list', {});
      const rawTools = Array.isArray(toolsRes.tools) ? (toolsRes.tools as Array<Record<string, unknown>>) : [];
      const tools: McpToolSpec[] = rawTools.map((t) => ({
        name: String(t.name ?? 'unnamed'),
        description: String(t.description ?? ''),
        inputSchema: (typeof t.inputSchema === 'object' && t.inputSchema !== null ? t.inputSchema : {}) as Record<string, unknown>,
        serverId: srv.id,
        serverName: srv.name,
        requiredPermission: srv.riskLevel === 'high' ? 'document_analysis' : 'read_only_research',
        timeoutMs: srv.timeoutMs,
        available: true,
        riskLevel: srv.riskLevel,
      }));

      const resourcesRes = await this.jsonRpcCall(accountId, srv, 'resources/list', {}).catch(() => ({ resources: [] }));
      const promptsRes = await this.jsonRpcCall(accountId, srv, 'prompts/list', {}).catch(() => ({ prompts: [] }));

      this.toolCache.set(`${accountId}:${serverId}`, tools);
      this.db
        .getRawDb()
        .prepare(
          'UPDATE mcp_servers SET status = ?, protocol_version = ?, last_checked_at = ?, last_error = NULL, updated_at = ? WHERE account_id = ? AND id = ?'
        )
        .run(
          'CONNECTED',
          String(initRes.protocolVersion ?? MCP_PROTOCOL_VERSION),
          Date.now(),
          Date.now(),
          accountId,
          serverId
        );

      return {
        server: this.getServer(accountId, serverId)!,
        tools,
        resources: Array.isArray(resourcesRes.resources) ? resourcesRes.resources : [],
        prompts: Array.isArray(promptsRes.prompts) ? promptsRes.prompts : [],
      };
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      this.db
        .getRawDb()
        .prepare(
          'UPDATE mcp_servers SET status = ?, last_checked_at = ?, last_error = ?, updated_at = ? WHERE account_id = ? AND id = ?'
        )
        .run('UNAVAILABLE', Date.now(), msg.slice(0, 260), Date.now(), accountId, serverId);
      throw new Error(msg);
    }
  }

  listDiscoveredTools(accountId: string): McpToolSpec[] {
    const out: McpToolSpec[] = [];
    for (const [k, tools] of this.toolCache.entries()) {
      if (k.startsWith(`${accountId}:`)) {
        out.push(...tools);
      }
    }
    return out;
  }

  async invokeTool(params: {
    accountId: string;
    serverId: string;
    toolName: string;
    args: Record<string, unknown>;
    agentId?: string;
    agentPermissions: string[];
  }): Promise<{ ok: boolean; result?: unknown; error?: string }> {
    const started = Date.now();
    const srv = this.getServer(params.accountId, params.serverId);
    if (!srv) return { ok: false, error: 'MCP server not found.' };
    if (!srv.approved || !srv.enabled) {
      this.recordExecution(params.accountId, params.serverId, params.toolName, params.agentId, 'blocked', Date.now() - started, 'Server not approved or enabled.');
      return { ok: false, error: 'MCP server must be approved and enabled.' };
    }
    if (srv.allowedTools.length > 0 && !srv.allowedTools.includes(params.toolName)) {
      this.recordExecution(params.accountId, params.serverId, params.toolName, params.agentId, 'blocked', Date.now() - started, 'Tool not in server allowlist.');
      return { ok: false, error: `Tool "${params.toolName}" is not permitted by this server's allowlist.` };
    }

    const discovered = (this.toolCache.get(`${params.accountId}:${params.serverId}`) ?? []).find((t) => t.name === params.toolName);
    const reqPerm = discovered?.requiredPermission ?? (srv.riskLevel === 'high' ? 'document_analysis' : 'read_only_research');
    if (!params.agentPermissions.includes(reqPerm)) {
      this.recordExecution(params.accountId, params.serverId, params.toolName, params.agentId, 'blocked', Date.now() - started, `Missing permission: ${reqPerm}`);
      return { ok: false, error: `Permission denied: caller lacks "${reqPerm}".` };
    }

    try {
      const result = await this.jsonRpcCall(params.accountId, srv, 'tools/call', {
        name: params.toolName,
        arguments: params.args ?? {},
      });
      this.recordExecution(params.accountId, params.serverId, params.toolName, params.agentId, 'ok', Date.now() - started, null);
      return { ok: true, result };
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      this.recordExecution(params.accountId, params.serverId, params.toolName, params.agentId, 'error', Date.now() - started, msg);
      return { ok: false, error: msg };
    }
  }

  private recordExecution(
    accountId: string,
    serverId: string,
    toolName: string,
    agentId: string | undefined,
    status: string,
    durationMs: number,
    errorMessage: string | null
  ): void {
    this.db
      .getRawDb()
      .prepare(
        `INSERT INTO mcp_execution_logs (id, account_id, server_id, tool_name, agent_id, status, duration_ms, error_message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `mcplog_${crypto.randomBytes(5).toString('hex')}`,
        accountId,
        serverId,
        toolName.slice(0, 100),
        agentId ?? null,
        status,
        Math.max(0, Math.floor(durationMs)),
        errorMessage ? errorMessage.slice(0, 260) : null,
        Date.now()
      );
  }

  listExecutionLogs(accountId: string, limit = 30): Array<Record<string, unknown>> {
    return (
      this.db
        .getRawDb()
        .prepare('SELECT * FROM mcp_execution_logs WHERE account_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(accountId, Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>
    ).map((r) => ({
      id: String(r.id),
      serverId: String(r.server_id),
      toolName: String(r.tool_name),
      agentId: r.agent_id ? String(r.agent_id) : null,
      status: String(r.status),
      durationMs: Number(r.duration_ms) || 0,
      errorMessage: r.error_message ? String(r.error_message) : null,
      createdAt: Number(r.created_at),
    }));
  }
}
