# Security Policy

## Controls Implemented
- **Encryption at Rest**: Optional per-account API keys are encrypted via AES-256-GCM (`SecretVault`, derived from `VORTEX_MASTER_KEY` or `data/.master.key` with mode `0600`). Android wraps its master key in **Android Keystore** (`KeystoreVault.kt`).
- **Operational Log Redaction**: `RedactedLogger` strips API keys, bearer tokens, session tokens (`VORTEX:~`), pairing codes, and sensitive JSON fields before storing or streaming logs.
- **Process Execution Safety**: `MediaEngine` uses `child_process.execFile` with explicit argument arrays (`shell: false`).
- **Path & SSRF Protection**: Media serving, asset extraction, and file resolution enforce base-directory confinement. External URL fetching blocks loopback, RFC1918 private networks, link-local metadata endpoints, and non-HTTP schemes.
- **Local Access & Cross-Site Protection**: By default the server binds strictly to loopback (`127.0.0.1`) and refuses unauthenticated public network binding (`PUBLIC_MODE=true` or non-loopback `HOST` outside the preview proxy runtime). All `/api/*` routes enforce `Host` allowlisting, same-host `Origin`/`Referer` verification, `Sec-Fetch-Site: cross-site` blocking, `Cache-Control: no-store`, and `X-Content-Type-Options: nosniff` without wildcard CORS. Do not expose WA AGENT directly to the public internet without an external authenticated reverse proxy.
- **Android WebView Hardening**: `MainActivity` locks navigation to `127.0.0.1:4822`, disables file/content access, sets `MIXED_CONTENT_NEVER_ALLOW`, and restricts cleartext traffic solely to loopback via `network_security_config.xml`.

## Reporting Issues
Never commit `.env`, `data/`, session credentials (`auth/`), or signing keystores. Report vulnerabilities privately to the repository maintainer.
