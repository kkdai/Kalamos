# Tab restore and reopen closed tab (#169, #170)

Open tabs and the active tab are restored after relaunch; ⇧⌘T reopens the most recently closed tab.

## Sub-features

- `reopen` ⇧⌘T / File > Reopen Closed Tab restores the last closed tab with its content.
- `restore` relaunch brings back tabs and the active one.

## How to get to it (user POV)

- Close with ⌘W; reopen with ⇧⌘T.

## Driving it with verify.mjs

Preconditions: one or more files opened.

- **Reopen.** `v menu file.closeTab`; `v state` shows the tab gone. `v shortcut Cmd+Shift+T`; `v wait --selector .k-tab --text notes.md`; `v state` shows `notes.md` active.
- **Restore across restart.** Not drivable here: `cleanup` wipes the app data. Use the fixed Phase 1 → Phase 2 flow in `scripts/smoke-macos.mjs` (step 6).

## Gotchas

- Synthetic ⇧⌘T works because the shortcut is handled in JS (`src/main.ts` keydown); native menu accelerators are not triggered by `v shortcut`.
- Relaunch restoration is covered by the fixed smoke, not by the interactive driver.
