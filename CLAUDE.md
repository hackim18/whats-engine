# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A WhatsApp bot built on `@whiskeysockets/baileys` (unofficial WhatsApp Web protocol client). Runs as a long-lived Node.js process that maintains a persistent WebSocket to WhatsApp servers — **not** suited for serverless platforms (Vercel, Lambda, etc.).

Single-file implementation in `src/index.ts`. Two concurrent surfaces share one Baileys socket:

1. **Inbound message handler** (`messages.upsert`) — currently a simple echo bot, filters `msg.key.fromMe` to avoid feedback loops and `type === 'notify'` to skip history-sync replay.
2. **Stdin CLI** (`startCli`) — readline prompt that runs in the same terminal as the bot, parses commands like `send <number> <message>`, and uses the live socket to send WhatsApp messages.

The CLI and bot share state via a module-level `currentSock: WASocket | null`. On disconnect, `startBot()` recursively calls itself to reconnect and overwrites `currentSock` with the new socket — the CLI keeps working because it always reads through that reference.

## Commands

```
npm run dev       # run bot (tsx, no watch — see "Critical quirks" below)
npm start         # same as dev (no watch)
npm run build     # tsc compile to dist/
npm run logout    # rm -rf auth_info_baileys/ — forces QR re-pair on next run
LOG_LEVEL=debug npm run dev    # re-enable Baileys internal pino logs (default: silent)
```

No tests, lint, or CI configured.

## Critical quirks

These are non-obvious and were discovered by hitting them in practice:

- **Do NOT use `tsx watch` for `npm run dev`.** Two reasons compound:
  1. Baileys writes session files to `auth_info_baileys/` constantly (every cred update, every message). `tsx watch` sees these writes and restarts → which triggers more writes → infinite restart loop. The `--ignore "auth_info_baileys/**"` flag fixes that, but…
  2. `tsx watch` also treats **pressing Enter in the terminal as a manual-restart signal**. This hijacks every command submission to the stdin CLI. There is no flag to disable this.

  Conclusion: use plain `tsx` and restart manually on code changes. Auto-reload is anti-useful for this bot anyway — every restart drops the WhatsApp connection and may eventually trigger rate limiting.

- **`auth_info_baileys/` is the WhatsApp identity.** Losing or leaking it = full re-pair via QR (and anyone with the files can impersonate the linked device). It's gitignored. Do not commit, do not delete unless intentionally resetting.

- **Phone numbers must be JIDs.** WhatsApp uses `<digits>@s.whatsapp.net` for individuals and `<groupid>@g.us` for groups. Numbers must be in international format with country code, **no `+`, no spaces, no leading 0** (e.g. `628123456789`, not `+62 812-3456-789` or `08123456789`). The `toJid()` helper handles formatting; `handleSend()` validates length ≥ 8 digits.

- **Baileys logger is silenced by default.** `src/index.ts` sets `pino({ level: 'silent' })` because Baileys' internal "init queries" routinely emits 408 timeouts that look alarming but are harmless (sends still work — server-returned message IDs are the proof). Override with `LOG_LEVEL=debug` when actually debugging Baileys internals.

- **Reconnect is recursive.** `startBot()` calls itself from the `connection: 'close'` handler when `statusCode !== loggedOut`. Anything that should survive reconnect must live at module scope (like `currentSock`) — values captured in the prior closure are stale after reconnect.

- **`cliStarted` flag.** The stdin CLI must only be initialized once, but `connection: 'open'` fires again on every reconnect. The flag prevents stacking multiple readline interfaces on stdin.

## Deployment constraint

Baileys requires persistent process + persistent filesystem (for `auth_info_baileys/`). Suitable: Railway, Fly.io, Render (without auto-sleep), Oracle Cloud Free, any VPS. Unsuitable: Vercel, Netlify, Cloudflare Workers, AWS Lambda — any serverless platform with execution-time limits or ephemeral filesystems.
