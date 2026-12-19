---
name: verify
description: Drive the REAL Kalamos desktop app (Tauri + WKWebView, macOS) one step at a time (open files, type, paste HTML, menu actions, shortcuts, external file edits, screenshots) and keep evidence. Use to prove a change you just made behaves in the real app, not in the IPC-mock Playwright browser.
---

# Verify Kalamos in the real app

~280 Playwright e2e tests run against an IPC mock in a browser. They cannot see real Tauri IPC, the filesystem, file watchers or WKWebView (the 0.15.0 incident only broke in the production build). This skill drives the real binary instead, built on the #175 `smoke-test` harness (`src-tauri/src/smoke.rs`). Driver: `node .claude/skills/verify/verify.mjs <command>` (alias in examples: `v`). Every command prints one JSON object and exits 1 on failure, so you can run steps one by one and read each result. `v help` lists all commands.

```bash
# If your cargo uses a custom CARGO_TARGET_DIR, keep it exported for build AND launch (launch reads <target>/debug/kalamos).
v(){ node .claude/skills/verify/verify.mjs "$@"; }
```

## Launch

1. Build what you changed (frontend is embedded; skip steps that are current):
   `npm run build` then `cargo build --manifest-path src-tauri/Cargo.toml --features smoke-test,tauri/custom-protocol` (or `v launch --build`).
2. `v launch` starts `target/debug/kalamos` with `KALAMOS_SMOKE_MODE=interactive`, app data in `/tmp/kalamos-test/verify/appdata` (bundle id `io.kalamos.app.smoke`, incognito WebView), fixtures in `/tmp/kalamos-test/verify/work`, and a fresh evidence dir `.verify-evidence/<run-id>/`. It refuses binaries without the harness marker, and refuses to start while another verify instance is alive. Ready means the frontend reported ready AND the CodeMirror editor is mounted (not just that the process exists). A real window appears on screen; that is expected.
3. The app starts empty (just the Welcome tab). Create fixtures with `v write <name> <text>` (always under the work dir) and open them.

## Doctor

`v doctor` is read-only: checks process alive, binary has the harness, frontend ready, editor mounted, no captured JS errors; exits 1 with `problems` otherwise. Run it first whenever something looks off. If it fails, `v cleanup` and `v launch` again. Pass `--idle [sec]` (default `120`) to verify the app still responds after an idle gap.

## Drive

Real user-level inputs, one result per call:

| Command | What it does in the app |
| --- | --- |
| `v open a.md [b.md]` | real `open_with` pipeline (same as Finder/Dock open) → new tab(s) |
| `v open-folder dir` | opens the folder in the sidebar (Open Folder menu action with a path; the native dialog is stubbed) |
| `v rename path newName` | right-click the sidebar row → Rename → type → Enter (file or folder) |
| `v type [--end] "text"` | `insertText` at the caret (or end of doc) in the editor; into the focused `<input>`/`<textarea>` when one has focus (toolbar fields, dialogs) |
| `v paste-html f.html [f.txt]` | dispatches a real `paste` ClipboardEvent with `text/html` (+ plain) |
| `v paste-image f.png [mime]` | dispatches a real `paste` ClipboardEvent carrying an image `File` |
| `v menu file.save` | native-menu action id (`file.save`, `file.saveAs`, `file.exportPdf`, `file.versionHistory`, `file.closeTab`, `file.newTab`, `file.reopenClosedTab`…; full list: `src/main.ts` menu handler map) |
| `v shortcut Cmd+Shift+T` | keydown on the focused element (JS-handled shortcuts: ⌘T, ⌘W, ⇧⌘T, ⌃Tab). Native-menu-only accelerators need `v menu` |
| `v focus`, `v blur` | dispatches synthetic `window` `focus` + `document` `visibilitychange` (or `window` `blur`) inside the WebView without stealing OS focus; triggers focus-driven checks such as snippet sync and external-change checks (#244) |
| `v click --selector S [--text T] [--meta]` / `--text T` | click a button/option/tab by `data-testid`/class/visible text |
| `v query S`, `v state` | element text+attrs; tabs, status bar, external-change banner, autocomplete options, broken links, JS errors |
| `v wait --selector S [--text T] [--gone]`, `--doc-includes T`, `--status-includes T` | poll until true (default 10 s, `--timeout ms`); prefer this over sleeping |
| `v write-recovery id f.md draft [--baseline-from-disk]`, `v crash`, `v launch --keep-data` | simulate a crash: recovery entry, SIGKILL, restart with data kept ([features/crash-recovery.md](features/crash-recovery.md)) |
| `v external-write f.md "text"` | modifies the file behind the app's back (mtime bumped +2 s) |
| `v set-save-path out.pdf` | answers the next save dialog (the native dialog plugin is replaced by a non-blocking stub) |

Stable handles: `[data-testid=external-change-banner]` (`data-visible`, `data-kind`), `external-change-keep-mine|load-disk|save-as|recreate`, `history-modal|history-item|history-restore|history-cancel` (items carry `data-version-id`), `.k-tab` (`data-active`, `data-dirty`), `#status`, `.cm-tooltip-autocomplete [role=option]`, `[data-broken-link]`. Feature recipes: [features/README.md](features/README.md).

## Evidence

- Every command is appended to `.verify-evidence/<run-id>/log.jsonl` (command, args, result). `v note "what I am proving"` adds your own line.
- Mutations need a second view: after `v menu file.save` run `v read-disk f.md`; after typing run `v read-doc` (real CodeMirror document, saved as `read-doc-*.md`).
- `v screenshot <name>` saves `<name>.png` plus `<name>.state.json`. The PNG is the app's own WebView content, rendered by WebKit inside the app (`smoke_capture_webview`, `WKWebView takeSnapshot`). It is NOT a screen grab: other windows on top of Kalamos, the desktop and other apps can never appear, and no Screen Recording permission is needed. Native menus, the title bar and OS dialogs are not part of it; for those save only state (`v state`, `v read-doc`) and do not try to capture them. Never call the OS screen-capture tool (`check:rules` rule `no-screen-capture` fails on it, #219). Take one after the action, showing the resulting state, and Read the PNG to look at it.
- `v inspect-pdf out.pdf` reports pages and embedded built-in fonts.
- Proof standard: exercise the user path (menu/shortcut/paste/open), not internal setters; capture action and result; check the disk side effect; the harness's `smoke_*` IPC commands are only the transport, never the thing under test.

## Cleanup

`v cleanup` sends SIGTERM to the pid it started (never kills by name), deletes `/tmp/kalamos-test/verify`, and KEEPS `.verify-evidence/` (gitignored). `--rm-evidence` also deletes the evidence. Run it after any failed attempt too.

## Gotchas

- **Never in release.** `smoke-test` is debug-only (`compile_error!` in release); CI/release run `scripts/check-no-smoke-in-binary.mjs`, whose marker list includes the interactive `smoke_ctl_*` commands. After touching harness code run `cargo build --bin kalamos` (no features) + that script.
- **Shared Cargo target dir**: another build without `--features smoke-test` can overwrite `debug/kalamos`; `launch` then refuses it (marker check). Rebuild with the feature.
- **Not verifiable here**: native file dialogs (Open/Save As/Open Folder; stubbed: open returns nothing, confirm/ask return false, so flows that need a confirm are untestable), auto-update (needs signing keys), Dock/Finder drag-drop, IME composition, real OS clipboard (paste is a synthetic event), real trusted keystrokes (shortcuts are synthetic keydown), Windows.
- **Windows**: not driven by this skill. `scripts/smoke-windows.mjs` (tauri-driver + msedgedriver WebDriver, see `docs/testing.md`) is the fixed 6-step Windows smoke; an interactive WebDriver port is not built yet.
- The WebView CSP forbids `eval`, so there is no arbitrary-JS escape hatch; use `query`/`click`/`state`.
- One instance only; the workspace is wiped on every `launch`. Don't point `write`/`open` at paths outside `/tmp/kalamos-test/verify/work` (the driver refuses).
- The Welcome tab is always present at start; closing the last real tab can hide the tab bar (`state.tabs` empty).
- Rebuild after every frontend change (`npm run build` is embedded into the binary), otherwise you verify stale code.
- **Idle responsiveness & timeout diagnostics (#228)**: Previously, when the window was occluded, on another Space, or the display was off, macOS App Nap and WKWebView occlusion throttling suspended `DOMTimer` (`setTimeout`) in `WebKit.WebContent`, stopping the old JS poll loop (and `defaults write io.kalamos.app.smoke NSAppSleepDisabled` had no effect because the bare debug binary has `bundleID=[ NULL ]`). The `smoke-test` harness now disables App Nap via `NSProcessInfo` `beginActivityWithOptions` (`UserInitiatedAllowingIdleSystemSleep | LatencyCritical`) and moves `smoke_ctl_poll` (25 s long-poll) and `smoke_ctl_sleep` onto native Rust threads so command delivery wakes `WKWebView` directly without JS timers. Use `v doctor --idle` (default 120 s) to self-check after an idle gap; on timeout, `verify.mjs` reports `stuckAt` (`command-not-consumed`, `awaiting-handler-reply`, `reply-mismatch`, or `app-exited`), `ctlDir`, `processInfo`, and log paths.
- **Per-run & per-worktree isolation (#230)**: every `v launch` generates a unique `run-id` and creates an isolated run directory `/tmp/kalamos-test/verify-<run-id>/{work,appdata,ctl,session.json}`, binding it to the current worktree via `.verify-evidence/current-run.json` (pass `--run <run-id>` or `KALAMOS_VERIFY_RUN_ID=<run-id>` to target a specific run explicitly). Every command and reply carries `runId` and is verified by both Rust (`smoke_ctl_poll`/`smoke_ctl_reply` against `KALAMOS_SMOKE_RUN_ID`) and `verify.mjs`—mismatched or missing `runId` is rejected immediately (`refused reply with mismatched runId` / `runId mismatch`). Because macOS smoke instances still share bundle id `io.kalamos.app.smoke`, `v launch` claims an atomic lock at `/tmp/kalamos-test/verify-active.lock`; if another worktree already has a live instance, `v launch` fails immediately with `another verify instance is already running (shared bundle id io.kalamos.app.smoke): worktree=<path>, pid=<pid>, runId=<id>; wait for that worktree to run \`v cleanup\` before launching (never double-drive)` instead of overwriting or cross-sending commands. `v cleanup` only stops and deletes the current worktree's own run.
- **Never steal OS focus (#244)**: never activate the smoke app (or another app) or set `frontmost` via AppleScript — bringing the test window to the foreground steals keyboard focus from whatever the user is typing in and can inject real keystrokes into the test document. Use `v focus` / `v blur` instead, which dispatches synthetic `focus` / `visibilitychange` / `blur` events inside the WebView (`check:rules` rule `no-osascript-focus` blocks focus-switching AppleScript in `scripts/` and `.claude/skills/`).
- **`read-doc` reads CodeMirror `state.doc`, never DOM text (#237)**: `v read-doc` (and `v wait --doc-includes`) always reads `view.state.doc.toString()` via CodeMirror's `EditorView` (`cmTile.root.view` on CodeMirror >= 6.40, falling back to `cmView` on older versions). If the `EditorView` cannot be accessed, `read-doc` fails explicitly rather than silently falling back to `.cm-line` DOM text (which drops frontmatter `---` delimiters, alters indented fences, and leaks widget text).
