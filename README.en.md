# Windows corner alerts (dsh-windows-notify)

A DeepSeek Harness Host plugin. When a turn finishes, a goal blocks, a tool asks for approval, or a question waits for you, it shows a native bottom-right card on Windows; clicking the card brings DSH to the front (or opens the token-bearing local GUI URL if the window is gone).

## Triggers

| Event | Source | Card title |
| --- | --- | --- |
| `session/event` → `turn/end`, `reason.kind === 'completed'` | `dsh-session/src/types.ts` | Task complete |
| same, `reason.kind === 'blocked'` | same | Task blocked |
| waterfall `approval/request` | `dsh-user-approval/src/types.ts` | Approval needed |
| waterfall `user-questions/request` | `dsh-user-questions/src/types.ts` | Your answer needed |

Both waterfalls only enqueue a notification and then `return next()`; they never take part in the decision.

## Defaults

- **Only user-started turns are announced** — Bot-to-Bot delegations, scheduled tasks and background job callbacks stay silent. Approval and question cards are not restricted by trigger source.
- **No card while DSH is in the foreground** — when DSH has focus, the card is suppressed (both defaults can be turned off in config).

## Configuration

In the plugin row's `config` (`Settings → Plugins` → this plugin → Configure):

| Key | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Master switch |
| `timeoutMs` | `30000` | Display time; hovering pauses the countdown |
| `sound` | `false` | Play a system sound |
| `includeSubagents` | `false` | Also notify for subagent sessions (off by default) |
| `onlyUserTurns` | `true` | Only user-started turns; Bot chatter, scheduled and background tasks stay silent |
| `skipWhenFocused` | `true` | Suppress the card while DSH is in the foreground |
| `completed` / `blocked` / `approval` / `question` | `true` | Per-type switches |
| `maxQueue` | `3` | Queue cap; applies only to low-priority `completed` cards, high-priority cards are never dropped |
| `language` | `auto` | `auto` follows the system locale (`zh*` → Chinese, otherwise English), or `zh` / `en` |
| `appName` | `''` (auto) | Process name for the card header and focus detection; empty = detect from `DSH_NODE_EXECUTABLE` or `process.execPath` |
| `respectFullscreen` | `true` | Defer alerts during fullscreen, presentation or lock screen (exit code 3) |
| `deferRetryMs` | `30000` (min 500) | Retry interval for deferred cards |
| `deferMaxMs` | `1800000` (min 5000) | Drop a deferred card after this long from its first enqueue, with a warning |

## Install

In DSH, open `Settings → Plugins`, choose add-by-repository, and enter `https://github.com/Shay2208/dsh-windows-notify`. Enable the plugin in the same screen. The detail page shows a single feature image; all usage notes live in this description.

## Known limitations

- Tested on Windows 11 only; the card appears roughly one second after a turn ends.
- Fullscreen / presentation / lock screen are treated as do-not-disturb (alerts deferred or dropped).
- `language=en` switches the plugin's own text only; the card's `Segoe UI` font and clock follow the system locale.
- `activateTitle` is a deprecated compatibility input; use `appName`.

## Compatibility and degradation

- Supports DSH `^0.3.0-rc.4` (running version as the lower bound, prerelease suffix included); Windows 11 only.
- The plugin relies on DSH internal events (`agent/inbox/spliced`, `tool/ptc-dispatch-start`, `turn/end`, `approval/request`, `user-questions/request`) and the title service `ctx.sessionTitle`. Degradation: missing inbox events → the turn is treated as user-started (extra, never missing alerts); an unrecognized waiting card → falls back to "Task complete"; no title service → the working-directory name is shown.
- After editing `index.js`, disable and re-enable the plugin under `Settings → Plugins`; `notify.ps1` takes effect immediately (a fresh process per card).

## Privacy

- Alert text is passed to a local PowerShell process through `%TEMP%\dsh-windows-notify\*.json`, which also contains the local GUI launch token. The file is readable only by the current user and is deleted as soon as the card closes.
- Nothing is sent over the network; clicking only brings the local DSH window to the front.

## Development and testing

- `node --check index.js` for syntax.
- `node test/index.test.mjs` — 29 scenarios, subprocesses and schemastery stubbed, no real card shown. The loader regenerates a stub module from `..\index.js` on every run, so tests always follow the source.

## Disclaimer

This is an unofficial community plugin, not affiliated with or endorsed by DeepSeek. DeepSeek Harness and DSH are names of their respective owners.
