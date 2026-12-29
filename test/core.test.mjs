import test from 'node:test';
import assert from 'node:assert/strict';
import {
  localDayKey,
  startOfLocalDay,
  nextLocalMidnight,
  isSessionActiveToday,
  currentRowSessionId,
  projectSessionsList,
  projectWorkspacesSnapshot,
  projectViewState,
  planAutoPin,
} from '../src/core.js';

const NOW = new Date(2026, 11, 25, 12, 0, 0).getTime(); // 2026-12-25 12:00 local
const TODAY_START = new Date(2026, 11, 25, 0, 0, 0).getTime();
const TODAY_KEY = '2026-12-25';
const YESTERDAY_KEY = '2026-12-24';

function s(id, overrides = {}) {
  return {
    id,
    title: id,
    running: false,
    blank: false,
    updatedAt: TODAY_START + 1000,
    retainedBy: {},
    ...overrides,
  };
}

function listOf(rows, overrides = {}) {
  const byId = {};
  for (const r of rows) byId[r.id] = r;
  return { ids: rows.map(r => r.id), byId, phase: 'ready', projectionsBySession: {}, ...overrides };
}

function wsList(items, overrides = {}) {
  return { items, archivedSessionIds: [], pinnedSessionIds: [], phase: 'ready', state: 'idle', error: null, ...overrides };
}

function ws(id, sessionIds, overrides = {}) {
  return { workspaceId: id, title: id, path: `/p/${id}`, sessionIds, createdAt: '2026-01-01T00:00:00.000Z', ...overrides };
}

test('local day boundaries use local calendar getters, not UTC ISO date', () => {
  const midnight1 = new Date(2026, 11, 25, 0, 0, 1).getTime();
  const endOfDay = new Date(2026, 11, 25, 23, 59, 59).getTime();
  assert.equal(localDayKey(midnight1), TODAY_KEY);
  assert.equal(localDayKey(endOfDay), TODAY_KEY);
  assert.equal(startOfLocalDay(endOfDay), TODAY_START);
  assert.equal(nextLocalMidnight(endOfDay), new Date(2026, 11, 26, 0, 0, 0).getTime());
  assert.equal(localDayKey(endOfDay + 2000), '2026-12-26');
});

test('isSessionActiveToday excludes blank, archived, subagent and side sessions', () => {
  const archivedSet = new Set(['arch']);
  assert.equal(isSessionActiveToday(s('ok'), { dayStart: TODAY_START, archivedSet }), true);
  assert.equal(isSessionActiveToday(s('old', { updatedAt: TODAY_START - 1 }), { dayStart: TODAY_START, archivedSet }), false);
  assert.equal(isSessionActiveToday(s('running', { updatedAt: TODAY_START - 50, running: true }), { dayStart: TODAY_START, archivedSet }), true);
  assert.equal(isSessionActiveToday(s('blank', { blank: true }), { dayStart: TODAY_START, archivedSet }), false);
  assert.equal(isSessionActiveToday(s('sub', { origin: 'subagent' }), { dayStart: TODAY_START, archivedSet }), false);
  assert.equal(isSessionActiveToday(s('side', { origin: 'side' }), { dayStart: TODAY_START, archivedSet }), false);
  assert.equal(isSessionActiveToday(s('arch'), { dayStart: TODAY_START, archivedSet }), false);
});

test('currentRowSessionId walks subagent and side lineage to nearest listed ancestor', () => {
  const list = listOf([
    s('root'),
    s('child', { origin: 'subagent', parentId: 'root' }),
    s('grand', { origin: 'subagent', parentId: 'child' }),
  ]);
  list.byId.grand.retainedBy = { mainView: 1 };
  assert.equal(currentRowSessionId(list), 'root');
});

test('projectSessionsList keeps today sessions + current old session, preserves references when inactive', () => {
  const sub = s('sub1', { origin: 'subagent', parentId: 'old-current' });
  const rawList = listOf([
    s('today-1', { updatedAt: TODAY_START + 5000 }),
    s('old-browse', { updatedAt: TODAY_START - 100000 }),
    s('old-current', { updatedAt: TODAY_START - 200000, retainedBy: { mainView: 2 } }),
    sub,
  ]);
  const projOpts = { enabled: true, todayOnly: true, searchActive: false, archivedFilter: 'default', archivedSessionIds: [], dayStart: TODAY_START };
  const projected = projectSessionsList(rawList, projOpts);
  assert.deepEqual(projected.ids, ['today-1', 'old-current']);
  assert.equal(projected.byId['old-browse'], undefined);
  assert.equal(projected.byId['sub1'], sub); // subagent metadata kept in byId for lineage/child status
  assert.equal(projected.phase, 'ready');
  assert.equal(projected.projectionsBySession, rawList.projectionsBySession);

  // Scope bypass modes return the exact same reference
  assert.equal(projectSessionsList(rawList, { ...projOpts, todayOnly: false }), rawList);
  assert.equal(projectSessionsList(rawList, { ...projOpts, searchActive: true }), rawList);
  assert.equal(projectSessionsList(rawList, { ...projOpts, archivedFilter: 'only' }), rawList);
  assert.equal(projectSessionsList(rawList, { ...projOpts, enabled: false }), rawList);
});

test('projectWorkspacesSnapshot filters non-today groups, keeps current workspace, sorts by recency without mutating raw items', () => {
  const items = [
    ws('w-quiet', ['today-1', 'old-quiet']),
    ws('w-busy', ['busy-1', 'old-in-busy']),
    ws('w-mid', ['mid-1']),
    ws('w-current-old', ['old-current']),
    ws('w-empty-old', ['old-x']),
  ];
  const rawWs = wsList(items, { archivedSessionIds: ['old-x'], pinnedSessionIds: ['busy-1'] });
  const rawList = listOf([
    s('today-1', { updatedAt: TODAY_START + 1000 }),
    s('old-quiet', { updatedAt: TODAY_START - 50000 }),
    s('busy-1', { updatedAt: TODAY_START + 9000 }),
    s('old-in-busy', { updatedAt: TODAY_START - 60000 }),
    s('mid-1', { updatedAt: TODAY_START + 4000 }),
    s('old-current', { updatedAt: TODAY_START - 90000, retainedBy: { mainView: 1 } }),
    s('old-x', { updatedAt: TODAY_START + 30000 }), // archived, despite timestamp should not count
  ]);
  const originalOrder = items.map(w => w.workspaceId);
  const out = projectWorkspacesSnapshot(rawWs, rawList, {
    enabled: true, todayOnly: true, searchActive: false, archivedFilter: 'default', dayStart: TODAY_START,
    archivedSet: new Set(rawWs.archivedSessionIds),
  });
  assert.deepEqual(out.items.map(w => w.workspaceId), ['w-busy', 'w-mid', 'w-quiet', 'w-current-old']);
  assert.equal(out.archivedSessionIds, rawWs.archivedSessionIds);
  assert.equal(out.pinnedSessionIds, rawWs.pinnedSessionIds);
  assert.deepEqual(rawWs.items.map(w => w.workspaceId), originalOrder, 'input items array order not mutated');

  // Ungrouped sessions do not force a workspace; search bypasses filtering
  assert.equal(projectWorkspacesSnapshot(rawWs, rawList, {
    enabled: true, todayOnly: true, searchActive: true, archivedFilter: 'default', dayStart: TODAY_START,
  }), rawWs);
});

test('projectViewState forces explicit false for every known key so current group never auto-expands', () => {
  const rawView = {
    groupBy: 'workspace-tree',
    orderBy: 'updated',
    archivedFilter: 'default',
    groupExpansion: { w1: true, wParent: true },
    sessionOrderByAccount: { w1: ['a'] },
  };
  const out = projectViewState(rawView, ['wParent', 'w1', 'w2', ''], {
    enabled: true, defaultCollapsed: true, manualExpansion: { w2: true },
  });
  assert.deepEqual(out.groupExpansion, { wParent: false, w1: false, w2: true, '': false });
  assert.equal(Object.hasOwn(out.groupExpansion, 'w1'), true, 'explicit key blocks current-group auto-expand');
  assert.equal(out.sessionOrderByAccount, rawView.sessionOrderByAccount);
  assert.equal(out.groupBy, 'workspace-tree');

  assert.equal(projectViewState(rawView, ['w1'], { enabled: false, defaultCollapsed: true, manualExpansion: {} }), rawView);
  assert.equal(projectViewState(rawView, ['w1'], { enabled: true, defaultCollapsed: false, manualExpansion: {} }), rawView);
});

function basePlanInput(overrides = {}) {
  return {
    enabled: true,
    autoPinSessions: true,
    maxAutoPins: 50,
    dayStart: TODAY_START,
    todayKey: TODAY_KEY,
    now: NOW,
    sessionsList: listOf([]),
    workspacesSnapshot: wsList([]),
    autoPinned: {},
    manualUnpin: {},
    pendingOps: new Set(),
    cooldownUntil: {},
    ...overrides,
  };
}

test('planAutoPin: never claims or unpins user manual pins; pins today active unarchived ordinary sessions in recency order up to budget', () => {
  const sessionsList = listOf([
    s('today-newest', { updatedAt: TODAY_START + 5000 }),
    s('manual-old', { updatedAt: TODAY_START - 900000 }), // pinned manually by user, not active today
    s('manual-today', { updatedAt: TODAY_START + 4000 }), // pinned manually by user AND active today
    s('today-mid', { updatedAt: TODAY_START + 3000 }),
    s('today-low', { updatedAt: TODAY_START + 2000 }),
    s('yesterday', { updatedAt: TODAY_START - 1000 }),
    s('blank-today', { updatedAt: TODAY_START + 6000, blank: true }),
    s('sub-today', { updatedAt: TODAY_START + 7000, origin: 'subagent' }),
    s('arch-today', { updatedAt: TODAY_START + 8000 }),
  ]);
  const wsSnap = wsList([], {
    pinnedSessionIds: ['manual-old', 'manual-today'],
    archivedSessionIds: ['arch-today'],
  });
  const plan = planAutoPin(basePlanInput({ sessionsList, workspacesSnapshot: wsSnap, maxAutoPins: 2 }));

  assert.deepEqual(plan.toPin, ['today-newest', 'today-mid'], 'manual-today already pinned so skipped; budget caps at 2 new auto pins');
  assert.deepEqual(plan.toUnpin, [], 'user manual pins never unpinned even when not active today');
  assert.deepEqual(plan.nextAuto, {}, 'existing user manual pins are never claimed into autoPinned');
});

test('planAutoPin: stale auto-pins from earlier days are unpinned only when not active today; owned pins renew when active today', () => {
  const sessionsList = listOf([
    s('still-active', { updatedAt: TODAY_START + 1000 }),
    s('stale-one', { updatedAt: TODAY_START - 10000 }),
  ]);
  const wsSnap = wsList([], { pinnedSessionIds: ['still-active', 'stale-one', 'manual-one'] });
  const plan = planAutoPin(basePlanInput({
    sessionsList,
    workspacesSnapshot: wsSnap,
    autoPinned: { 'still-active': YESTERDAY_KEY, 'stale-one': YESTERDAY_KEY, 'gone-already': YESTERDAY_KEY },
    manualUnpin: { 'old-block': YESTERDAY_KEY },
  }));
  assert.deepEqual(plan.toUnpin, ['stale-one']);
  assert.equal(plan.nextAuto['still-active'], TODAY_KEY);
  assert.equal(plan.nextAuto['stale-one'], YESTERDAY_KEY, 'stays in bookkeeping until unpin RPC succeeds');
  assert.equal(plan.nextManual['gone-already'], TODAY_KEY, 'owned pin missing from Host pin set treated as unpinned and not re-pinned today');
  assert.equal(plan.nextManual['old-block'], undefined, 'yesterday manualUnpin expires');
});

test('planAutoPin: user manual unpin of an auto-pinned session blocks re-pin for rest of today; manual re-pin transfers ownership to user', () => {
  const sessionsList = listOf([s('s1', { updatedAt: TODAY_START + 1000 })]);
  // s1 was auto-pinned earlier today, but user unpinned it -> pinnedSessionIds no longer contains it.
  const pass1 = planAutoPin(basePlanInput({
    sessionsList,
    workspacesSnapshot: wsList([], { pinnedSessionIds: [] }),
    autoPinned: { s1: TODAY_KEY },
    manualUnpin: {},
  }));
  assert.deepEqual(pass1.toPin, []);
  assert.deepEqual(pass1.nextAuto, {});
  assert.deepEqual(pass1.nextManual, { s1: TODAY_KEY });

  // Later pass: stays unpinned
  const pass2 = planAutoPin(basePlanInput({
    sessionsList,
    workspacesSnapshot: wsList([], { pinnedSessionIds: [] }),
    autoPinned: pass1.nextAuto,
    manualUnpin: pass1.nextManual,
  }));
  assert.deepEqual(pass2.toPin, []);

  // User manually pins s1 back -> block cleared, ownership moves to user (not in nextAuto, never auto-unpinned)
  const pass3 = planAutoPin(basePlanInput({
    sessionsList,
    workspacesSnapshot: wsList([], { pinnedSessionIds: ['s1'] }),
    autoPinned: pass2.nextAuto,
    manualUnpin: pass2.nextManual,
  }));
  assert.deepEqual(pass3.nextManual, {});
  assert.deepEqual(pass3.nextAuto, {});

  // Tomorrow s1 still pinned and NOT active today -> because user owns it now, not auto-unpinned
  const tomorrowStart = TODAY_START + 86400000;
  const passTomorrow = planAutoPin(basePlanInput({
    dayStart: tomorrowStart,
    todayKey: '2026-12-26',
    sessionsList,
    workspacesSnapshot: wsList([], { pinnedSessionIds: ['s1'] }),
    autoPinned: pass3.nextAuto,
    manualUnpin: pass3.nextManual,
  }));
  assert.deepEqual(passTomorrow.toUnpin, []);
});

test('planAutoPin: pendingOps in-flight sessions are never double-scheduled or misread as manual unpin', () => {
  const sessionsList = listOf([s('s1'), s('s2')]);
  const plan = planAutoPin(basePlanInput({
    sessionsList,
    workspacesSnapshot: wsList([], { pinnedSessionIds: [] }),
    autoPinned: { s1: TODAY_KEY },
    pendingOps: new Set(['s1', 's2']),
  }));
  assert.deepEqual(plan.toPin, []);
  assert.deepEqual(plan.toUnpin, []);
  assert.deepEqual(plan.nextAuto, { s1: TODAY_KEY }, 'in-flight entry untouched until RPC completion');
  assert.deepEqual(plan.nextManual, {}, 'in-flight entry not treated as manual unpin');
});

test('planAutoPin: disabling auto-pin or master switch releases only owned auto pins; cooldown suppresses retries', () => {
  const sessionsList = listOf([s('s1'), s('s2')]);
  const wsSnap = wsList([], { pinnedSessionIds: ['s1', 'manual1'] });
  const off = planAutoPin(basePlanInput({
    enabled: false,
    sessionsList,
    workspacesSnapshot: wsSnap,
    autoPinned: { s1: TODAY_KEY },
    manualUnpin: { s2: TODAY_KEY },
  }));
  assert.deepEqual(off.toUnpin, ['s1']);
  assert.deepEqual(off.nextAuto, {});
  assert.deepEqual(off.nextManual, {});

  const cooldown = planAutoPin(basePlanInput({
    sessionsList,
    workspacesSnapshot: wsList([], { pinnedSessionIds: ['s2'] }),
    autoPinned: { s2: YESTERDAY_KEY },
    cooldownUntil: { s2: NOW + 5000, s1: NOW + 5000 },
  }));
  assert.deepEqual(cooldown.toPin, []);
  assert.deepEqual(cooldown.toUnpin, []);
});

import {
  isTodayScopeActive,
  computeRenderedGroupKeys,
  computeRootRenderedGroupKeys,
  computeFullAccountOrders,
  mergeVisibleOrderIntoFull,
  FLAT_SESSION_ORDER_KEY,
} from '../src/core.js';

test('archive filters show/only make Today scope yield completely (no silent archiving strip)', () => {
  const base = { enabled: true, todayOnly: true, searchActive: false };
  assert.equal(isTodayScopeActive({ ...base, archivedFilter: 'default' }), true);
  assert.equal(isTodayScopeActive({ ...base }), true);
  assert.equal(isTodayScopeActive({ ...base, archivedFilter: 'show' }), false);
  assert.equal(isTodayScopeActive({ ...base, archivedFilter: 'only' }), false);

  const arch = s('archived-today');
  const rawList = listOf([s('today-live'), arch], { archivedSessionIds: ['archived-today'] });
  const projOpts = { enabled: true, todayOnly: true, searchActive: false, archivedFilter: 'show', archivedSessionIds: ['archived-today'], dayStart: TODAY_START };
  assert.equal(projectSessionsList(rawList, projOpts), rawList, "in 'show' mode archived sessions are not stripped from list");
});

test('computeRenderedGroupKeys matches host groupByWorkspace membership rules (ungrouped only when stray > 0, only drops empty groups)', () => {
  const list = listOf([
    s('s-a'),
    s('s-b'),
    s('s-arch', { archived: true }),
    s('stray-today'),
  ]);
  const archivedIds = ['s-arch'];
  const items = [
    { workspaceId: 'w1', sessionIds: ['s-a', 's-arch'] },
    { workspaceId: 'w2', sessionIds: ['s-b'] },
    { workspaceId: 'w-arch-only', sessionIds: ['s-arch'] },
    { workspaceId: 'w-missing', sessionIds: ['not-in-list'] },
  ];

  // default filter: w-arch-only has 0 visible members but STILL rendered (host keeps empty groups except in 'only');
  // Ungrouped rendered because stray-today is unaccounted.
  const keysDefault = computeRenderedGroupKeys(list, items, archivedIds, 'default');
  assert.deepEqual(keysDefault, ['w1', 'w2', 'w-arch-only', 'w-missing', ''], 'default renders all groups + Ungrouped when stray exists');

  // Without stray sessions in list.ids, Ungrouped must NOT be included
  const listNoStray = listOf([s('s-a'), s('s-b')]);
  const keysNoStray = computeRenderedGroupKeys(listNoStray, items, archivedIds, 'default');
  assert.deepEqual(keysNoStray, ['w1', 'w2', 'w-arch-only', 'w-missing']);
  assert.ok(!keysNoStray.includes(''), 'no stray -> no UNGROUPED key');

  // 'only' filter: drops w2 & w-missing (no archived), keeps w1? w1 has s-arch archived -> count 1, w-arch-only count 1 -> keep
  const keysOnly = computeRenderedGroupKeys(list, items, archivedIds, 'only');
  assert.deepEqual(keysOnly, ['w1', 'w-arch-only'], "only keeps groups with archived members; stray-today not archived so no Ungrouped");
});

test('computeRootRenderedGroupKeys in tree mode lists only top-level roots (promotes child if ancestor not rendered)', () => {
  const items = [
    { workspaceId: 'p', path: '/a' },
    { workspaceId: 'c', path: '/a/c' },
    { workspaceId: 'q', path: '/b' },
  ];
  assert.deepEqual(computeRootRenderedGroupKeys(['p', 'c', 'q', ''], items, 'workspace', {}), ['p', 'c', 'q', '']);
  assert.deepEqual(computeRootRenderedGroupKeys(['p', 'c', 'q'], items, 'workspace-tree', { p: false }), ['p', 'q']);
  assert.deepEqual(computeRootRenderedGroupKeys(['c', 'q'], items, 'workspace-tree', {}), ['c', 'q'], 'unrendered ancestor promotes child');
});

test('computeFullAccountOrders includes hidden accounts & members; mergeVisibleOrderIntoFull preserves hidden slots', () => {
  const now = TODAY_START + 10000;
  const rawList = listOf([
    s('A', { updatedAt: TODAY_START + 9000 }),
    s('H1', { updatedAt: TODAY_START - 100000 }), // hidden non-today member
    s('B', { updatedAt: TODAY_START + 8000 }),
    s('H2', { updatedAt: TODAY_START - 200000 }), // hidden non-today member
    s('C', { updatedAt: TODAY_START + 7000 }),
  ]);
  const rawWs = { items: [
    { workspaceId: 'w-visible', sessionIds: ['A', 'H1', 'B', 'H2', 'C'] },
    { workspaceId: 'w-hidden', sessionIds: [] },
  ] };
  const fullUpdated = computeFullAccountOrders({ rawWs, rawList, orderBy: 'updated', sessionOrderByAccount: {} });
  assert.ok(Object.hasOwn(fullUpdated, 'w-hidden'), 'hidden account present in full orders');
  assert.deepEqual(fullUpdated['w-visible'], ['A', 'B', 'C', 'H1', 'H2'], 'recency order over all members including non-today');
  assert.deepEqual(fullUpdated['w-hidden'], []);

  // Slot merge: full order with hidden H1, H2 interleaved
  const fullSeq = ['A', 'H1', 'B', 'H2', 'C'];
  const partialAfterDrag = ['C', 'A', 'B'];
  const merged = mergeVisibleOrderIntoFull(fullSeq, partialAfterDrag);
  assert.equal(merged.length, 5);
  assert.deepEqual(merged.filter(id => new Set(partialAfterDrag).has(id)), ['C', 'A', 'B'], 'filtering merged by visible set yields exact drag result');
  assert.equal(merged[1], 'H1', 'hidden H1 keeps its exact slot index 1');
  assert.equal(merged[3], 'H2', 'hidden H2 keeps its exact slot index 3');

  // Manual orderBy computes reconcile over all members with full savedOrder
  const fullManual = computeFullAccountOrders({
    rawWs, rawList, orderBy: 'manual',
    sessionOrderByAccount: { 'w-visible': ['H2', 'A', 'H1'] },
  });
  assert.ok(fullManual['w-visible'].includes('H2') && fullManual['w-visible'].includes('H1') && fullManual['w-visible'].includes('C'));
  assert.ok(Object.hasOwn(fullManual, FLAT_SESSION_ORDER_KEY) && Object.hasOwn(fullManual, ''));
});

import { partitionArchiveCandidates, runNonPinnedArchive } from "../src/core.js";

test("partitionArchiveCandidates excludes archived, dedupes, and splits pinned vs non-pinned", () => {
  const wsItem = { workspaceId: "w", sessionIds: ["a", "b", "a", "c", "d", "arch"] };
  const out = partitionArchiveCandidates(wsItem, ["arch"], ["b", "d", "arch"]);
  assert.deepEqual(out.unarchivedIds, ["a", "b", "c", "d"]);
  assert.deepEqual(out.nonPinnedIds, ["a", "c"]);
  assert.deepEqual(out.pinnedIds, ["b", "d"]);
  assert.equal(out.totalCount, 4);
  assert.equal(out.nonPinnedCount, 2);
  assert.equal(out.pinnedCount, 2);
  assert.deepEqual(partitionArchiveCandidates(null, [], []).totalCount, 0);
});

test("runNonPinnedArchive runs sequentially, separates active refusals from other failures, reports progress and never touches input", async () => {
  const input = ["ok1", "active", "fail", "ok2"];
  const copy = [...input];
  const seenOrder = [];
  let concurrent = 0;
  const result = await runNonPinnedArchive(input, async (id) => {
    concurrent += 1;
    assert.equal(concurrent, 1, "must be strictly sequential");
    seenOrder.push(id);
    await new Promise(r => setTimeout(r, 5));
    concurrent -= 1;
    if (id === "active") throw Object.assign(new Error("busy"), { rpcError: { code: "workspace/session-active" } });
    if (id === "fail") throw new Error("network");
    return "ok";
  });
  assert.deepEqual(seenOrder, input);
  assert.deepEqual(input, copy, "input not mutated");
  assert.deepEqual(result, {
    archivedIds: ["ok1", "ok2"],
    skippedActiveIds: ["active"],
    failedIds: ["fail"],
  });
  const progress = [];
  await runNonPinnedArchive(["x", "y"], async () => {}, (d, t) => progress.push([d, t]));
  assert.deepEqual(progress, [[1, 2], [2, 2]]);
});
