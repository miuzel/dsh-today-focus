# dsh-today-focus

English | [中文](README.zh.md)

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![DSH: 0.3.0-rc.4 / 0.4.0-rc.1](https://img.shields.io/badge/DSH-0.3.0--rc.4%20%7C%200.4.0--rc.1-4176e6.svg)

A browser-side sidebar plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) that keeps a large workspace list manageable. When you have dozens of registered workspaces, the default sidebar spends most of its height on folders you are not working in today. `dsh-today-focus` projects the official `ui-workspace` browser so that groups start collapsed, only today's active workspaces (plus the current session's workspace) appear by default, and today's active sessions get pinned with native DSH Pin.

Everything happens in the browser through a component wrapper (`HOC`) around the official `sidebar.workspaces` entry. It does **not** patch DSH core files, does **not** modify workspace or session archive flags, and does **not** rewrite Host workspace order or persisted `groupExpansion` preferences.

![Sidebar preview](docs/preview.png)

## What it does

- **Collapsed by default**: every page load and every local midnight starts with all workspace groups (including Ungrouped and the current session's group) collapsed. You can still expand or collapse any group by clicking its header; those choices last for the current page session only.
- **Expand all / Collapse all toggle**: the toolbar's rightmost icon button and the matching item in the workspace right-click menu follow what is currently on screen. When every visible top-level group is collapsed, both controls read **Expand all**; as soon as any visible group is expanded, they switch to **Collapse all**. In the `flat` (single list) grouping mode there are no group headers, so this button is hidden and workspace context menus are not shown.
- **Today-only workspace scope with one-click All**: the toolbar's `Today` / `All` segmented switch scopes the list to workspaces that had activity today plus the workspace of the currently open session. Active workspaces sort by their most recent activity first; the non-today workspaces are view-hidden only. Switching to `All` shows every workspace in the original Host order.
- **Automatic native Pin for today's active sessions**: the plugin calls `ctx.workspaces.pinSession` for sessions active today. Because native Pin is used, pinned sessions lead their own group in grouped/tree modes and lead the entire list in `flat` mode. An ownership ledger distinguishes pins created by the plugin from pins you placed yourself (see [Auto-pin rules](#auto-pin-rules)).
- **Search and archive filters take precedence**: typing in the sidebar search box temporarily switches to the full session and workspace index. Switching native archive visibility to show or show-only archived sessions temporarily bypasses the Today filter so native archive browsing stays intact.
- **Confirmation guard for "Archive all sessions"**: intercepts DSH's built-in, zero-confirmation "Archive all sessions" action and asks first. The dialog offers a default **Archive non-pinned sessions only** branch that preserves all pinned sessions and their pins, alongside an explicit all-inclusive branch. Toggle it from the plugin's own settings card on the **Plugins** page.

## Compatibility

| Item | Supported / tested value |
| --- | --- |
| DeepSeek Harness | `engines.dsh: ^0.3.0-rc.4 \|\| ^0.4.0-rc.1` (verified live on `0.3.0-rc.4`; interfaces, upgrade guides, and `dsh-app-boot` `evaluatePluginCompatibility` verified on `0.4.0-rc.1`) |
| Node.js (build and tests only) | `engines.node: >=22` (developed and tested on Node `v26.13.1`); installing from GitHub or `.tgz` uses the prebuilt `client.js` and requires no build step |
| Grouping modes | `workspace` (按工作区), `workspace-tree` (按工作区树), `flat` (单列表) |
| Coexisting plugins | Verified live alongside `dsh-session-manager@0.8.2` (its `workspaces.list` snapshot wrapper and this plugin's HOC projection do not overwrite each other) |
| Runtime dependencies | None (the client bundle requires only the shared baseline `react` module supplied by DSH's module loader) |

## Installation

### 1. From GitHub (recommended for source tracking)

Because `client.js` is prebuilt and committed at the repository root, DSH can load this package directly from GitHub without running a build on your machine.

In the Web GUI, open **Plugins** → **Add plugin** and install from GitHub with the spec:

```text
github:miuzel/dsh-today-focus
```

Or run the DSH CLI for your profile (`web` is shown; substitute your profile name):

```sh
dsh plugin --profile web add github:miuzel/dsh-today-focus
```

### 2. From a release tarball (`.tgz`)

Download `dsh-today-focus-0.1.3.tgz` (or the latest release asset) from the [GitHub Releases](https://github.com/miuzel/dsh-today-focus/releases) page, then install it through **Plugins** → **Add plugin** (local file / tarball path), or reference its local path as a `file:` dependency for your profile. You can also pass the downloaded `.tgz` to `dsh plugin` using the file spec supported by your DSH version.

### 3. Local development link

To develop against a checkout on your machine, install it as a local directory from **Plugins** → **Add plugin**, or link it in your profile directory:

```sh
npm run build
npm run check
```

After modifying `src/core.js` or `src/client-body.js`, run `npm run build` to regenerate `client.js` (or trigger the plugin's enable toggle in **Plugins** so Client HMR loads the updated `client.js`). Disabling and re-enabling the plugin from the Plugins page reloads the client module in an open Web page without restarting the DSH Host process.

> **Desktop note:** if you run the packaged DSH Desktop app, install and manage the plugin through the app's **Plugins** page rather than editing the managed Desktop profile manually.

## Using the sidebar

The plugin adds a slim 28px bar directly above the official workspace section header and two items at the bottom of each workspace's context menu (right-click or the row's `⋯` menu). All colors come from DSH `--dsw-alias-*` theme tokens.

### Toolbar controls

| Part | Behavior |
| --- | --- |
| Status label on the left | Shows `Active today · {n}` in Today mode (`{n}` is the number of currently rendered top-level group headers), `All workspaces` in All mode, `Archive filter on` when a non-default native archive filter is active, and `Searching all sessions` while the search box has text. The leading dot is blue when the Today filter is actively filtering and gray when yielding. |
| `Today` / `All` segmented buttons | Selects Today-only scope or full workspace list for the current page session. Selection is never written to `localStorage`: reloading or crossing midnight returns to the default Today scope. When search or an archive filter override is active, the pressed state still reflects your underlying Today/All choice and is described by the status text for assistive technology. |
| Expand/Collapse icon button (right) | Shows **Expand all workspaces** (outward chevrons) when all visible top-level groups are collapsed, and **Collapse all workspaces** (inward chevrons) when any visible group is expanded. Only renders in `workspace` and `workspace-tree` modes. |

### Context menu items

On any workspace group header (right-click or `⋯` menu), below a separator:

- `Show only workspaces active today` or `Show all workspaces` (mirrors the current Today preference; clicking it also exits a native archive filter override).
- `Expand all workspaces` or `Collapse all workspaces` (mirrors the current visible group state).

## Detailed behavior

### What counts as "active today"

A session counts as active today when all of the following hold:

1. It is an ordinary listed session (`origin` is not `subagent` and not `side`).
2. It is not blank (`blank !== true`, so an unused New Session draft does not make a folder active) and not archived (`archivedSessionIds` does not contain it, including workspace-hidden archive entries projected by `dsh-session-manager`).
3. Either `updatedAt >= startOfToday` in local time (DSH's summary `updatedAt` tracks prompt and durable message activity), **or** `running === true` right now.

A workspace appears in Today mode if at least one member session in `workspace.sessionIds` is active today. The workspace of the current main-view session (walking up `parentId` through subagent/side lineage, just like `ui-workspace`) is always kept in Today mode too, so the session you are looking at never loses its folder header under you. Ungrouped sessions that are active today continue to form the native Ungrouped group when `stray.length > 0`.

**Overnight running sessions:** a session that has been running continuously since yesterday (`running === true`) counts as active today and renews its auto-pin. Once it stops running, it drops out on the next day (or next midnight rollover) if it also had no new activity timestamp today.

### Grouping and expansion state

- On initial page load and at local midnight, `groupExpansion` is projected so every rendered group defaults to `false`. This explicit `false` also disables `ui-workspace`'s automatic expansion of the current group and of default-expanded tree ancestors.
- Clicking a group header or clicking Expand all writes only to an in-memory `manualExpansion` override map. Your previously persisted `dsh.workspace.view.v5` expansion and manual-order records are not pruned or overwritten when non-today workspaces are hidden.
- Search-result navigation and native `reveal` requests call the wrapped `setGroupExpanded`, so opening a result expands its group and its tree ancestors and leaves them open until you collapse them or reload.

### Search and native archive filters

- **Search**: when the search input inside the workspace header contains non-whitespace text, both the session list (`ids` and `byId`) and the workspace list pass through unfiltered. The index covers every non-archived session allowed by the native archive filter, and search rows keep full workspace display labels. Clearing the input (clear button or `Escape` inside the input) restores Today filtering. Detection reads only the input's `.value` and listens for `input` / `keydown` / `click` events inside `[data-sidebar-workspace-header]`.
- **Archive filters**: when native archive visibility is `show` (show archived) or `only` (archived only), `isTodayScopeActive` becomes `false` and the list renders exactly what `ui-workspace` derives natively (so archived rows are never silently stripped by the Today activity check). During this state:
  - The status text shows `Archive filter on` (中文 `归档筛选中`) and the status dot turns gray.
  - The `Today` / `All` buttons keep `aria-pressed` matching your underlying Today/All preference rather than pretending `All` is selected.
  - Clicking either `Today` or `All` calls `actions.setArchivedFilter('default')` and applies the selected scope, so clicking a button always produces immediate visible feedback and never leaves a dead button.

### Drag and manual order protection

`ui-workspace` expects view actions to receive complete account orders, not filtered rows. `dsh-today-focus` protects your saved manual layouts in two ways:

- **Session reordering and `manual` mode**: the plugin wraps `actions.setOrderBy` and `actions.setSessionOrder`. It computes `initialOrders` from the unfiltered workspace membership and unfiltered session summaries using the same recency/manual reconciliation rules as `ui-workspace`. For a dragged account, it merges the dragged visible subsequence into the full account order by replacing slots occupied by visible members. This preserves both the relative order of hidden sessions and the saved order entries of hidden workspaces.
- **Workspace drag reorder**: in Today mode, workspaces are sorted by latest activity, not Host registry order. Dragging a workspace in Today mode is therefore intercepted before `workspaces.insertBefore` is called, so Host order is never modified and then unexpectedly snapped back. A native toast tells you to switch to `All` to reorder workspaces. In `All` mode, native workspace drag reorder works and persists normally.

## Auto-pin rules

Auto-pin uses DSH's Host-durable `ctx.workspaces.pinSession` and `ctx.workspaces.unpinSession` methods. Both are idempotent on the Host and serialized by the workspace registry.

Plugin bookkeeping is stored in `localStorage` under `dsh.today-focus.autopin.v1` with two maps:

- `autoPinned`: `{ [sessionId]: "YYYY-MM-DD" }` — only sessions whose `pinSession` RPC succeeded through this plugin.
- `manualUnpin`: `{ [sessionId]: "YYYY-MM-DD" }` — sessions whose auto-pin you cancelled; valid only for the local day written.

| Scenario | Plugin behavior |
| --- | --- |
| You manually pin a session (not in `autoPinned`) | Never claims it into `autoPinned` and never auto-unpins it, whether or not it is active today. |
| A session active today is already manually pinned | Leaves it alone (already in `pinnedSessionIds`); does not add it to `autoPinned`. |
| A new session becomes active today and is unpinned | Pins it via `pinSession`, then records `autoPinned[id] = todayKey` on success. |
| You manually unpin a plugin auto-pin | Detects that a non-pending `autoPinned` id disappeared from `pinnedSessionIds` (or was unpinned while the page was closed, including at first pass after reload). Removes it from `autoPinned`, records `manualUnpin[id] = todayKey`, and never re-pins it for the rest of today. |
| You manually pin a session blocked in `manualUnpin` today | Clears the block and does not add it to `autoPinned`, so ownership transfers to you and it will not be auto-unpinned later. |
| Day changes (local midnight, window focus, or tab visibility return) | Refreshes day bounds. Entries in `autoPinned` from an earlier day are unpinned if not active today (unless still pending), renewed to `todayKey` if active today. Entries from old `manualUnpin` dates are dropped on the next pass. |
| Budget | At most **50** plugin-owned auto-pins per day (configurable via `maxAutoPins`), selected by most recent activity (`updatedAt` descending, session id tie-break). Manual pins do not consume this budget. |
| Archived sessions and archived/hidden workspaces | Never pinned. Sessions in `archivedSessionIds` (which `dsh-session-manager` also populates for its archived workspaces) are excluded, and archived ids are skipped again right before each RPC. |
| Failure handling | Pin/unpin RPC failures are caught and retried after a 30-second per-session cooldown; they are never reported through blocking dialogs. |
| Multiple open tabs | Reconcile passes acquire an exclusive `navigator.locks` lock (`dsh-today-focus-autopin-v1`) when Web Locks is available and re-read `localStorage` inside the lock. `pendingOps` prevents double-scheduling an in-flight RPC within a tab. `storage` events trigger a reconcile pass when another tab updates the ledger. |

**Trigger timing:** reconcile passes are debounced by 350 ms after workspace/session list snapshot changes. A timer fires 1.5 seconds after each local midnight and reschedules itself; `window` `focus` and `visibilitychange` to `visible` also refresh the day boundary and schedule a pass (covering sleep/wake across midnight).

**Important things to know about native Pin visuals:**

- Auto-pinned rows use the exact same native pin icon as manual pins — the sidebar cannot tell them apart visually. A pin disappearing the next morning means only that its native Pin flag was released by the plugin, **not** that the session was deleted, archived, or lost. The session is still there under `All` or search.
- To keep a session pinned permanently, unpin it once and then pin it again manually from its row menu. The plugin recognizes the manual re-pin as user ownership and never removes it again. (Alternatively, let it drop its auto-pin on a non-active day and pin it manually.)
- Disabling or uninstalling the plugin does **not** bulk-unpin pins that are already on the Host; it stops the plugin's code cleanly. Existing pins remain as ordinary native pins until you unpin them. If you want the plugin to release its auto-pins before stopping it, set `"autoPinSessions": false` (or `"enabled": false`) in `dsh.today-focus.prefs.v1` and reload the page — the planner's off-branch unpins owned entries while leaving manual pins untouched.

## Archive-all confirmation guard

DSH's built-in **Archive all sessions** context-menu item (`ui-workspace`, `order: 250`) runs with **no confirmation dialog**, clears `pinnedSessionIds` for every archived session on the Host (pins are mutually exclusive with archival, so unarchiving does not restore them), and shows a **count-only toast with no Undo button**. Its only built-in safeguard is atomic refusal: if any candidate session has active work, the whole call is rejected.

This plugin intercepts that action at its shared client funnel — `ctx.workspaces.archiveAllSessions` (also called by `uiWorkspace.archiveAllSessions`, which is what the built-in menu item invokes) — and opens a DSH-themed modal dialog instead. It works at runtime without editing DSH files, and disabling the plugin restores the original method reference.

### What the dialog shows

- The workspace's display title, the number of unarchived candidate sessions (`total`), and how many of them carry a native pin (`pinned`), matching the Host's own candidate filter (`!archivedSet.has(id)`).
- **Option ① — Archive non-pinned sessions only (recommended)** (soft blue accent card):
  - Archives only the **non-pinned** unarchived sessions, sequentially, through `ctx.workspaces.archiveSession`.
  - Never calls `archiveSession` on pinned sessions, so **every pinned session and its pin stays untouched**.
  - Sessions with active work (`workspace/session-active` / `workspace/sessions-active`) are **skipped** rather than aborting the whole batch; other per-session errors are collected and reported in the summary count.
  - Shows live progress (`Archiving… (done / total)`) while running.
  - If there are 0 non-pinned sessions, this option is disabled and explains how many pinned sessions remain.
- **Option ② — Archive all (clears all pins)** (neutral or soft error-outlined card; its title turns to the error color token when pinned sessions would lose their pins):
  - Calls the **original native** `archiveAllSessions`, preserving Host's atomic active-work refusal.
  - On success, a summary toast states how many sessions were archived and how many pins were removed. On Host refusal or failure, the dialog stays open with an inline `role="alert"` message so you can switch to option ① or cancel.
- **Shared footnote**: states plainly that logs and files are not deleted, but restoring archives does not restore cleared pins.

### Summary toast, cancel semantics, and recovery entry

- Completed runs render **one** summary toast through DSH's native `workspace.toast.content` factory (`holdMs: 6500`, warning tone when pins were removed or sessions were skipped/failed). When at least one session was archived, the toast includes a **Show archived** action button that switches the native archive filter to `show` so you can review or unarchive rows immediately.
- To prevent `ui-workspace`'s menu callback from also rendering its native count-only toast, the plugin registers a **transparent priority shadow** on the `workspace.toast` keyed slot (`key: 'workspaceSessionsArchived'`, `priority: -10` vs native `0`, forwarding the original store handle, locale namespace, and `inject` factory). Non-handled notices delegate straight to the original `ArchiveToastEntry` component unchanged; handled runs (armed by a one-shot flag with a 1.5s auto-reset) and `count: 0` notices render nothing and call `dismissToast()`.
- **Cancel, `Escape`, close button, or mask click** settles the returned promise with `[]`. Because `count` is `0` and no `workspace/sessions-archived` event is emitted for empty lists, no "archived 0 sessions" toast and no archive change occur. Initial keyboard focus lands on **Cancel** (`data-modal-autofocus`), bare `Enter` on the dialog container is ignored, and Escape, Tab focus cycling, and focus restoration on close follow `ui-primitives`'s modal-layer behavior (`role="dialog"`, `aria-modal="true"`).
- **Plugin teardown while open**: if the plugin is disabled or disposed while the dialog is open, pending callers' promises are settled with `[]` (never left hanging), all shadow/overlay registrations are disposed, and `ctx.workspaces.archiveAllSessions` is restored to its original descriptor.

### Turning switches on or off in the Plugins settings card

- Open **Plugins** (`dsh-client-ui-plugin-manager`) and select this plugin's bundle (**Today workspace focus / `dsh-today-focus`**). Its own settings card renders via the official **`plugins.bundle.config`** slot (`key: 'dsh-today-focus'`, handling both `view: 'summary'` one-line status and `view: 'page'` form). On DSH `0.4.0-rc.1` it appears in the detail page's settings section; on `0.3.0-rc.4` it renders between the description and rows.
- The card has **two persistent switches** (default **on**), saved immediately to `dsh.today-focus.prefs.v1` and synced across tabs via `storage` events — there is **no checkbox inside the confirmation dialog**, so you can never accidentally turn off pin protection without a visible UI place to turn it back on:
  1. **`archiveGuard`** ("Confirm before 'Archive all sessions'"): its description explicitly warns that turning it off restores DSH native behavior (immediate batch archiving and clearing all pins). Setting it back to on immediately re-enables the dialog.
  2. **`autoPinSessions`** ("Auto-pin today's active sessions"): turning it off triggers the reconcile loop right away to **release all auto-pins owned by this plugin** (manual pins are never touched). Turning it back on resumes safe automatic pinning.

## Stored data and privacy

| Location | Key / field | What is stored |
| --- | --- | --- |
| Browser `localStorage` | `dsh.today-focus.prefs.v1` | Optional base defaults read on load: `enabled` (true), `todayOnly` (true — initial default for new page loads), `autoPinSessions` (true), `defaultCollapsed` (true), `archiveGuard` (true — confirmation dialog for `archiveAllSessions`), `maxAutoPins` (integer, default 50, clamped to 0–500). Everyday `Today`/`All` clicks do not write this key. |
| Browser `localStorage` | `dsh.today-focus.autopin.v1` | JSON `{ version: 1, autoPinned, manualUnpin }` ledger for ownership and same-day unpin suppression. |
| DSH Host workspace registry | `pinnedSessionIds` (and native pin order) | Updated only through the official `workspaces.pinSession` / `unpinSession` APIs, shared with manual pins and persisted by DSH itself. |
| Page memory (not persisted) | `manualExpansion`, `todayOnlyOverride`, `manualUnpin` cooldown timestamps, watermarks | Live view state for the current page load. Reset on reload (manual choices and Today override also reset at midnight). |

The plugin never reads conversation message bodies or session JSONL logs, never sends network requests of its own, never edits `cordis.patch.yml` or `package.json` in your profile, and never modifies archive sets. It reads only the in-memory `ctx.sessions.list` and `ctx.workspaces.list` snapshots already used by the sidebar and calls official pin/unpin/notify APIs.

## Uninstall and rollback

1. Open **Plugins** and toggle off or remove **dsh-today-focus** (`今日工作区聚焦` in the localized plugin card).
2. On live disable, the plugin unsubscribes its listeners, clears its timers and styles, restores the original `WorkspaceBrowser` component on the `sidebar.workspaces` slot entry in place, and restores the original context-menu items. Your workspace list returns to the exact native behavior immediately, without restarting DSH.
3. Any native pins already placed remain in `pinnedSessionIds` by design; unpin them from the session rows if you no longer want them. To also discard the local ledgers and defaults, run in the browser console for your DSH origin (optional):

```js
localStorage.removeItem('dsh.today-focus.prefs.v1');
localStorage.removeItem('dsh.today-focus.autopin.v1');
```

## Development and architecture

```text
dsh-today-focus/
├── package.json             # dsh.bundle.patch + dsh.client manifest, exports, metadata
├── cordis.patch.yml         # Inserts loader row id dsh-today-focus
├── index.js                 # No-op Host half (all behavior is browser-side)
├── client.js                # Prebuilt, self-contained ModuleLoader bundle (id == package name)
├── src/
│   ├── core.js              # Pure deterministic domain logic (date math, projections, order merge, pin & archive planning)
│   ├── archive-guard.js     # Archive-all confirmation modal, modal layer, guard controller, toast shadow
│   └── client-body.js       # createClientModule(React, core): HOC, toolbar, context menu, auto-pin executor
├── scripts/
│   └── build-client.mjs     # Zero-dependency bundler: inlines core + client body into ModuleLoader factory
├── test/
│   ├── core.test.mjs        # Pure logic unit tests
│   └── client.test.mjs      # Minimal hook runtime integration tests + generated bundle load check
├── locale/en.json           # Plugin Manager meta title/description (English)
├── locale/zh.json           # Plugin Manager meta title/description (Chinese)
├── icon.svg                 # Original 36x36 SVG icon (transparent background)
├── docs/preview.png         # README screenshot
├── LICENSE                  # MIT
└── CHANGELOG.md
```

Commands (zero `npm install` needed; all scripts use only Node built-ins):

```sh
npm run build   # Regenerate client.js from src/core.js and src/client-body.js
npm test        # Run the 26 node:test test cases
npm run check   # node --check syntax checks + full test run
```

`scripts/build-client.mjs` reads `src/core.js` and `src/client-body.js`, strips the leading `export` keyword from top-level function/const declarations, and wraps them inside a single `window.__ModuleLoader__.load({ id: 'dsh-today-focus', factory(require) { ... } })` closure that calls `require('react')` once. Both `src/core.js` and `src/client-body.js` remain normal ES modules in the repository so `node --test` can import and test them directly.

Design choices that keep the plugin reversible and compatible with other sidebar plugins:

- The plugin never disposes or re-registers `ui-workspace`'s `sidebar.workspaces` entry, so its child slot declarations (`session.row.leading`, `session.row.trailing`, `sidebar.workspaces.session.row.action`, etc.) and store handle stay intact. Instead, it replaces the mutable `entry.component` reference on the `StoredEntry` object in place and restores the original reference on dispose. Subscribing via `ctx.slots.subscribe('sidebar.workspaces', ...)` catches late declarations and HMR re-registrations; an empty `ctx.slots.provideRoot({})` handle swap nudges `RootEntry` consumers to re-render with the new component reference without touching slot versions.
- The HOC intercepts props passed to `WorkspaceBrowser` (`useSessions`, `useWorkspaces`, `useStore`, `actions`, `insertWorkspaceBefore`) rather than wrapping global `ctx.workspaces.list.getSnapshot` or `localStorage` view blobs. Global consumers — hero workspace pickers, `startSession`, `recentViews`, Session Manager, and other plugins — see untouched data. The `+` picker flow inside `WorkspaceBrowser` passes the identity selector `state => state`; our wrapped `useWorkspaces` detects identity selectors via a probe object and hands them the full base snapshot.

## Known tradeoffs and limitations

- The slim 28px bar sits above the workspace section in normal flow rather than being sticky, so if you expand many groups or scroll deep into `All`, you scroll back up to click it (or use the workspace context-menu items at any time).
- The status count `{n}` in `Active today · {n}` counts currently rendered top-level group headers (including an Ungrouped header when present); nested child rows under collapsed tree ancestors are not counted in `{n}`.
- Current-session workspace is kept as a **collapsed** folder header by default (so your default-collapsed rule still holds); its row is revealed when you expand it, click Expand all, or open it via search.
- `engines.dsh` is intentionally bounded to `^0.3.0-rc.4 || ^0.4.0-rc.1` (`0.3.0-rc.4`+ and `0.4.0-rc.1`+ prereleases/stables). `0.4.0-alpha.*` builds and `0.5.0` are deliberately excluded until checked against them.

## License

[MIT](LICENSE) — Copyright (c) 2026 miuzel
