import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createClientModule } from '../src/client-body.js';
import * as core from '../src/core.js';

/**
 * Minimal deterministic hook runtime sufficient to exercise our HOC and TodayBar
 * components (useSyncExternalStore, useEffect, useMemo, useCallback, createElement).
 */
function createMiniReact() {
  let hooks = [];
  let index = 0;
  let pendingEffects = [];
  let dirty = false;

  function depsChanged(prev, next) {
    if (!prev || !next) return true;
    if (prev.length !== next.length) throw new Error('hook deps length changed');
    return next.some((v, i) => !Object.is(v, prev[i]));
  }

  const React = {
    createElement(type, props, ...children) {
      const clean = { ...(props || {}) };
      if (children.length === 1) clean.children = children[0];
      else if (children.length > 1) clean.children = children;
      return { type, props: clean };
    },
    Fragment: Symbol('Fragment'),
    useMemo(factory, deps) {
      const i = index++;
      if (!hooks[i] || depsChanged(hooks[i].deps, deps)) {
        hooks[i] = { deps, value: factory() };
      }
      return hooks[i].value;
    },
    useCallback(fn, deps) {
      return React.useMemo(() => fn, deps);
    },
    useRef(initial) {
      const i = index++;
      if (!hooks[i]) hooks[i] = { current: initial };
      return hooks[i];
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      const i = index++;
      const snap = getSnapshot();
      if (!hooks[i]) hooks[i] = { value: snap, sub: null, cleanup: null, subscribe: null };
      const slot = hooks[i];
      if (slot.subscribe !== subscribe) {
        if (slot.cleanup) slot.cleanup();
        slot.cleanup = subscribe(() => { dirty = true; });
        slot.subscribe = subscribe;
      }
      slot.value = snap;
      return snap;
    },
    useEffect(fn, deps) {
      const i = index++;
      const prev = hooks[i];
      if (!prev || deps === undefined || depsChanged(prev.deps, deps)) {
        hooks[i] = { deps, cleanup: prev?.cleanup || null };
        pendingEffects.push({ i, fn });
      }
    },
  };

  return {
    React,
    mount(Component, props) {
      let currentProps = props;
      function renderPass() {
      index = 0;
      dirty = false;
      pendingEffects = [];
      const out = Component(currentProps);
      for (const { i, fn } of pendingEffects) {
        if (hooks[i].cleanup) hooks[i].cleanup();
        hooks[i].cleanup = fn() || null;
      }
      return out;
    }
      function flushUntilStable(initialProps) {
        currentProps = initialProps;
        let passes = 0;
        let tree;
        do {
          dirty = false;
          tree = renderPass();
          passes += 1;
          if (passes > 25) throw new Error('Infinite render loop detected in hook runtime');
        } while (dirty);
        return tree;
      }
      return {
        render(nextProps = currentProps) { return flushUntilStable(nextProps); },
        unmount() {
          for (const h of hooks) if (h && h.cleanup) { try { h.cleanup(); } catch {} }
          hooks = [];
        },
      };
    },
  };
}

function makeObservable(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    set(next) { value = next; for (const fn of [...listeners]) fn(); },
  };
}

function makeEnv() {
  const store = new Map();
  const storageListeners = new Set();
  const localStorageMock = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      const old = store.has(k) ? store.get(k) : null;
      store.set(k, String(v));
      for (const fn of [...storageListeners]) fn({ key: k, oldValue: old, newValue: String(v) });
    },
    removeItem: (k) => { store.delete(k); },
  };

  const docListeners = {};
  const headChildren = [];
  const documentMock = {
    visibilityState: 'visible',
    head: { appendChild: (el) => { headChildren.push(el); } },
    createElement: (tag) => ({ tagName: tag.toUpperCase(), attrs: {}, textContent: '', setAttribute(k, v) { this.attrs[k] = v; }, remove() { const idx = headChildren.indexOf(this); if (idx >= 0) headChildren.splice(idx, 1); } }),
    querySelector: () => null,
    addEventListener: (type, fn) => { (docListeners[type] ||= new Set()).add(fn); },
    removeEventListener: (type, fn) => { docListeners[type]?.delete(fn); },
  };
  const windowListeners = {};
  const windowMock = {
    addEventListener: (type, fn) => { (windowListeners[type] ||= new Set()).add(fn); },
    removeEventListener: (type, fn) => { windowListeners[type]?.delete(fn); },
  };

  const origLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const origDocument = globalThis.document;
  const origWindow = globalThis.window;
  globalThis.localStorage = localStorageMock;
  globalThis.document = documentMock;
  globalThis.window = windowMock;

  const NOW = new Date(2026, 11, 25, 14, 0, 0).getTime();
  const TODAY_START = new Date(2026, 11, 25, 0, 0, 0).getTime();
  const mkSession = (id, extra = {}) => ({ id, title: id, running: false, blank: false, updatedAt: TODAY_START + 3600_000, retainedBy: {}, ...extra });

  let sessionsState = {
    ids: ['s-today-1', 's-today-2', 's-old', 's-current-old'],
    byId: {
      's-today-1': mkSession('s-today-1', { updatedAt: TODAY_START + 7200_000 }),
      's-today-2': mkSession('s-today-2', { updatedAt: TODAY_START + 5400_000 }),
      's-old': mkSession('s-old', { updatedAt: TODAY_START - 86400_000 }),
      's-current-old': mkSession('s-current-old', { updatedAt: TODAY_START - 50_000_000 }),
    },
    phase: 'ready',
    projectionsBySession: {},
  };
  let wsState = {
    items: [
      { workspaceId: 'w-old', title: 'old', path: '/p/old', sessionIds: ['s-old'], createdAt: '2026-01-01' },
      { workspaceId: 'w-busy', title: 'busy', path: '/p/busy', sessionIds: ['s-today-1', 's-today-2'], createdAt: '2026-01-01' },
      { workspaceId: 'w-current', title: 'cur', path: '/p/cur', sessionIds: ['s-current-old'], createdAt: '2026-01-01' },
    ],
    archivedSessionIds: [],
    pinnedSessionIds: ['user-manual-pin'],
    phase: 'ready',
    state: 'idle',
    error: null,
  };

  const sessionsList = makeObservable(sessionsState);
  const workspacesList = makeObservable(wsState);
  const pinCalls = [];
  const unpinCalls = [];

  const slotListeners = new Set();
  const rawBrowser = function RawBrowser() { return null; };
  rawBrowser.displayName = 'WorkspaceBrowser';
  const slotEntries = [{ module: '@deepseek-ai/dsh-client-ui-workspace', component: rawBrowser, options: {} }];
  let rootProvideCount = 0;
  const registeredSlots = [];

  const effectCleanups = [];
  const ctx = {
    locale: {
      register: () => () => {},
      bind: () => (key, params) => core && key.includes('Summary') ? (key.includes('today') ? `今日活跃 · ${params?.n}` : '全部工作区') : key,
      subscribe: () => () => {},
    },
    slots: {
      entries: (key) => (key === 'sidebar.workspaces' ? slotEntries : []),
      subscribe: (key, fn) => { slotListeners.add(fn); return () => slotListeners.delete(fn); },
      provideRoot: () => { rootProvideCount += 1; return () => {}; },
      inject: (key, cb) => { const off = cb(); return off || (() => {}); },
      register: (opts, comp) => { registeredSlots.push({ opts, comp }); return () => {}; },
    },
    workspaces: {
      list: workspacesList,
      pinSession: async (id) => {
        pinCalls.push(id);
        if (!wsState.pinnedSessionIds.includes(id)) {
          wsState = { ...wsState, pinnedSessionIds: [id, ...wsState.pinnedSessionIds] };
          workspacesList.set(wsState);
        }
      },
      unpinSession: async (id) => {
        unpinCalls.push(id);
        if (wsState.pinnedSessionIds.includes(id)) {
          wsState = { ...wsState, pinnedSessionIds: wsState.pinnedSessionIds.filter(x => x !== id) };
          workspacesList.set(wsState);
        }
      },
    },
    sessions: { list: sessionsList },
    uiWorkspace: {},
    get: () => undefined,
    effect: (fn) => {
      const cleanup = fn();
      if (typeof cleanup === 'function') effectCleanups.push(cleanup);
      return cleanup || (() => {});
    },
  };

  return {
    ctx,
    TODAY_START,
    mkSession,
    slotEntries,
    rawBrowser,
    pinCalls,
    unpinCalls,
    registeredSlots,
    getRootProvideCount: () => rootProvideCount,
    getViewPrefs: () => JSON.parse(store.get('dsh.today-focus.prefs.v1') || 'null'),
    getPinBookkeeping: () => JSON.parse(store.get('dsh.today-focus.autopin.v1') || 'null'),
    setWsState(next) { wsState = next; workspacesList.set(next); },
    setSessions(next) { sessionsState = next; sessionsList.set(next); },
    getWsState: () => wsState,
    disposeEffects() { for (let i = effectCleanups.length - 1; i >= 0; i -= 1) effectCleanups[i](); },
    restoreGlobals() {
      if (origLocalStorageDesc) Object.defineProperty(globalThis, "localStorage", origLocalStorageDesc); else delete globalThis.localStorage;
      globalThis.document = origDocument;
      globalThis.window = origWindow;
    },
  };
}

function findElements(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, pred, out);
    return out;
  }
  if (pred(node)) out.push(node);
  if (node.props?.children !== undefined) findElements(node.props.children, pred, out);
  return out;
}

test("client module: injects required services, wraps sidebar entry in place, projects HOC props, and restores on dispose", () => {
  const env = makeEnv();
  let mounted = null;
  try {
    const mini = createMiniReact();
    const api = createClientModule(mini.React, core);
    assert.ok(Array.isArray(api.inject) && api.inject.includes("slots") && api.inject.includes("uiWorkspace"));
    api.apply(env.ctx);

    assert.notEqual(env.slotEntries[0].component, env.rawBrowser);
    assert.equal(env.slotEntries.length, 1);
    assert.ok(env.getRootProvideCount() >= 1);

    const Boundary = env.slotEntries[0].component;
    const probeProps = makeBrowserProps(env);
    const boundaryEl = Boundary(probeProps); // Boundary itself is hook-free
    const HOC = boundaryEl.type;
    const initialProps = boundaryEl.props;

    let retainedArgs = null;
    const mkProps = (overrides = {}) => {
      const base = makeBrowserProps(env);
      return {
        ...initialProps,
        ...base,
        ...overrides,
        actions: {
          ...base.actions,
          retainAccountKeys: (keys) => { retainedArgs = keys; },
          ...(overrides.actions || {}),
        },
      };
    };

    let props = mkProps({
      actions: {
        setGroupExpanded: () => { throw new Error("raw setGroupExpanded must not be called in defaultCollapsed mode"); },
        retainAccountKeys: (keys) => { retainedArgs = keys; },
      },
    });
    mounted = mini.mount(HOC, props);
    const tree = mounted.render();

    const origNodes = findElements(tree, n => n.type === env.rawBrowser);
    assert.equal(origNodes.length, 1);
    const inner = origNodes[0].props;

    assert.deepEqual(inner.useStore(s => s.groupExpansion), {
      "w-old": false, "w-busy": false, "w-current": false, "": false,
    });

    const projectedIds = inner.useSessions(s => s.ids);
    assert.ok(projectedIds.includes("s-today-1") && projectedIds.includes("s-today-2") && projectedIds.includes("s-current-old"));
    assert.ok(!projectedIds.includes("s-old"));

    const projectedWsItems = inner.useWorkspaces(s => s.items);
    assert.deepEqual(projectedWsItems.map(w => w.workspaceId), ["w-busy", "w-current"]);

    const fullSnapshotForPicker = inner.useWorkspaces(state => state);
    assert.equal(fullSnapshotForPicker.items.length, 3, "picker identity selector sees all 3 workspaces");
    assert.ok(fullSnapshotForPicker.items.some(w => w.workspaceId === "w-old"));

    inner.actions.setGroupExpanded("w-busy", true);
    const tree2 = mounted.render(props);
    const inner2 = findElements(tree2, n => n.type === env.rawBrowser)[0].props;
    assert.equal(inner2.useStore(s => s.groupExpansion)["w-busy"], true);
    assert.equal(inner2.useStore(s => s.groupExpansion)["w-old"], false);

    const renderTodayBar = (treeNode) => {
      const barEl = findElements(treeNode, n => typeof n.type === "function" && n.type.name === "TodayBar")[0];
      assert.ok(barEl, "TodayBar element rendered when wide");
      return { barProps: barEl.props, barTree: barEl.type(barEl.props) };
    };
    const bar1 = renderTodayBar(tree2);
    assert.equal(bar1.barProps.count, 2);
    assert.equal(bar1.barProps.todayOnly, true);
    assert.equal(bar1.barProps.allCollapsed, false, "one expanded group -> allCollapsed false");

    // Switch to "All" via TodayBar segment button -> full unfiltered list returns
    const allBtn = findElements(bar1.barTree, n => n.type === "button" && n.props["aria-pressed"] === false)[0];
    allBtn.props.onClick();
    const treeAll = mounted.render();
    const innerAll = findElements(treeAll, n => n.type === env.rawBrowser)[0].props;
    assert.ok(innerAll.useSessions(s => s.ids).includes("s-old"), "All mode restores non-today sessions");
    assert.equal(innerAll.useWorkspaces(s => s.items).length, 3, "All mode restores all workspaces");

    // Switch back to Today
    const bar2 = renderTodayBar(treeAll);
    const todayBtn = findElements(bar2.barTree, n => n.type === "button" && n.props["aria-label"] === "bar.todayAria")[0];
    todayBtn.props.onClick();
    mounted.render();

    const rawExpandCalls = [];
    const tree3 = mounted.render(mkProps({
      actions: {
        setGroupExpanded: (k, v) => rawExpandCalls.push([k, v]),
        retainAccountKeys: (keys) => { retainedArgs = keys; },
      },
    }));
    const bar3 = renderTodayBar(tree3);
    const foldBtn3 = findElements(bar3.barTree, n => n.type === "button" && n.props["aria-label"] === "bar.collapseAll")[0];
    assert.equal(foldBtn3.props["data-mode"], "collapse-all");
    foldBtn3.props.onClick();
    const tree4 = mounted.render();
    assert.equal(rawExpandCalls.length, 0, "collapse-all never writes persisted raw groupExpansion in defaultCollapsed mode");
    const inner4 = findElements(tree4, n => n.type === env.rawBrowser)[0].props;
    assert.equal(inner4.useStore(s => s.groupExpansion)["w-busy"], false, "manual expansion cleared after collapse-all");
    const bar4 = renderTodayBar(tree4);
    assert.equal(bar4.barProps.allCollapsed, true);
    const expandBtn = findElements(bar4.barTree, n => n.type === "button" && n.props["aria-label"] === "bar.expandAll")[0];
    assert.ok(expandBtn, "all collapsed -> button switches to 全部展开");
    assert.equal(expandBtn.props["data-mode"], "expand-all");

    expandBtn.props.onClick();
    const tree5 = mounted.render();
    const inner5 = findElements(tree5, n => n.type === env.rawBrowser)[0].props;
    const ge5 = inner5.useStore(s => s.groupExpansion);
    assert.deepEqual([ge5["w-busy"], ge5["w-current"]], [true, true], "expand-all expands rendered groups in memory");
    assert.equal(ge5[""], false, "expand-all does NOT mark non-rendered UNGROUPED key true");
    assert.equal(rawExpandCalls.length, 0, "expand-all never writes persisted raw groupExpansion");
    const bar5 = renderTodayBar(tree5);
    assert.equal(bar5.barProps.allCollapsed, false, "after expand-all button flips back to 全部折叠");
    assert.equal(findElements(bar5.barTree, n => n.type === "button" && n.props["aria-label"] === "bar.collapseAll").length, 1);

    // Flat mode hides the group fold/expand button entirely
    const treeFlat = mounted.render(mkProps({
      useStore: (sel) => sel({ groupBy: "flat", orderBy: "updated", archivedFilter: "default", groupExpansion: {}, sessionOrderByAccount: {} }),
    }));
    const barFlat = renderTodayBar(treeFlat);
    assert.equal(barFlat.barProps.showFold, false);
    assert.equal(findElements(barFlat.barTree, n => n.type === "button" && n.props["data-mode"]).length, 0);
    mounted.render(props);

    inner4.actions.retainAccountKeys(["w-busy"]);
    assert.ok(retainedArgs.includes("w-old") && retainedArgs.includes("w-busy") && retainedArgs.includes("w-current") && retainedArgs.includes("__flat_session_order__"));

    mounted.unmount();
    mounted = null;
    env.disposeEffects();
    assert.equal(env.slotEntries[0].component, env.rawBrowser, "dispose restores original WorkspaceBrowser component");
  } finally {
    try { mounted?.unmount(); } catch {}
    env.disposeEffects();
    env.restoreGlobals();
  }
});

function makeBrowserProps(env) {
  const realDayStartForTest = core.startOfLocalDay(Date.now());
  const mkList = () => ({
    ids: ["s-today-1", "s-today-2", "s-old", "s-current-old"],
    byId: {
      "s-today-1": env.mkSession("s-today-1", { updatedAt: realDayStartForTest + 7200_000 }),
      "s-today-2": env.mkSession("s-today-2", { updatedAt: realDayStartForTest + 5400_000 }),
      "s-old": env.mkSession("s-old", { updatedAt: realDayStartForTest - 86400_000 }),
      "s-current-old": env.mkSession("s-current-old", { updatedAt: realDayStartForTest - 50_000_000, retainedBy: { mainView: 1 } }),
    },
    phase: "ready", projectionsBySession: {},
  });
  const listObj = mkList();
  const rawView = {
    groupBy: "workspace-tree", orderBy: "updated", archivedFilter: "default",
    groupExpansion: { "w-busy": true, "w-old": true, "": true },
    sessionOrderByAccount: { "w-old": ["s-old"] },
  };
  return {
    wide: true,
    useSessions: (sel) => sel(listObj),
    useWorkspaces: (sel) => sel(env.ctx.workspaces.list.getSnapshot()),
    useStore: (sel) => sel(rawView),
    actions: {
      setGroupExpanded: () => {},
      retainAccountKeys: () => {},
      setGroupBy: () => {},
    },
  };
}

test("client module: auto-pin executor pins today sessions, never touches manual pins, respects manual unpin, and releases stale auto pins", async () => {
  const env = makeEnv();
  try {
    const realDayStart = core.startOfLocalDay(Date.now());
    const realNow = Date.now();
    const pinStateKey = "dsh.today-focus.autopin.v1";

    // Seed storage BEFORE apply so initial load sees existing ownership bookkeeping
    globalThis.localStorage.setItem(pinStateKey, JSON.stringify({
      version: 1,
      autoPinned: { "stale-auto": core.localDayKey(realDayStart - 86400_000) },
      manualUnpin: {},
    }));

    env.setSessions({
      ids: ["today-a", "today-b", "stale-auto", "manual-pin"],
      byId: {
        "today-a": { id: "today-a", running: false, blank: false, updatedAt: realNow - 1000, retainedBy: {} },
        "today-b": { id: "today-b", running: false, blank: false, updatedAt: realNow - 2000, retainedBy: {} },
        "stale-auto": { id: "stale-auto", running: false, blank: false, updatedAt: realDayStart - 50000, retainedBy: {} },
        "manual-pin": { id: "manual-pin", running: false, blank: false, updatedAt: realDayStart - 90000, retainedBy: {} },
      },
      phase: "ready",
      projectionsBySession: {},
    });
    env.setWsState({
      ...env.getWsState(),
      pinnedSessionIds: ["stale-auto", "manual-pin"],
    });

    const mini = createMiniReact();
    const api = createClientModule(mini.React, core);
    api.apply(env.ctx);

    await new Promise(r => setTimeout(r, 800));

    const pinnedNow = env.getWsState().pinnedSessionIds;
    assert.ok(pinnedNow.includes("today-a") && pinnedNow.includes("today-b"), "today active sessions auto-pinned");
    assert.ok(pinnedNow.includes("manual-pin"), "user manual pin untouched");
    assert.ok(!pinnedNow.includes("stale-auto"), "stale auto-pin from yesterday auto-unpinned");

    const book = env.getPinBookkeeping();
    assert.equal(book.autoPinned["today-a"], core.localDayKey(realNow));
    assert.equal(book.autoPinned["stale-auto"], undefined);
    assert.equal(book.autoPinned["manual-pin"], undefined, "manual pin not claimed in autoPinned");

    // User manually unpins today-a
    env.setWsState({
      ...env.getWsState(),
      pinnedSessionIds: env.getWsState().pinnedSessionIds.filter(x => x !== "today-a"),
    });
    await new Promise(r => setTimeout(r, 800));
    assert.ok(!env.getWsState().pinnedSessionIds.includes("today-a"), "manual unpin of auto-pinned session is NOT re-pinned same day");
    const book2 = env.getPinBookkeeping();
    assert.equal(book2.manualUnpin["today-a"], core.localDayKey(realNow));
  } finally {
    env.disposeEffects();
    env.restoreGlobals();
  }
});

test('built client.js registers ModuleLoader factory with package id and exposes inject/apply', () => {
  const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const calls = [];
  const fakeWindow = {
    __ModuleLoader__: {
      load(def) {
        calls.push(def);
        const mod = def.factory((id) => {
          assert.equal(id, 'react');
          return { createElement: () => null };
        });
        assert.deepEqual(mod.inject, ['slots', 'workspaces', 'sessions', 'locale', 'uiWorkspace']);
        assert.equal(typeof mod.apply, 'function');
      },
    },
  };
  const fn = new Function('window', code);
  fn(fakeWindow);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, 'dsh-today-focus');
});

test('client regressions: collapse toggle never sticks on hidden UNGROUPED, archive filters consistent, full order merge, workspace drag guard', async () => {
  const env = makeEnv();
  let mounted = null;
  try {
    const mini = createMiniReact();
    const api = createClientModule(mini.React, core);
    api.apply(env.ctx);
    const Boundary = env.slotEntries[0].component;
    const base = makeBrowserProps(env);
    const HOC = Boundary(base).type;
    const initialProps = Boundary(base).props;

    const calls = { rawGroupExpand: [], setArchivedFilter: [], setOrderBy: [], setSessionOrder: [], insertWs: [] };
    const mkProps = (overrides = {}) => ({
      ...initialProps,
      ...base,
      ...overrides,
      insertWorkspaceBefore: async (w, b) => { calls.insertWs.push([w, b]); },
      actions: {
        ...base.actions,
        setGroupExpanded: (k, v) => calls.rawGroupExpand.push([k, v]),
        setArchivedFilter: (f) => calls.setArchivedFilter.push(f),
        setOrderBy: (m, init) => calls.setOrderBy.push([m, init]),
        setSessionOrder: (k, o, init) => calls.setSessionOrder.push([k, o, init]),
      },
    });

    let props = mkProps();
    mounted = mini.mount(HOC, props);
    const renderInner = () => {
      const tree = mounted.render(props);
      const inner = findElements(tree, n => n.type === env.rawBrowser)[0].props;
      const barEl = findElements(tree, n => typeof n.type === "function" && n.type.name === "TodayBar")[0];
      return { tree, inner, barProps: barEl.props, barTree: barEl.type(barEl.props) };
    };

    // 1. Expand-all then manually collapse all visible groups -> button MUST return to expand-all
    let r = renderInner();
    assert.equal(r.barProps.allCollapsed, true);
    const foldBtn = () => findElements(r.barTree, n => n.type === "button" && n.props["data-mode"])[0];
    foldBtn().props.onClick(); // expand all
    r = renderInner();
    assert.equal(r.barProps.allCollapsed, false);
    assert.equal(r.inner.useStore(s => s.groupExpansion)[''], false, "non-rendered UNGROUPED never marked expanded");
    const rNow = r;
    rNow.inner.actions.setGroupExpanded('w-busy', false);
    rNow.inner.actions.setGroupExpanded('w-current', false);
    r = renderInner();
    assert.equal(r.barProps.allCollapsed, true, "after manually collapsing all visible groups allCollapsed is true");
    assert.ok(findElements(r.barTree, n => n.type === "button" && n.props["aria-label"] === "bar.expandAll").length === 1, "button label back to 全部展开");
    assert.equal(calls.rawGroupExpand.length, 0, "no raw persisted groupExpansion writes");

    // 2. Session order writes pass FULL account map & merged order
    props = mkProps();
    r.inner.actions.setSessionOrder('__flat_session_order__', ['s-today-2', 's-today-1']);
    assert.equal(calls.setSessionOrder.length, 1);
    const [, ordArg, initArg] = calls.setSessionOrder[0];
    for (const k of ['w-old', 'w-busy', 'w-current', '', '__flat_session_order__']) assert.ok(Object.hasOwn(initArg, k), `initial orders keeps ${k}`);
    assert.ok(initArg['w-old'].includes('s-old'), 'hidden workspace account order retains its session');
    assert.ok(ordArg.includes('s-today-1') && ordArg.includes('s-today-2'));

    r.inner.actions.setOrderBy('manual', { 'w-busy': [] });
    assert.equal(calls.setOrderBy.length, 1);
    assert.ok(Object.hasOwn(calls.setOrderBy[0][1], 'w-old'), 'setOrderBy initialOrders includes hidden accounts');

    // 3. Workspace drag blocked in Today mode (returns Promise, no raw call); allowed in All mode
    const pBlocked = r.inner.insertWorkspaceBefore('w-busy', 'w-current');
    assert.equal(typeof pBlocked?.then, 'function', 'insertWorkspaceBefore always returns a Promise');
    await pBlocked;
    assert.equal(calls.insertWs.length, 0, 'Today view blocks workspace drag from mutating Host order');

    const allBtn = findElements(r.barTree, n => n.type === "button" && n.props["aria-label"] === "bar.allAria")[0];
    allBtn.props.onClick();
    props = mkProps();
    r = renderInner();
    await r.inner.insertWorkspaceBefore('w-busy', 'w-current');
    assert.equal(calls.insertWs.length, 1, 'All view allows workspace drag');
    assert.equal(r.barProps.todayOnly, false);
    assert.equal(r.barProps.allCollapsed, true);

    // Switch session mode back to Today before archive-filter checks
    findElements(r.barTree, n => n.type === "button" && n.props["aria-label"] === "bar.todayAria")[0].props.onClick();
    props = mkProps();
    r = renderInner();

    // 4. Archive filter 'only' and 'show' yield Today scope, keep preference state, reset filter on segment click
    const rawView = { groupBy: 'workspace', orderBy: 'updated', archivedFilter: 'only', groupExpansion: {}, sessionOrderByAccount: {} };
    props = mkProps({ useStore: (sel) => sel(rawView) });
    r = renderInner();
    assert.ok(r.inner.useSessions(s => s.ids).includes('s-old'), "in 'only' archive filter full list ids pass through (not Today-filtered)");
    assert.equal(r.barProps.todayOnly, true, "segment preference remains Today (not fake All highlighted)");
    assert.equal(r.barProps.archiveFilterMode, true);
    assert.ok(findElements(r.barTree, n => n.type === 'button' && n.props['aria-label'] === 'bar.todayAria' && n.props['aria-pressed'] === true).length === 1);

    const todayBtn = findElements(r.barTree, n => n.type === 'button' && n.props['aria-label'] === 'bar.todayAria')[0];
    todayBtn.props.onClick();
    assert.deepEqual(calls.setArchivedFilter, ['default'], 'clicking Today exits archive filter override for immediate visible feedback');

    rawView.archivedFilter = 'show';
    props = mkProps({ useStore: (sel) => sel(rawView) });
    r = renderInner();
    assert.ok(r.inner.useSessions(s => s.ids).includes('s-old'), "in 'show' archive filter list passes through unfiltered");
    assert.equal(r.barProps.archiveFilterMode, true);
  } finally {
    try { mounted?.unmount(); } catch {}
    env.disposeEffects();
    env.restoreGlobals();
  }
});
