# VORTEX — 166-Feature Parity Inventory Matrix

Reference behavior audit: `teethaking/Vortex-WhatsApp-AI-Bot` (no LICENSE file — zero source code copied; all handlers independently re-implemented in TypeScript).
Reuse authorization: `itsmecuya/wa-agent` (developer-owned — Studio Inbox & read-receipt separation).

## Priority Status
- Android APK build, signing, and release workflow remain preserved in `/android/` and `.github/workflows/build-apk.yml`, paused until Preview verification is complete.
- WhatsApp linked-device caveat: WhatsApp delivers view-once messages reliably to Android-identity linked devices, whereas pairing codes may reject Android identity. QR linking is the reliable path.

## Summary
- **Total Items**: 166 (153 upstream primary commands + 13 passive/runtime/governance features)
- **Registered Plugins**: 30 (164 unique commands)
- **Logic Status — PASS**: 163
- **Logic Status — PARTIAL**: 3 (`.ai` / `.ask` awaiting optional `GEMINI_API_KEY`; `.exportsession` intentionally redacted for security)
- **Logic Status — BLOCKED**: 0
- **Live WhatsApp Status — NOT_RUN**: 165 (requires paired WhatsApp socket)

## Runtime Dependency Readiness
| Dependency | Detected | Path / Status |
| --- | --- | --- |
| FFmpeg | YES | /usr/bin/ffmpeg |
| FFprobe | YES | /usr/bin/ffprobe |
| ImageMagick | YES | /usr/bin/convert (`magick` alias absent, `convert` works) |
| yt-dlp | YES | /app/applet/bin/yt-dlp |
| Gemini API (Optional) | NO | unset — optional; core commands work without it |
| pip3 | NO | Not installed (not required; standalone ./bin/yt-dlp is installed) |

## Full 166-Item Matrix
| # | Feature / Command | Category | Upstream Source | VORTEX Implementation | Dependencies | Logic | Preview | Live WA | Notes |
| ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | .addsudo | admin | `plugins/admin.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 2 | .delsudo | admin | `plugins/admin.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 3 | .sudolist | admin | `plugins/admin.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 4 | .mode | admin | `plugins/admin.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 5 | .reactions | admin | `plugins/admin.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 6 | .setcmd | admin | `plugins/admin.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 7 | .delcmd | admin | `plugins/admin.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 8 | .listcmd | admin | `plugins/admin.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 9 | .setcookies | admin | `plugins/admin.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 10 | .delcookies | admin | `plugins/admin.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 11 | .setmenu | admin | `plugins/admin.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 12 | .ai | ai | `plugins/ai.js` | bot-core/plugins (registered) | gemini | PARTIAL | PARTIAL | NOT_RUN | Optional/missing dependency: gemini |
| 13 | .aichat | ai | `plugins/ai.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 14 | .ask | ai | `plugins/ai.js` | bot-core/plugins (registered) | gemini | PARTIAL | PARTIAL | NOT_RUN | Optional/missing dependency: gemini |
| 15 | .allow | ai | `plugins/ai.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 16 | .deny | ai | `plugins/ai.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 17 | .revoke | ai | `plugins/ai.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 18 | .aiperms | ai | `plugins/ai.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 19 | .antidelete | antidelete | `plugins/antidelete.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 20 | .antiedit | antidelete | `plugins/antidelete.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 21 | .dl | download | `plugins/download.js` | bot-core/plugins (registered) | yt-dlp | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 22 | .spotify | download | `plugins/download.js` | bot-core/plugins (registered) | yt-dlp, ffmpeg | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 23 | .audio | download | `plugins/download.js` | bot-core/plugins (registered) | yt-dlp, ffmpeg | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 24 | .wcg | games | `plugins/games.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 25 | .wordle | games | `plugins/games.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 26 | .hangman | games | `plugins/games.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 27 | .scramble | games | `plugins/games.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 28 | .trivia | games | `plugins/games.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 29 | .join | games | `plugins/games.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 30 | .leave | games | `plugins/games.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 31 | .endgame | games | `plugins/games.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 32 | .games | games | `plugins/games.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 33 | .lb | games | `plugins/games.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 34 | .menu | general | `plugins/general.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 35 | .ping | general | `plugins/general.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 36 | .kick | group | `plugins/group.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 37 | .dlt | group | `plugins/group.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 38 | .tempkick | group | `plugins/group.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 39 | .close | group | `plugins/group.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 40 | .open | group | `plugins/group.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 41 | .sort | group | `plugins/group.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 42 | .antifake | groupextras | `plugins/groupextras.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 43 | .pdm | groupextras | `plugins/groupextras.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 44 | .vote | groupextras | `plugins/groupextras.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 45 | .promote | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 46 | .demote | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 47 | .kickall | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 48 | .tagall | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 49 | .hidetag | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 50 | .tagadmins | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 51 | .link | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 52 | .resetlink | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 53 | .gname | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 54 | .gdesc | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 55 | .setgpp | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 56 | .antilink | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 57 | .antiword | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 58 | .warn | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 59 | .warnings | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 60 | .resetwarn | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 61 | .filter | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 62 | .stop | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 63 | .filters | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 64 | .poll | groupmgmt | `plugins/groupmgmt.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 65 | .bal | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 66 | .daily | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 67 | .work | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 68 | .rob | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 69 | .slots | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 70 | .coinflip | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 71 | .dep | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 72 | .with | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 73 | .give | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 74 | .shop | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 75 | .buy | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 76 | .inv | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 77 | .rich | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 78 | .8ball | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 79 | .compliment | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 80 | .roast | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 81 | .pickupline | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 82 | .ship | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 83 | .rate | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 84 | .truthordare | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 85 | .wyr | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 86 | .advice | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 87 | .dadjoke | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 88 | .rps | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 89 | .ttt | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 90 | .animequote | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 91 | .anime | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 92 | .manga | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 93 | .animerec | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 94 | .bible | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 95 | .quran | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 96 | .currency | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 97 | .book | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 98 | .npm | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 99 | .genusername | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 100 | .standings | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 101 | .matches | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 102 | .getgrouppp | ibro | `plugins/ibro.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 103 | .image | image | `plugins/image.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 104 | .tomp3 | media | `plugins/media.js` | bot-core/plugins (registered) | ffmpeg | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 105 | .voice | media | `plugins/media.js` | bot-core/plugins (registered) | ffmpeg | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 106 | .tovideo | media | `plugins/media.js` | bot-core/plugins (registered) | ffmpeg | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 107 | .take | media | `plugins/media.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 108 | .play | music | `plugins/music.js` | bot-core/plugins (registered) | yt-dlp, ffmpeg | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 109 | .playdoc | music | `plugins/music.js` | bot-core/plugins (registered) | yt-dlp, ffmpeg | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 110 | .yts | music | `plugins/music.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 111 | .lyrics | music | `plugins/music.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 112 | .remind | remind | `plugins/remind.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 113 | .reminders | remind | `plugins/remind.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 114 | .savestatus | status | `plugins/status.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 115 | .sticker | sticker | `plugins/sticker.js` | bot-core/plugins (registered) | ffmpeg | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 116 | .s+a | sticker | `plugins/sticker.js` | bot-core/plugins (registered) | ffmpeg | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 117 | .toimg | sticker | `plugins/sticker.js` | bot-core/plugins (registered) | ffmpeg | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 118 | .alive | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 119 | .runtime | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 120 | .jid | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 121 | .getpp | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 122 | .setpp | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 123 | .setbio | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 124 | .block | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 125 | .unblock | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 126 | .afk | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 127 | .exportsession | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PARTIAL | PASS | NOT_RUN | Intentionally refuses to echo raw credentials into chats for security |
| 128 | .calc | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 129 | .weather | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 130 | .wiki | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 131 | .define | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 132 | .translate | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 133 | .short | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 134 | .qr | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 135 | .ss | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 136 | .github | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 137 | .price | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 138 | .quote | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 139 | .joke | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 140 | .fact | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 141 | .dice | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 142 | .flip | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 143 | .pick | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 144 | .password | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 145 | .time | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 146 | .fancy | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 147 | .base64 | tools | `plugins/tools.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 148 | .tts | tts | `plugins/tts.js` | bot-core/plugins (registered) | ffmpeg | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 149 | .update | update | `plugins/update.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 150 | .vv | viewonce | `plugins/viewonce.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 151 | .save | viewonce | `plugins/viewonce.js` | bot-core/plugins (registered) | — | PASS | PARTIAL | NOT_RUN | Handler implemented; requires paired WhatsApp socket for live chat execution |
| 152 | .reactsave | viewonce | `plugins/viewonce.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 153 | .setreact | viewonce | `plugins/viewonce.js` | bot-core/plugins (registered) | — | PASS | PASS | NOT_RUN | Real handler implemented and runnable in Preview Command Runner |
| 154 | Passive: Anti-Delete Event Capture | Privacy | `plugins/antidelete.js` | whatsappRuntime.ts:handleMessagesUpdate | baileys, sqlite | PASS | PARTIAL | NOT_RUN | Detects protocol revoke stub types 1/68 and recovers stored message text. |
| 155 | Passive: Anti-Edit Diff Capture | Privacy | `plugins/antidelete.js` | whatsappRuntime.ts:handleMessagesUpdate | baileys, sqlite | PASS | PARTIAL | NOT_RUN | Records editedFromText diff in SQLite and notifies owner when enabled. |
| 156 | Passive: View-Once Auto-Save | Privacy | `plugins/viewonce.js` | whatsappRuntime.ts:handleMessagesUpsert | baileys, sqlite | PASS | PARTIAL | NOT_RUN | Unwraps viewOnceMessage/V2/V2Extension and stores media locally when enabled. |
| 157 | Passive: Anti-Link Group Guard | Moderation | `plugins/groupmgmt.js` | plugins/groupPlugins.ts:onMessage | sqlite | PASS | PARTIAL | NOT_RUN | Matches URLs, deletes message, increments persisted warning counter. |
| 158 | Passive: Anti-Spam Flood Guard | Moderation | `plugins/groupmgmt.js` | plugins/groupPlugins.ts:onMessage | sqlite | PASS | PARTIAL | NOT_RUN | Tracks burst rate per sender/group and warns on flood threshold. |
| 159 | Passive: Anti-Toxic Keyword Guard | Moderation | `plugins/groupmgmt.js` | plugins/groupPlugins.ts:onMessage | sqlite | PASS | PARTIAL | NOT_RUN | Filters blocked terms and deletes offending messages. |
| 160 | Passive: Anti-Word Custom List Hook | Moderation | `plugins/groupmgmt.js` | plugins/groupExpanded.ts:onMessage | sqlite | PASS | PARTIAL | NOT_RUN | Per-group SQLite-persisted custom blocked word filter. |
| 161 | Passive: Group Auto-Reply Filters Hook | Moderation | `plugins/groupmgmt.js` | plugins/groupExpanded.ts:onMessage | sqlite | PASS | PARTIAL | NOT_RUN | Responds automatically to exact triggers saved via .filter. |
| 162 | Passive: Sticker SHA-256 Command Trigger | Sticker | `plugins/admin.js` | whatsappRuntime.ts:handleMessagesUpsert | sqlite | PASS | PARTIAL | NOT_RUN | Hashes incoming stickers with SHA-256 and executes bound command. |
| 163 | Passive: AFK Return Auto-Clear | Tools | `plugins/tools.js` | plugins/toolsExpanded.ts:onMessage | sqlite | PASS | PARTIAL | NOT_RUN | Clears AFK state when user sends a new message. |
| 164 | Passive: Incoming Call Auto-Reject | Privacy | `lib/bootstrap.js` | whatsappRuntime.ts:handleIncomingCalls | baileys | PASS | PARTIAL | NOT_RUN | Rejects incoming call offers when antiCallEnabled is true. |
| 165 | Passive: Auto-Read Status Feed | Privacy | `plugins/status.js` | whatsappRuntime.ts:handleMessagesUpsert | baileys | PASS | PARTIAL | NOT_RUN | Reads status@broadcast updates only when explicitly enabled (default OFF). |
| 166 | Governance: Studio Inbox Read-Receipt Separation | Privacy | `itsmecuya/wa-agent` | bot-core/readReceipts.ts + studioInboxService.ts | sqlite | PASS | PASS | PASS | Default policy never; viewing locally never calls sock.readMessages(). |
