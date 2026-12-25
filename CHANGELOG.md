# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
