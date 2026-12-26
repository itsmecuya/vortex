# WA AGENT — Security & Personal Mode Boundary

**Date:** 2026-12-25

## Security Controls Verified
1. **Encryption at Rest:** API keys in `ai_providers` and `accounts.encrypted_gemini_key` are encrypted with AES-256-GCM using `data/.master.key` (mode `0600`). Plaintext keys are never returned to the browser.
2. **Outbound URL & Redirect Protection:** `validateAiBaseUrl` blocks RFC1918/private, link-local, metadata (`169.254.169.254`), `.local`/`.internal`, NAT64 (`64:ff9b::`), hex-form IPv4-mapped IPv6 (`::ffff:7f00:1`, `::ffff:a9fe:a9fe`), and embedded URL credentials. Remote custom endpoints require HTTPS. All outbound fetches use `redirect: 'manual'` and reject 3xx redirects.
3. **Header & Input Validation:** Custom auth headers are strictly allowlisted (`Authorization`, `x-api-key`, `api-key`, `x-goog-api-key`, `x-auth-token`). All REST inputs use strict Zod validation and parameterized SQLite queries.
4. **Local AI Containment:** `ollama` and `local_openai` require explicit `allowLocal: true` and are locked strictly to loopback (`localhost`, `127.0.0.1`, `::1`).
5. **Privacy Defaults:** `FREE_ONLY` routing, `allowPaidProvider: false`, `autoPaidFallback: false`, `requireUserApprovalForPaid: true`, `privacyExcludePrivateChats: true`, `privacyRedactPii: true`, `privacyRequireConsent: true`, `draftOnly: true`, `requiresExplicitSendApproval: true`.
6. **Owner Permission Gate:** Server-backed via SQLite Migration v8 (`ai_permission_requests`) synced atomically (`BEGIN IMMEDIATE`) with `ai_allow:${accountId}` / `ai_deny:${accountId}` KV lists. Rejects `send_whatsapp` scope, blocks duplicate pending requests, rejects past/expired approvals, enforces mutual exclusivity on `.allow`/`.deny`, and fails closed if `ai_deny` JSON is unreadable. Note: `scope` metadata (`ai_chat`, `ai_media`, `ai_tools`) is audited in `ai_permission_requests`, while `.ai` enforces target-level allow/deny access (never granting WhatsApp send or sudo privileges).
7. **Zero Secrets in Logs / Browser:** Redaction applied before external AI prompts, error logs, and audit logs. Browser `localStorage` stores UI preferences only (`WA_AGENT_PREFS_KEY`).

## Personal Mode vs Public Multi-User Boundary
- **READY FOR PERSONAL MODE:** Designed for single-owner local/private preview use with encrypted BYOK keys and per-account SQLite isolation.
- **NOT READY FOR PUBLIC MULTI-USER:** `SAFE_SHARING` mode isolates AI credentials, quotas, and audit logs per `accountId`, and blocks automatic sharing of server `GEMINI_API_KEY`. However, full user accounts, session auth, password/OAuth login, and multi-tenant RBAC are **not implemented**. Do **not** expose this server directly to the public internet without placing it behind proper external authentication.
