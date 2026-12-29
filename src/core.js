/**
 * Pure domain logic for dsh-today-focus.
 * No DOM, storage, Cordis, or React access here: every function is deterministic
 * and directly unit-testable with node:test. Bundled verbatim into client.js.
 */

export const UNGROUPED_KEY = '';
export const FLAT_SESSION_ORDER_KEY = '__flat_session_order__';
export const DEFAULT_MAX_AUTO_PINS = 50;

/** Local calendar day key (YYYY-MM-DD), never UTC-shifted. */
export function localDayKey(now = Date.now()) {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Epoch ms of local midnight for the calendar day containing `now`. */
export function startOfLocalDay(now = Date.now()) {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Next local midnight epoch ms strictly after `now` (DST-safe via Date constructor). */
export function nextLocalMidnight(now = Date.now()) {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
}

export function isOrdinarySession(s) {
  return Boolean(s) && s.origin !== 'subagent' && s.origin !== 'side';
}

/**
 * "Active today" means a non-blank, unarchived ordinary session that is either
 * currently running or had durable activity (prompt / message activity timestamp)
 * at or after local midnight. Subagent and side conversations never drive rows here.
 */
export function isSessionActiveToday(s, { dayStart, archivedSet }) {
  if (!isOrdinarySession(s) || s.blank === true) return false;
  if (archivedSet && archivedSet.has(s.id)) return false;
  if (s.running === true) return true;
  return typeof s.updatedAt === 'number' && Number.isFinite(s.updatedAt) && s.updatedAt >= dayStart;
}

/**
 * Top-level sidebar row representing the main-view session (mirrors ui-workspace's
 * currentRowSessionId: retainedBy.mainView plus parent walk across subagent/side origins).
 */
export function currentRowSessionId(list) {
  if (!list || !list.byId) return undefined;
  const byId = list.byId;
  let session;
  const order = Array.isArray(list.ids) ? list.ids : Object.keys(byId);
  for (const id of order) {
    const row = byId[id];
    if (row && (row.retainedBy?.mainView ?? 0) > 0) {
      session = row;
      break;
    }
  }
  if (session === undefined) {
    for (const row of Object.values(byId)) {
      if (row && (row.retainedBy?.mainView ?? 0) > 0) {
        session = row;
        break;
      }
    }
  }
  const seen = new Set();
  while (
    session !== undefined
    && (session.origin === 'subagent' || session.origin === 'side')
    && session.parentId !== undefined
    && !seen.has(session.id)
  ) {
    seen.add(session.id);
    const parent = byId[session.parentId];
    if (parent === undefined) break;
    session = parent;
  }
  return session?.id;
}

/** True when the sidebar browsing view should apply today's workspace/session scope. */
export function isTodayScopeActive(opts) {
  return Boolean(
    opts
    && opts.enabled
    && opts.todayOnly
    && !opts.searchActive
    && (opts.archivedFilter ?? 'default') === 'default',
  );
}

/** Per-workspace latest activity among active-today member sessions. */
export function computeWorkspaceActivity(items, list, archivedSet, dayStart) {
  const map = new Map();
  const byId = list?.byId || {};
  for (const w of items || []) {
    let lastActivity = 0;
    let activeCount = 0;
    for (const sid of w.sessionIds || []) {
      const s = byId[sid];
      if (s !== undefined && isSessionActiveToday(s, { dayStart, archivedSet })) {
        activeCount += 1;
        const ts = typeof s.updatedAt === 'number' ? s.updatedAt : 0;
        if (ts > lastActivity) lastActivity = ts;
      }
    }
    map.set(w.workspaceId, { lastActivity, activeCount, activeToday: activeCount > 0 });
  }
  return map;
}

/** Find the workspaceId whose sessionIds include sessionId (first match wins), or undefined. */
export function owningWorkspaceId(items, sessionId) {
  if (sessionId === undefined) return undefined;
  for (const w of items || []) {
    if (Array.isArray(w.sessionIds) && w.sessionIds.includes(sessionId)) return w.workspaceId;
  }
  return undefined;
}

/**
 * Project SessionListState for browsing.
 * When today scope is inactive, returns `rawList` by reference unchanged.
 * When active, keeps today's active ordinary sessions plus the current main-view row
 * (so opening an older session via search or shortcut keeps its row visible).
 * Subagent/side summaries stay in `byId` (outside `ids`) for child-activity lookups.
 */
export function projectSessionsList(rawList, opts) {
  if (!rawList || !isTodayScopeActive(opts)) return rawList;
  const archivedSet = opts.archivedSet instanceof Set
    ? opts.archivedSet
    : new Set(opts.archivedSessionIds || []);
  const currentId = currentRowSessionId(rawList);
  const keep = new Set();
  const ids = [];
  for (const id of rawList.ids || []) {
    const s = rawList.byId?.[id];
    if (s === undefined) continue;
    if (id === currentId || isSessionActiveToday(s, { dayStart: opts.dayStart, archivedSet })) {
      keep.add(id);
      ids.push(id);
    }
  }
  const byId = {};
  let byIdUnchanged = true;
  for (const [id, s] of Object.entries(rawList.byId || {})) {
    if (keep.has(id) || !isOrdinarySession(s)) {
      byId[id] = s;
    } else {
      byIdUnchanged = false;
    }
  }
  if (ids.length === (rawList.ids || []).length && byIdUnchanged) return rawList;
  return { ...rawList, ids, byId };
}

/**
 * Project WorkspaceSnapshot for browsing: show only workspaces with today-active
 * member sessions (plus the current session's workspace), ordered by latest activity
 * descending. Never mutates items or archived/pinned sets; returns `rawWs` by
 * reference whenever filtering is off or nothing changes.
 */
export function projectWorkspacesSnapshot(rawWs, rawList, opts) {
  if (!rawWs || !isTodayScopeActive(opts)) return rawWs;
  const items = Array.isArray(rawWs.items) ? rawWs.items : [];
  const archivedSet = opts.archivedSet instanceof Set
    ? opts.archivedSet
    : new Set(opts.archivedSessionIds || []);
  const activity = computeWorkspaceActivity(items, rawList, archivedSet, opts.dayStart);
  const currentId = currentRowSessionId(rawList);
  const currentWsId = owningWorkspaceId(items, currentId);

  const decorated = items.map((w, index) => {
    const a = activity.get(w.workspaceId);
    const keep = Boolean(a?.activeToday) || w.workspaceId === currentWsId;
    return { w, index, keep, lastActivity: a?.lastActivity ?? 0 };
  }).filter(row => row.keep);

  decorated.sort((a, b) => (b.lastActivity - a.lastActivity) || (a.index - b.index));
  const nextItems = decorated.map(row => row.w);
  const unchanged = nextItems.length === items.length
    && nextItems.every((item, i) => item === items[i]);
  if (unchanged) return rawWs;
  return { ...rawWs, items: nextItems };
}

/**
 * Project the workspace view store state so every known group defaults to collapsed
 * (explicit `false` defeats both current-group auto-expand and tree-ancestor default
 * expansion in ui-workspace), while per-page manual expand/collapse choices win.
 */
export function projectViewState(rawView, allGroupKeys, opts) {
  if (!rawView || !opts?.enabled || !opts?.defaultCollapsed) return rawView;
  const manual = opts.manualExpansion || {};
  const ge = {};
  for (const key of allGroupKeys || []) {
    ge[key] = manual[key] ?? false;
  }
  for (const [key, val] of Object.entries(manual)) {
    if (!Object.hasOwn(ge, key)) ge[key] = val;
  }
  return { ...rawView, groupExpansion: ge };
}

/**
 * Keys of groups `groupByWorkspace` in ui-workspace actually creates from the
 * exact `(list, items, archivedSessionIds, archivedFilter)` props it receives:
 * - Real workspaces without visible members are dropped only in `'only'` filter.
 * - Ungrouped (`''`) is emitted iff `stray.length > 0`.
 */
export function computeRenderedGroupKeys(list, items, archivedSessionIds, archivedFilter = 'default') {
  const archived = new Set(archivedSessionIds || []);
  const current = currentRowSessionId(list);
  const byId = list?.byId || {};
  const filter = archivedFilter || 'default';
  const visible = (s) => {
    if (s === undefined || s === null) return false;
    if (s.origin === 'subagent' || s.origin === 'side') return false;
    if (s.blank && s.id !== current) return false;
    if (filter === 'only') return archived.has(s.id);
    if (filter === 'show') return true;
    return !archived.has(s.id);
  };

  const keys = [];
  const accounted = new Set();
  for (const w of items || []) {
    let count = 0;
    for (const sid of w.sessionIds || []) {
      const s = byId[sid];
      if (s === undefined) continue;
      accounted.add(sid);
      if (visible(s)) count += 1;
    }
    if (filter === 'only' && count === 0) continue;
    keys.push(w.workspaceId);
  }
  let strayCount = 0;
  for (const sid of list?.ids || []) {
    if (accounted.has(sid)) continue;
    if (visible(byId[sid])) strayCount += 1;
  }
  if (strayCount > 0) keys.push(UNGROUPED_KEY);
  return keys;
}

/**
 * Top-level group header keys actually rendered in the DOM tree for the active
 * grouping mode (in tree mode, descendants of collapsed ancestors are not rendered).
 */
export function computeRootRenderedGroupKeys(renderedKeys, items, groupBy, groupExpansion) {
  if (groupBy !== 'workspace-tree') return [...(renderedKeys || [])];
  const renderedSet = new Set(renderedKeys || []);
  const parentPathByKey = new Map();
  const pathToKey = new Map();
  for (const w of items || []) {
    if (w.path) pathToKey.set(w.path.replace(/\/+$/, ''), w.workspaceId);
  }
  const ownParent = (path) => {
    if (typeof path !== 'string' || path === '') return undefined;
    const child = path.replace(/\/+$/, '');
    let best;
    let bestLen = -1;
    for (const [root, id] of pathToKey.entries()) {
      if (root.length > bestLen && child !== root && child.startsWith(`${root}/`)) {
        best = id;
        bestLen = root.length;
      }
    }
    return best;
  };
  for (const w of items || []) {
    parentPathByKey.set(w.workspaceId, ownParent(w.path));
  }
  const roots = [];
  for (const key of renderedKeys || []) {
    if (key === UNGROUPED_KEY) {
      roots.push(key);
      continue;
    }
    let owner = parentPathByKey.get(key);
    while (owner !== undefined && !renderedSet.has(owner)) owner = parentPathByKey.get(owner);
    if (owner === undefined) roots.push(key);
  }
  return roots;
}

/** Host-equivalent recency order over known summaries. */
export function orderByRecency(sessionIds, byId) {
  const summaries = byId || {};
  return sessionIds.flatMap((id) => {
    const summary = summaries[id];
    if (summary === undefined) return [];
    return [{ id, rank: summary.updatedAt }];
  })
    .sort((a, b) => {
      if (a.rank !== b.rank) return b.rank - a.rank;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .map(member => member.id);
}

/** Host-equivalent manual order reconciliation (`reconcileManualOrder` in ui-workspace). */
export function reconcileManualOrder(memberIds, savedOrder, byId, pinnedSessionIds = [], archivedSessionIds = []) {
  const summaries = byId || {};
  const members = new Map(memberIds.map(id => [id, id]));
  const included = new Set();
  const ordered = [];
  for (const key of savedOrder || []) {
    const id = members.get(key);
    if (id === undefined || included.has(key)) continue;
    ordered.push(id);
    included.add(key);
  }
  const archived = new Set(archivedSessionIds || []);
  const pins = [];
  for (const sessionId of pinnedSessionIds || []) {
    const id = members.get(sessionId);
    if (id === undefined || included.has(id) || archived.has(id) || summaries[id] === undefined) continue;
    pins.push(id);
    included.add(id);
  }
  const ordinary = [];
  const archives = [];
  for (const id of orderByRecency([...members.values()].filter(id => !included.has(id)), summaries)) {
    if (archived.has(id)) archives.push(id);
    else ordinary.push(id);
  }
  return [...pins, ...ordered, ...ordinary, ...archives];
}

/**
 * Full unfiltered account orders matching ui-workspace's `activeSessionOrders`
 * (`orderedWorkspaces`, `orderedUngroupedSessionIds`, `orderedFlatSessionIds`) when
 * computed WITHOUT our today filter. Safe to pass to `setOrderBy` / `setSessionOrder`
 * so partial browsing never truncates persisted `sessionOrderByAccount`.
 */
export function computeFullAccountOrders(input) {
  const {
    rawWs, rawList, orderBy = 'updated', sessionOrderByAccount = {},
    pinnedSessionIds = [], archivedSessionIds = [],
  } = input;
  const items = rawWs?.items || [];
  const byId = rawList?.byId || {};
  const currentId = currentRowSessionId(rawList);
  const currentBlank = currentId !== undefined && byId[currentId]?.blank === true ? currentId : undefined;
  const pinBlank = (order, memberSet) => (
    currentBlank !== undefined && memberSet.has(currentBlank)
      ? [currentBlank, ...order.filter(id => id !== currentBlank)]
      : [...order]
  );
  const orderState = { pinnedSessionIds, archivedSessionIds };
  const base = (memberIds, accountKey) => orderBy === 'updated'
    ? orderByRecency(memberIds, byId)
    : reconcileManualOrder(memberIds, sessionOrderByAccount[accountKey], byId, pinnedSessionIds, archivedSessionIds);

  const orders = {};
  const accounted = new Set();
  for (const w of items) {
    const memberIds = w.sessionIds || [];
    for (const id of memberIds) accounted.add(id);
    orders[w.workspaceId] = pinBlank(base(memberIds, w.workspaceId), new Set(memberIds));
  }
  const ungroupedMemberIds = (rawList?.ids || []).filter(id => byId[id] !== undefined && !accounted.has(id));
  orders[UNGROUPED_KEY] = pinBlank(base(ungroupedMemberIds, UNGROUPED_KEY), new Set(ungroupedMemberIds));

  const flatMemberIds = (rawList?.ids || []).filter((id) => {
    const s = byId[id];
    return s !== undefined && isOrdinarySession(s) && (!s.blank || id === currentId);
  });
  orders[FLAT_SESSION_ORDER_KEY] = pinBlank(base(flatMemberIds, FLAT_SESSION_ORDER_KEY), new Set(flatMemberIds));
  return orders;
}

/**
 * Merge a dragged visible subsequence into a complete account sequence: replace
 * slots occupied by dragged-set members with the dragged order and leave every
 * hidden member at its existing slot (filtering result by partialSet == partialOrder).
 */
export function mergeVisibleOrderIntoFull(fullOrder, partialOrder) {
  const full = [...(fullOrder || [])];
  const fullSet = new Set(full);
  const seenPartial = new Set();
  const orderedPart = [];
  for (const id of partialOrder || []) {
    if (!fullSet.has(id) || seenPartial.has(id)) continue;
    seenPartial.add(id);
    orderedPart.push(id);
  }
  const cursor = { i: 0 };
  const result = full.map(id => (seenPartial.has(id) ? orderedPart[cursor.i++] : id));
  // Any partial ids that were members but absent from fullOrder (shouldn't happen) appended safely.
  for (; cursor.i < orderedPart.length; cursor.i += 1) result.push(orderedPart[cursor.i]);
  return result;
}

/**
 * Partition a workspace's members for the archive guard dialog.
 * Mirrors Host `archiveAllSessions` candidate selection (`!archivedSet.has(id)`),
 * deduplicated while preserving member order, then split by native pin membership.
 */
export function partitionArchiveCandidates(workspaceItem, archivedSessionIds, pinnedSessionIds) {
  const archived = new Set(archivedSessionIds || []);
  const pinned = new Set(pinnedSessionIds || []);
  const seen = new Set();
  const unarchivedIds = [];
  for (const id of workspaceItem?.sessionIds || []) {
    if (seen.has(id) || archived.has(id)) continue;
    seen.add(id);
    unarchivedIds.push(id);
  }
  const nonPinnedIds = unarchivedIds.filter(id => !pinned.has(id));
  const pinnedIds = unarchivedIds.filter(id => pinned.has(id));
  return {
    unarchivedIds,
    nonPinnedIds,
    pinnedIds,
    totalCount: unarchivedIds.length,
    nonPinnedCount: nonPinnedIds.length,
    pinnedCount: pinnedIds.length,
  };
}

/**
 * Sequentially archive non-pinned sessions via an injected `archiveSessionFn(id)`.
 * Sessions refused for running activity (`workspace/session-active` or
 * `workspace/sessions-active`) land in `skippedActiveIds`; other errors in `failedIds`.
 * Input array is never mutated; `onProgress(done, total)` fires after each item settles.
 */
export async function runNonPinnedArchive(nonPinnedIds, archiveSessionFn, onProgress) {
  const archivedIds = [];
  const skippedActiveIds = [];
  const failedIds = [];
  const total = nonPinnedIds.length;
  for (let i = 0; i < total; i += 1) {
    const id = nonPinnedIds[i];
    try {
      await archiveSessionFn(id);
      archivedIds.push(id);
    } catch (error) {
      const code = error?.rpcError?.code ?? error?.code;
      if (code === 'workspace/session-active' || code === 'workspace/sessions-active') {
        skippedActiveIds.push(id);
      } else {
        failedIds.push(id);
      }
    }
    if (typeof onProgress === 'function') onProgress(i + 1, total);
  }
  return { archivedIds, skippedActiveIds, failedIds };
}

/**
 * Pure auto-pin planner. Ownership is explicit:
 * - Only ids WE pin (and record in `autoPinned`) are ever candidates for our unpin.
 * - Ids already pinned by the user are never claimed into `autoPinned`.
 * - External/manual unpins of our auto-pins block re-pinning for the rest of today.
 * - Manual re-pins clear that block and transfer ownership to the user (not in nextAuto).
 * - Stale auto-pins from earlier days are unpinned unless active today again.
 *
 * Executor applies `nextAuto`/`nextManual` immediately, and after each successful
 * RPC records `autoPinned[id] = todayKey` for `toPin` ids and deletes `autoPinned[id]`
 * for `toUnpin` ids. `pendingOps` holds in-flight RPC ids (including `internalUnpins`).
 */
export function planAutoPin(input) {
  const {
    enabled = true,
    autoPinSessions = true,
    maxAutoPins = DEFAULT_MAX_AUTO_PINS,
    dayStart,
    todayKey,
    now = Date.now(),
    sessionsList,
    workspacesSnapshot,
    autoPinned = {},
    manualUnpin = {},
    pendingOps = new Set(),
    cooldownUntil = {},
  } = input;

  const pinnedList = Array.isArray(workspacesSnapshot?.pinnedSessionIds)
    ? workspacesSnapshot.pinnedSessionIds
    : [];
  const pinnedSet = new Set(pinnedList);
  const archivedSet = new Set(workspacesSnapshot?.archivedSessionIds || []);

  // Master switch / auto-pin switch OFF: release every pin we own, keep user pins.
  if (!enabled || !autoPinSessions) {
    const toUnpin = [];
    const nextAuto = {};
    for (const [id] of Object.entries(autoPinned)) {
      if (pinnedSet.has(id)) {
        if (!pendingOps.has(id) && (cooldownUntil[id] ?? 0) <= now) toUnpin.push(id);
      }
      // Entries not on Host pin set anymore are pruned from bookkeeping without manualUnpin.
    }
    return { toPin: [], toUnpin, nextAuto, nextManual: {} };
  }

  const nextAuto = { ...autoPinned };
  const nextManual = {};
  for (const [id, day] of Object.entries(manualUnpin)) {
    if (day === todayKey) nextManual[id] = day;
  }

  // 1. Observe external unpins of our auto-pins (or unpins that happened while page was closed).
  for (const id of Object.keys(nextAuto)) {
    if (pendingOps.has(id)) continue;
    if (!pinnedSet.has(id)) {
      delete nextAuto[id];
      nextManual[id] = todayKey;
    }
  }

  // 2. User manually re-pinned a blocked session: clear today's block, leave ownership to user.
  for (const id of Object.keys(nextManual)) {
    if (!pendingOps.has(id) && pinnedSet.has(id)) {
      delete nextManual[id];
    }
  }

  // 3. Compute active-today candidates (uncapped set for renewal, sorted & capped list for new pins).
  const candidates = [];
  const activeTodayIds = new Set();
  const byId = sessionsList?.byId || {};
  const ids = Array.isArray(sessionsList?.ids) ? sessionsList.ids : Object.keys(byId);
  for (const id of ids) {
    const s = byId[id];
    if (s !== undefined && isSessionActiveToday(s, { dayStart, archivedSet })) {
      activeTodayIds.add(id);
      candidates.push({ id, rank: typeof s.updatedAt === 'number' ? s.updatedAt : 0 });
    }
  }
  candidates.sort((a, b) => (b.rank - a.rank) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // 4. Renew or schedule unpin for existing auto-pins.
  const toUnpin = [];
  for (const [id, pinDay] of Object.entries(nextAuto)) {
    if (pinDay === todayKey) continue;
    if (activeTodayIds.has(id)) {
      nextAuto[id] = todayKey;
    } else if (pinnedSet.has(id) && !pendingOps.has(id) && (cooldownUntil[id] ?? 0) <= now) {
      toUnpin.push(id);
    }
  }
  // Bound one pass's unpin batch as well; remaining stale pins settle on the next pass.
  const cappedUnpin = toUnpin.slice(0, Math.max(maxAutoPins, 1));

  // 5. Schedule pins for today's active sessions not already pinned and not blocked today.
  const toPin = [];
  let plannedAutoCount = 0;
  for (const id of Object.keys(nextAuto)) {
    if (nextAuto[id] === todayKey && pinnedSet.has(id)) plannedAutoCount += 1;
  }
  const budget = Number.isFinite(maxAutoPins) ? Math.max(0, maxAutoPins) : DEFAULT_MAX_AUTO_PINS;
  for (const { id } of candidates) {
    if (plannedAutoCount >= budget) break;
    if (pinnedSet.has(id)) continue; // manual pin or already owned; never claim non-auto pins
    if (nextManual[id] === todayKey) continue; // user unpinned manually today
    if (pendingOps.has(id) || (cooldownUntil[id] ?? 0) > now) continue;
    toPin.push(id);
    plannedAutoCount += 1;
  }

  return { toPin, toUnpin: cappedUnpin, nextAuto, nextManual };
}
