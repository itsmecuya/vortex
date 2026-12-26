# WA AGENT — Brand Cleanup Audit

**Audit Date:** 2026-12-25  
**Official Identity:**
- Product name: `WA AGENT`
- Repository: `itsmecuya/vortex` (preserved)
- Android `applicationId`: `wa.agent.cuya` (preserved)
- Version: `1.0.0` (`versionCode: 1`)
- Developer: `@ITSME.CUYA - SURYA ALFARIZKY`

## 1. User-Facing Surfaces Cleaned

| File | Change Summary |
| --- | --- |
| `metadata.json` | Removed `inspired by CUYARA-Core`; updated description to include AI Studio under `WA AGENT`. |
| `index.html` | Synced `<meta name="description">` and `og:description` with `metadata.json` (`WA AGENT`). |
| `src/index.css` | Updated header comment to WA AGENT 7-theme design system. |
| `src/core/designTokens.ts` | Updated `Iris Glass` theme `descriptionId` to `WA AGENT`. |
| `src/core/corePreferences.ts` | Updated comment attribution to `WA AGENT`. |
| `src/components/AboutView.tsx` | Replaced `CUYARA Core` heading with `WA AGENT Design System`; preserved `@ITSME.CUYA - SURYA ALFARIZKY`. |
| `src/core/vortexCatalog.ts` | Replaced user-facing `Vortex` strings in games, economy, `.bal`, and `.menu` descriptions with `WA AGENT`. |
| `bot-core/channelsConfig.ts` | Replaced `CUYARA Official Channel #N` with `WA AGENT Official Channel #N` and cleaned `sourceNote` text. |
| `.github/workflows/build-apk.yml` | Renamed workflow to `Build WA AGENT Android APK` and artifacts to `wa-agent-debug-arm64` / `wa-agent-release-arm64`. |
| `scripts/fetch-android-binaries.sh` | Updated header comment to `WA AGENT`. |
| `scripts/validate-apk.mjs` | Updated error/log labels to `WA AGENT`. |
| `android/app/src/main/res/values/strings.xml` | Verified already displays `WA AGENT` / `WA AGENT Runtime`. |

## 2. Preserved Internal Compatibility Identifiers (Not Shown to Users)

These identifiers were intentionally preserved to avoid breaking existing databases, encrypted vaults, Android Keystore entries, session tokens, or TypeScript module imports:

| Identifier | Location | Reason Preserved |
| --- | --- | --- |
| `itsmecuya/vortex` | Repository URL / docs | Mandatory rule: never rename GitHub repository. |
| `wa.agent.cuya` | Android `applicationId` | Mandatory rule: never rename Android package ID. |
| `data/vortex.sqlite` | DB default filename | Prevents orphaned databases / destructive migration of live `s1-fcbd5a` records. |
| `VORTEX_DATA_DIR`, `VORTEX_MASTER_KEY` | Env variable names | Backward compatibility with existing runtime/CI configs. |
| `KEY_ALIAS = "vortex_core_master_key_v1"` | `KeystoreVault.kt` | Changing Android Keystore alias would make existing encrypted vault keys unreadable. |
| `vortex_vault` | Android `SharedPreferences` | Preserves existing encrypted preferences on upgrade. |
| `LEGACY_PREFS_KEY = 'vortex_core_prefs_v2'` | `src/core/corePreferences.ts` | Migrates existing browser preferences cleanly. |
| `VORTEX:~` | Session codec & secret scanner (`validate-apk.mjs`, `logger.ts`) | Backward-compatible session import/redaction regex. |
| `source: 'CUYARA-Core'` | `bot-core/channelsConfig.ts` (internal provenance field) | Internal metadata field never rendered directly as user branding. |
| Internal TS symbols (`VortexDatabase`, `VortexPlugin`, `vortexApi`, `vortexCatalog.ts`, `vortexCore.ts`, `src/assets/images/vortex_*.jpg`) | Internal source code & asset imports | Avoids risky mass rename across 130+ tests without user-facing benefit. |

## 3. Verification

Automated brand consistency checks are enforced in `bot-core/tests/masterUpgrade.test.ts`.
