# WA AGENT v1.0.0 — Media Engine Repair, Multi API Key, Multi-Agent, Token Optimizer & MCP Audit

**Updated:** 2026-12-25

## 1. Forensic Root Cause — `spawn /app/applet/bin/yt-dlp EACCES`

Direct runtime inspection proved:
- **File:** `bin/yt-dlp` (`3,080,686` bytes) had permissions **`-rw-r--r--` (`0644`)** — missing the executable bit (`+x`).
- **Format:** Not a native ELF binary — it is a **Python 3 zipapp script** (`#!/usr/bin/env python3` followed by `PK\x03\x04`).
- **Filesystem:** Overlay mount `rw,mode=755` (**not** `noexec`).
- **Installed host tools:** `/usr/bin/python3` (`Python 3.11.2`), `/usr/bin/ffmpeg` (`4.4.2`), `/usr/bin/ffprobe` (`4.4.2`), `/usr/bin/convert` (`ImageMagick 6.9.11-60`).
- **Fix applied:**
  1. Granted executable bit (`chmod +x bin/yt-dlp` -> verified `2026.12.12`).
  2. Created shared `bot-core/mediaExecEngine.ts` which inspects binary headers/permissions, detects `noexec`, and automatically executes Python zipapps via `python3 bin/yt-dlp` whenever `+x` is stripped or mounted `noexec` — eliminating future `EACCES` regressions.
  3. Routed `.play`/`.playdoc`/`.audio`, `.dl`, `.spotify` (previously calling raw `execFileAsync`), `mediaEngine.ts`, and `dependencyHealth.ts` through the shared engine.
  4. Added explicit `EACCES`, `ENOENT`, `ARCH_MISMATCH`, `MISSING_INTERPRETER`, `FFMPEG_MISSING` categories in `bot-core/plugins/ytdlpHelper.ts`.

## 2. Database Migration v9 (Additive & Idempotent)

Added 6 new tables without modifying migrations 1–8 or any existing credentials/data:
- `ai_credentials` — unlimited per-provider AES-256-GCM credentials (masked preview only, legacy `ai_providers` keys remain backward-compatible).
- `ai_agents` — 7 default agent role templates (`orchestrator`, `research`, `analyst`, `strategist`, `specialist`, `reviewer`, `synthesis`).
- `ai_orchestration_runs` — execution history, conflict detection log, and token estimates.
- `ai_response_cache` — Token Optimizer deduplication & TTL cache.
- `mcp_servers` — MCP server registry with explicit owner approval state.
- `mcp_execution_logs` — MCP tool invocation audit log.

## 3. New Subsystems

| Module | Purpose | Key Safeguards |
| --- | --- | --- |
| `bot-core/mediaExecEngine.ts` | Shared media execution & binary resolver | Array-only `execFile`, Python zipapp fallback, arch check, timeout/cancel/retry, partial cleanup |
| `bot-core/aiCredentialManager.ts` | Unlimited multi API key manager | AES-256-GCM, masked DTOs, per-account isolation, refuses rotation around `POLICY_BLOCKED` / `QUOTA_EXHAUSTED` |
| `bot-core/tokenOptimizer.ts` | Complexity classifier, context compression, cache | `FREE_ONLY` default, minimal context, SQLite cache hits, token budgets |
| `bot-core/multiAgentOrchestrator.ts` | 7 roles, 4 modes (`SIMPLE`/`SMART`/`EXPERT`/`CONSENSUS`) | Forbidden permissions blocked, negation-aware conflict detector, `draftOnly: true` |
| `bot-core/mcpEcosystem.ts` | Streamable HTTP JSON-RPC 2.0 MCP client & Tool Registry | Explicit server approval, SSRF guard, `stdio` restricted in Preview/Android, permission ceiling, 9 `manifest_ready` connectors |
| `src/components/AiCommandCenterView.tsx` | Unified AI Command Center UI | Integrated as a tab inside `AiSandboxView.tsx` (zero duplicate menus) |

## 4. Honest Verification Limits

- Live YouTube/Spotify/TikTok downloads were **not** performed against external websites (mock-tested only; local `yt-dlp --version` verified live as `2026.12.12`).
- External AI providers and MCP servers were **not** live-tested (no external keys or live MCP servers stored here).
- Browser visual inspection and Android APK build remain unverified/blocked in this container (no headless Chromium or JDK/Android SDK).
