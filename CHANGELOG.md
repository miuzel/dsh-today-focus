# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.3] - 2026-12-28

### Compatibility

- Widened `engines.dsh` from `^0.3.0-rc.4` to `^0.3.0-rc.4 || ^0.4.0-rc.1` so one package supports both DSH `0.3.x` (≥ `0.3.0-rc.4`) and `0.4.x` (≥ `0.4.0-rc.1`) without version exemptions. `0.4.0-alpha.*` and future `0.5.0` remain intentionally out of range until verified.
- Audited all plugin surfaces against DSH `0.4.0-rc.1` upgrade guides (`v0.3.0-rc.4` through `v0.4.0-alpha.3`) and packaged `app.asar` sources: wire `WorkspaceView.path` kept (default environment main directory), `workspace/follow` / `IWorkspaces` environment additions are non-breaking for our selectors, `WorkspaceSnapshot` shape unchanged, `stores.ts` (`dsh.workspace.view.v5`) unchanged, `WorkspaceBrowser` hook selectors and props unchanged (`WorkspacePickFlow` still uses identity selector `state => state`), `SessionSummary` `updatedAt` / `running` / `retainedBy` unchanged, `ctx.workspaces.archiveAllSessions` and `archiveSession` signatures unchanged (`uiWorkspace.archiveAllSessions` still calls `this.workspaces.archiveAllSessions`), `workspace/session-stop` change is internal to Host listeners (not used by this plugin), `SlotCore` `priority` shadowing and `provideRoot` unchanged, `contextMenus` API unchanged, and `react` / `react-dom` baseline module ids unchanged. Verified `engines.dsh` through `dsh-app-boot`'s exact `evaluatePluginCompatibility` function from `0.4.0-rc.1`.

### Added

- **Confirmation guard for native "Archive all sessions"**: wraps the shared `ctx.workspaces.archiveAllSessions` funnel (also reached by `uiWorkspace.archiveAllSessions`) so the built-in right-click menu action no longer executes immediately without confirmation.
- **Keep-pins branch**: the confirmation dialog shows the exact workspace title, unarchived session count, and pinned count, and offers **Archive non-pinned sessions only (recommended)** (soft blue accent card; initial keyboard focus lands on **Cancel** and bare `Enter` on the dialog container is ignored so an accidental double-Enter never triggers archiving) — archives non-pinned sessions individually with progress feedback, skips sessions that have active work (`workspace/session-active`) without aborting the rest, and never touches pinned rows or their pins.
- **Native all branch**: **Archive all (clears all pins)** calls the original native `archiveAllSessions` to preserve Host's atomic refusal semantics (rejects the whole batch if any candidate session has active work). Failures are shown inline inside the dialog (`role="alert"`) with retry or cancel available.
- **Clear summary toast and safe cancel**: handled runs render one summary toast through DSH's native `workspace.toast.content` factory with a **Show archived** action, suppressing the duplicate native count-only toast via a transparent `priority: -10` `workspace.toast` shadow (non-handled toasts delegate unchanged to the original component). Cancel, Escape, mask click, or plugin disposal settle pending callers with `[]` and run zero operations; no "archived 0 sessions" toast appears.
- **Persistent settings card in the Plugins page**: registers `SettingsCard` into the official `plugins.bundle.config` slot (`key: 'dsh-today-focus'`, supporting both `view: 'summary'` and `view: 'page'`) on the plugin's own detail page — deliberately NOT a checkbox inside the confirmation dialog, so a user cannot accidentally disable pin protection without a discoverable place to turn it back on. The card carries two persistent switches synced across tabs via `storage` events:
  - `archiveGuard` (default `true`): toggles the `archiveAllSessions` confirmation dialog; its description explicitly warns that turning it off restores DSH native immediate archiving with pin clearing.
  - `autoPinSessions` (default `true`): toggles auto-pinning today's active sessions; turning it off immediately releases auto-pins owned by the plugin via the reconcile loop.
  - Disabling the plugin restores the original `archiveAllSessions` method reference on `ctx.workspaces` and disposes all slot registrations and `localStorage` listeners.

### Fixed

- **Sidebar search input swallowing keystrokes**: a capture-phase `document` `input` listener queued a microtask that toggled `searchActive` and synchronously re-rendered the HOC at the post-listener microtask checkpoint — before React's delegated root `onChange` executed. React's controlled-input commit then overwrote the input's DOM value back to its still-empty `props.value`, so `onChange` read `''` and every typed character (and IME commit) disappeared. Search-active detection now runs on a coalesced `setTimeout(..., 0)` macrotask after `onChange` has committed `query` (once `searchActive` is `true`, subsequent keystrokes cause no extra re-render; clearing the query restores Today filtering after `onChange` completes). Pending timers are cleared on plugin disposal.

### Tests

- 26 `node:test` cases (added pure candidate partitioning, sequential non-pinned archive error classification, and full modal lifecycle tests including native refusal, preference persistence, and priority-shadowed toast behavior). Includes a path-keyed mini React hook reconciler for deterministic nested-component lifecycle tests without DOM mocks.

## [0.1.2] - 2026-12-25

Initial public release, verified on DeepSeek Harness `0.3.0-rc.4`.

### Added

- **Collapsed-by-default workspace groups**: every page load and midnight rollover starts with all workspace groups (including Ungrouped and the current session's group) collapsed. Per-group expand/collapse choices live only in page memory.
- **Dynamic Expand all / Collapse all control**: the toolbar icon button and the workspace context-menu item switch to **Expand all** when every visible top-level group is collapsed and to **Collapse all** when any visible group is expanded. Computed from the exact rendered group keys (no stale `Ungrouped` key trap), hidden only in flat-list mode where no workspace menu exists.
- **Today-only workspace scope with one-click Today / All switch**: shows workspaces with activity today (latest message/prompt at or after local midnight, or currently running) plus the current session's workspace, sorted by latest activity. Both groups reset to Today on reload and at midnight; the choice is never persisted to `localStorage`.
- **Session-local manual order safety**: `setOrderBy` and `setSessionOrder` wrappers build complete unfiltered account orders and merge dragged visible subsequences by slot so hidden sessions and hidden workspaces never lose their saved manual positions.
- **Workspace drag guard in Today view**: dragging workspaces in activity-sorted Today view does not write Host global order; a native notice directs users to All view for reordering.
- **Native archive filter precedence**: `show` and `only` archive filters bypass Today filtering cleanly and display an "Archive filter on" status without spoofing segment button states. Clicking Today or All resets archive filter to default for immediate feedback.
- **Full-index sidebar search**: non-empty search input automatically switches to full session and workspace index with a clear status label; opening an older result expands its group and reveals its row.
- **Native auto-pin for today's active sessions**: pins via `ctx.workspaces.pinSession` (idempotent, Host-durable). Ownership ledger tracks only pins created by the plugin; manual pins are never claimed or removed, manual unpins block re-pinning for the rest of the day, manual re-pins transfer ownership to the user, and stale auto-pins from earlier days are released unless active today. Bounded by a 50-pin budget per day and serialized across tabs via Web Locks.
- **Zero-dependency prebuilt bundle**: self-contained `client.js` generated from audited source files (`src/core.js` + `src/client-body.js`), plus 19 `node:test` test cases covering pure logic and plugin lifecycle/edge cases.
- MIT license, English and Chinese READMEs, and plugin metadata (`locale/en.json`, `locale/zh.json`, `icon.svg`).
