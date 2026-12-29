import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createClientModule } from '../src/client-body.js';
import * as core from '../src/core.js';
import { createArchiveGuard } from '../src/archive-guard.js';

/**
 * Minimal deterministic hook runtime sufficient to exercise our HOC and TodayBar
 * components (useSyncExternalStore, useEffect, useMemo, useCallback, createElement).
 */
function createMiniReact() {
  const componentIds = new WeakMap();
  let nextCompId = 1;
  let hookStores = new Map(); // path -> hooks[]
  const frameStack = []; // { path, hooks, index, effects }
  let dirty = false;

  function depsChanged(prev, next) {
    if (!prev || !next) return true;
    if (prev.length !== next.length) throw new Error('hook deps length changed');
    return next.some((v, i) => !Object.is(v, prev[i]));
  }

  function currentFrame() {
    if (frameStack.length === 0) throw new Error('React hook called outside mini component render');
    return frameStack[frameStack.length - 1];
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
      const frame = currentFrame();
      const i = frame.index++;
      const hooks = frame.hooks;
      if (!hooks[i] || depsChanged(hooks[i].deps, deps)) {
        hooks[i] = { deps, value: factory() };
      }
      return hooks[i].value;
    },
    useCallback(fn, deps) {
      return React.useMemo(() => fn, deps);
    },
    useRef(initial) {
      const frame = currentFrame();
      const i = frame.index++;
      if (!frame.hooks[i]) frame.hooks[i] = { current: initial };
      return frame.hooks[i];
    },
    useState(initial) {
      const frame = currentFrame();
      const i = frame.index++;
      const hooks = frame.hooks;
      if (!hooks[i]) hooks[i] = { value: typeof initial === 'function' ? initial() : initial };
      const slot = hooks[i];
      const setState = (v) => {
        const next = typeof v === 'function' ? v(slot.value) : v;
        if (!Object.is(next, slot.value)) { slot.value = next; dirty = true; }
      };
      return [slot.value, setState];
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      const frame = currentFrame();
      const i = frame.index++;
      const hooks = frame.hooks;
      const snap = getSnapshot();
      if (!hooks[i]) hooks[i] = { value: snap, cleanup: null, subscribe: null };
      const slot = hooks[i];
      if (slot.subscribe !== subscribe) {
        if (slot.cleanup) slot.cleanup();
        slot.cleanup = subscribe(() => { dirty = true; });
        slot.subscribe = subscribe;
      }
      slot.value = snap;
      return snap;
    },
    useLayoutEffect(fn, deps) {
      return React.useEffect(fn, deps);
    },
    useEffect(fn, deps) {
      const frame = currentFrame();
      const i = frame.index++;
      const hooks = frame.hooks;
      const prev = hooks[i];
      if (!prev || deps === undefined || depsChanged(prev.deps, deps)) {
        hooks[i] = { deps, cleanup: prev?.cleanup || null };
        frame.effects.push({ slot: hooks[i], fn });
      }
    },
  };

  function compIdOf(type) {
    if (!componentIds.has(type)) componentIds.set(type, nextCompId++);
    return componentIds.get(type);
  }

  function pathForChild(parentPath, node, index) {
    const k = node?.props?.key !== undefined ? String(node.props.key) : 'i' + index;
    return parentPath + '/' + k + '@' + (typeof node?.type === 'function' ? compIdOf(node.type) : 'el');
  }

  function invokeComponent(type, props, path) {
    let hooks = hookStores.get(path);
    if (!hooks) { hooks = []; hookStores.set(path, hooks); }
    const frame = { path, hooks, index: 0, effects: [] };
    frameStack.push(frame);
    let out;
    try {
      out = type(props);
    } finally {
      frameStack.pop();
    }
    frame.effectsAll = frame.effects;
    pendingTreeEffects.push(...frame.effects);
    return out;
  }

  let pendingTreeEffects = [];
  let expandComponents = false;

  function evalTree(node, path = 'root') {
    if (node === null || node === undefined || typeof node === 'boolean' || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((c, i) => evalTree(c, pathForChild(path, c, i)));
    const type = node.type;
    if (type === React.Fragment) {
      return { type, props: { ...node.props, children: evalTree(node.props.children, path + '/frag') } };
    }
    if (expandComponents && typeof type === 'function') {
      const childPath = pathForChild(path, node, 0);
      const rendered = invokeComponent(type, node.props, childPath);
      return evalTree(rendered, childPath + '/out');
    }
    return { type, props: { ...node.props, children: node.props?.children !== undefined ? evalTree(node.props.children, path + '/c') : node.props?.children } };
  }

  function flushEffects() {
    const list = pendingTreeEffects;
    pendingTreeEffects = [];
    for (const item of list) {
      const slot = item.slot;
      if (slot.cleanup) slot.cleanup();
      slot.cleanup = item.fn() || null;
    }
  }

  function mount(Component, props, opts = {}) {
    let currentProps = props;
    expandComponents = Boolean(opts.expandComponents);
    const rootPath = 'root@' + compIdOf(Component);
    function renderPass() {
      dirty = false;
      pendingTreeEffects = [];
      const out = invokeComponent(Component, currentProps, rootPath);
      const evaluated = expandComponents ? evalTree(out, rootPath + '/out') : out;
      flushEffects();
      return evaluated;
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
        for (const hooks of hookStores.values()) {
          for (const h of hooks) if (h && h.cleanup) { try { h.cleanup(); } catch {} }
        }
        hookStores = new Map();
      },
    };
  }

  return { React, mount };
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
  const toastEntries = [];
  const nativeArchiveAllCalls = [];
  const archiveSessionCalls = [];
  const nativeArchiveHandlers = {
    archiveAll: async (workspaceId) => {
      nativeArchiveAllCalls.push(workspaceId);
      const ws = wsState.items.find(w => w.workspaceId === workspaceId);
      const archSet = new Set(wsState.archivedSessionIds);
      const added = (ws?.sessionIds || []).filter(id => !archSet.has(id));
      wsState = {
        ...wsState,
        archivedSessionIds: [...wsState.archivedSessionIds, ...added],
        pinnedSessionIds: wsState.pinnedSessionIds.filter(id => !added.includes(id)),
      };
      workspacesList.set(wsState);
      return added;
    },
    archiveOne: async (id) => {
      archiveSessionCalls.push(id);
      if (!wsState.archivedSessionIds.includes(id)) {
        wsState = {
          ...wsState,
          archivedSessionIds: [...wsState.archivedSessionIds, id],
          pinnedSessionIds: wsState.pinnedSessionIds.filter(x => x !== id),
        };
        workspacesList.set(wsState);
      }
    },
  };

  const effectCleanups = [];
  const ctx = {
    locale: {
      register: () => () => {},
      bind: () => (key, params) => {
        if (key === 'settings.summary') return `guard=${params?.guard};pin=${params?.pin}`;
        return core && key.includes('Summary') ? (key.includes('today') ? `今日活跃 · ${params?.n}` : '全部工作区') : key;
      },
      subscribe: () => () => {},
    },
    slots: {
      entries: (key) => (key === 'sidebar.workspaces' ? slotEntries : (key === 'workspace.toast' ? toastEntries : [])),
      subscribe: (key, fn) => { slotListeners.add(fn); return () => slotListeners.delete(fn); },
      provideRoot: () => { rootProvideCount += 1; return () => {}; },
      inject: (key, cb) => { const off = cb(); return off || (() => {}); },
      register: (opts, comp) => { const rec = { opts, comp, disposed: false }; registeredSlots.push(rec); return () => { rec.disposed = true; }; },
    },
    workspaces: {
      list: workspacesList,
      archiveAllSessions: async (workspaceId) => nativeArchiveHandlers.archiveAll(workspaceId),
      archiveSession: async (id) => nativeArchiveHandlers.archiveOne(id),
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
    toastEntries,
    nativeArchiveAllCalls,
    archiveSessionCalls,
    nativeArchiveHandlers,
    docListeners,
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
          if (id === 'react-dom') return { createPortal: (node) => node };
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

const ReactDOMStub = { createPortal: (node) => node };

function makeGuardRuntime(mini) {
  const renderFactorySlot = (name, props) => ({ type: 'factory-view', props: { factory: name, ...props } });
  return {
    mountOverlay(OverlayComp) {
      const mnt = mini.mount(OverlayComp, { renderFactorySlot }, { expandComponents: true });
      return {
        render() {
          const outerTree = mnt.render({ renderFactorySlot });
          const dialog = findDialog(outerTree) ?? null;
          return { outerTree, formTree: dialog };
        },
        unmount() { mnt.unmount(); },
      };
    },
  };
}

function getByTestId(tree, id) {
  return findElements(tree || [], n => n && typeof n === 'object' && n.props?.['data-testid'] === id)[0];
}

function findDialog(tree) {
  return findElements(tree || [], n => n && n.props?.role === 'dialog')[0];
}

function findToastFactoryNode(tree) {
  return findElements(tree || [], n => n?.type === 'factory-view' && n.props?.factory === 'workspace.toast.content')[0];
}

test('archive guard: intercepts native funnel, cancel settles with zero changes and zero toasts, dispose settles open prompts', async () => {
  const env = makeEnv();
  try {
    env.setWsState({
      ...env.getWsState(),
      items: [{ workspaceId: 'w-arc', title: 'ArcDemo', path: '/p/arc', sessionIds: ['p1', 'p2', 'f1', 'f2', 'a1', 'already'], createdAt: '2026-01-01' }],
      archivedSessionIds: ['already'],
      pinnedSessionIds: ['p1', 'p2'],
    });
    const origArchiveAll = env.ctx.workspaces.archiveAllSessions;
    const mini = createMiniReact();
    const api = createClientModule(mini.React, core, ReactDOMStub, createArchiveGuard);
    api.apply(env.ctx);
    assert.notEqual(env.ctx.workspaces.archiveAllSessions, origArchiveAll, 'archiveAllSessions wrapped on service instance');

    const reg = env.registeredSlots.find(r => r.opts.name === 'shell.overlay' && r.opts.id === 'today-focus.archive-guard');
    assert.ok(reg, 'OverlayComponent registered into shell.overlay');
    const rt = makeGuardRuntime(mini);
    const view = rt.mountOverlay(reg.comp);

    const p1 = env.ctx.workspaces.archiveAllSessions('w-arc');
    assert.equal(env.nativeArchiveAllCalls.length, 0, 'underlying native archiveAllSessions not called while dialog pending');
    let r = view.render();
    assert.ok(findDialog(r.formTree), 'modal dialog rendered when pending');
    getByTestId(r.formTree, 'dtf-archive-cancel').props.onClick();
    const res1 = await p1;
    assert.deepEqual(res1, [], 'cancel resolves with empty array (native-compatible)');
    assert.equal(env.nativeArchiveAllCalls.length, 0);
    assert.equal(env.archiveSessionCalls.length, 0);
    r = view.render();
    assert.equal(r.formTree, null, 'modal closed after cancel');
    assert.equal(findToastFactoryNode(r.outerTree), undefined, 'no summary toast on cancel');
    assert.deepEqual(env.getWsState().archivedSessionIds, ['already'], 'archive set untouched');

    const pOpen = env.ctx.workspaces.archiveAllSessions('w-arc');
    view.render();
    env.disposeEffects();
    assert.deepEqual(await pOpen, [], 'dispose settles pending archive promise cleanly');
    assert.equal(env.ctx.workspaces.archiveAllSessions, origArchiveAll, 'service method restored on dispose');
    assert.equal(reg.disposed, true, 'shell.overlay registration disposed on teardown');
    view.unmount();
  } finally {
    env.restoreGlobals();
  }
});

test('archive guard: keep-pinned branch archives only non-pinned, skips active sessions, preserves pins, emits one summary with Show archived action', async () => {
  const env = makeEnv();
  try {
    env.setWsState({
      ...env.getWsState(),
      items: [{ workspaceId: 'w-arc', title: 'ArcDemo', path: '/p/arc', sessionIds: ['p1', 'p2', 'f1', 'f2', 'a1'], createdAt: '2026-01-01' }],
      archivedSessionIds: [],
      pinnedSessionIds: ['p1', 'p2'],
    });
    const userArchiveFilter = [];
    const mini = createMiniReact();
    const api = createClientModule(mini.React, core, ReactDOMStub, createArchiveGuard);
    api.apply(env.ctx);
    const Boundary = env.slotEntries[0].component;
    const base = makeBrowserProps(env);
    const HOC = Boundary(base).type;
    const hocMounted = mini.mount(HOC, {
      ...Boundary(base).props,
      ...base,
      actions: { ...base.actions, setArchivedFilter: (f) => userArchiveFilter.push(f), setGroupExpanded: () => {}, retainAccountKeys: () => {} },
    });
    hocMounted.render();

    env.nativeArchiveHandlers.archiveOne = async (id) => {
      env.archiveSessionCalls.push(id);
      if (id === 'a1') throw Object.assign(new Error('session active'), { rpcError: { code: 'workspace/session-active' } });
      const ws = env.getWsState();
      env.setWsState({
        ...ws,
        archivedSessionIds: [...ws.archivedSessionIds, id],
        pinnedSessionIds: ws.pinnedSessionIds.filter(x => x !== id),
      });
    };

    const reg = env.registeredSlots.find(r => r.opts.name === 'shell.overlay');
    const rt = makeGuardRuntime(mini);
    const view = rt.mountOverlay(reg.comp);

    const p = env.ctx.workspaces.archiveAllSessions('w-arc');
    let r = view.render();
    getByTestId(r.formTree, 'dtf-archive-keep-pinned').props.onClick();
    const archivedResult = await p;
    await new Promise(r => setTimeout(r, 0));
    r = view.render();

    assert.deepEqual(archivedResult, ['f1', 'f2'], 'promise resolves with only successfully archived non-pinned ids');
    assert.deepEqual(env.archiveSessionCalls, ['f1', 'f2', 'a1'], 'archiveSession called ONLY on non-pinned ids');
    assert.equal(env.nativeArchiveAllCalls.length, 0, 'bulk native archiveAllSessions never invoked on keep-pinned branch');
    assert.deepEqual(env.getWsState().pinnedSessionIds, ['p1', 'p2'], 'all pinned sessions and their pins untouched');
    assert.equal(r.formTree, null, 'modal closed after branch completion');

    const toastNode = findToastFactoryNode(r.outerTree);
    assert.ok(toastNode, 'summary toast rendered via workspace.toast.content factory');
    assert.ok(Array.isArray(toastNode.props.actions) && toastNode.props.actions.length === 1, 'Show archived action button present on toast');
    toastNode.props.actions[0].onClick();
    assert.deepEqual(userArchiveFilter, ['show'], 'Show archived action switches archive filter to show');
    r = view.render();
    assert.equal(findToastFactoryNode(r.outerTree), undefined, 'toast cleared after action click');

    view.unmount();
    hocMounted.unmount();
    env.disposeEffects();
  } finally {
    env.restoreGlobals();
  }
});

test('archive guard: all branch keeps native atomic semantics, shows inline error on active refusal, pref toggle persists and bypasses guard', async () => {
  const env = makeEnv();
  try {
    env.setWsState({
      ...env.getWsState(),
      items: [{ workspaceId: 'w-arc', title: 'ArcDemo', path: '/p/arc', sessionIds: ['p1', 'f1'], createdAt: '2026-01-01' }],
      archivedSessionIds: [],
      pinnedSessionIds: ['p1'],
    });
    const mini = createMiniReact();
    const api = createClientModule(mini.React, core, ReactDOMStub, createArchiveGuard);
    api.apply(env.ctx);

    env.nativeArchiveHandlers.archiveAll = async (workspaceId) => {
      env.nativeArchiveAllCalls.push(workspaceId);
      throw Object.assign(new Error('Workspace has active sessions'), { name: 'WorkspaceArchiveError', rpcError: { code: 'workspace/sessions-active' } });
    };
    const reg = env.registeredSlots.find(r => r.opts.name === 'shell.overlay');
    const rt = makeGuardRuntime(mini);
    const view = rt.mountOverlay(reg.comp);

    let settled = false;
    const p1 = env.ctx.workspaces.archiveAllSessions('w-arc').then((v) => { settled = true; return v; });
    let r = view.render();
    getByTestId(r.formTree, 'dtf-archive-all-confirm').props.onClick();
    await new Promise(r => setTimeout(r, 10));
    r = view.render();
    assert.equal(settled, false, 'outer promise not settled yet while error dialog open');
    assert.equal(env.nativeArchiveAllCalls.length, 1, 'native archiveAllSessions called once for all-branch');
    assert.equal(findElements(r.formTree, n => n.props?.role === 'alert').length, 1, 'inline error alert rendered, modal stays open');

    getByTestId(r.formTree, 'dtf-archive-cancel').props.onClick();
    assert.deepEqual(await p1, [], 'cancel after error settles outer promise cleanly');
    assert.deepEqual(env.getWsState().archivedSessionIds, [], 'refused native archive did not write any archive ids');

    env.nativeArchiveHandlers.archiveAll = async (workspaceId) => {
      env.nativeArchiveAllCalls.push(workspaceId);
      return ['p1', 'f1'];
    };
    const p2 = env.ctx.workspaces.archiveAllSessions('w-arc');
    r = view.render();
    getByTestId(r.formTree, 'dtf-archive-all-confirm').props.onClick();
    const list2 = await p2;
    await new Promise(r => setTimeout(r, 0));
    r = view.render();
    assert.deepEqual(list2, ['p1', 'f1']);
    assert.ok(findToastFactoryNode(r.outerTree), 'success summary toast shown');

    // Modal itself never carries a checkbox that could silently disable pin protection
    const p3 = env.ctx.workspaces.archiveAllSessions('w-arc');
    r = view.render();
    assert.equal(findElements(r.formTree, n => n.type === 'input').length, 0, 'modal has no preference checkbox');
    assert.equal(getByTestId(r.formTree, 'dtf-archive-cancel').props['data-modal-autofocus'], '', 'initial modal focus target is Cancel, never an action');
    assert.equal(getByTestId(r.formTree, 'dtf-archive-keep-pinned').props['data-modal-autofocus'], undefined, 'action button does not steal initial autofocus');
    getByTestId(r.formTree, 'dtf-archive-cancel').props.onClick();
    await p3;

    // Settings are toggled in the persistent Plugins-page settings card (plugins.bundle.config)
    const settingsReg = env.registeredSlots.find(rec => rec.opts.name === 'plugins.bundle.config' && rec.opts.key === 'dsh-today-focus');
    assert.ok(settingsReg, 'SettingsCard registered into plugins.bundle.config with package key');
    const mSummary = mini.mount(settingsReg.comp, { view: 'summary' });
    assert.equal(mSummary.render(), 'guard=settings.on;pin=settings.on', 'summary view reflects initial enabled switches');
    mSummary.unmount();

    const settingsView = mini.mount(settingsReg.comp, { view: 'page' }, { expandComponents: true });
    let st = settingsView.render();
    const guardSwitch = getByTestId(st, 'dtf-settings-guard-switch');
    assert.equal(guardSwitch.props.checked, true, 'archive guard switch on by default');
    guardSwitch.props.onChange({ target: { checked: false } });
    st = settingsView.render();
    assert.equal(getByTestId(st, 'dtf-settings-guard-switch').props.checked, false, 'settings switch re-renders unchecked via prefs subscription');
    assert.equal(env.getViewPrefs().archiveGuard, false, 'archiveGuard:false persisted to dsh.today-focus.prefs.v1');

    // Guard disabled: subsequent call bypasses modal straight to native
    const beforeNativeCount = env.nativeArchiveAllCalls.length;
    const pDirect = env.ctx.workspaces.archiveAllSessions('w-arc');
    const directList = await pDirect;
    assert.deepEqual(directList, ['p1', 'f1']);
    assert.equal(env.nativeArchiveAllCalls.length, beforeNativeCount + 1, 'guard disabled -> delegates straight to native without modal');
    r = view.render();
    assert.equal(r.formTree, null, 'no modal opened when guard disabled');

    // Turn guard BACK ON from the same persistent settings card (proves discoverable recovery)
    getByTestId(st, 'dtf-settings-guard-switch').props.onChange({ target: { checked: true } });
    st = settingsView.render();
    assert.equal(env.getViewPrefs().archiveGuard, true, 'guard can be re-enabled from Plugins settings UI without touching localStorage');
    assert.equal(getByTestId(st, 'dtf-settings-guard-switch').props.checked, true);

    // Auto-pin switch also wired to prefs and schedules reconcile
    assert.equal(getByTestId(st, 'dtf-settings-pin-switch').props.checked, true);
    getByTestId(st, 'dtf-settings-pin-switch').props.onChange({ target: { checked: false } });
    assert.equal(env.getViewPrefs().autoPinSessions, false, 'autoPinSessions:false persisted from settings card');
    settingsView.unmount();

    env.disposeEffects();
    assert.equal(settingsReg.disposed, true, 'plugins.bundle.config registration disposed on plugin teardown');
  } finally {
    try { view?.unmount(); } catch {}
    env.disposeEffects();
    env.restoreGlobals();
  }
});

test('archive guard toast shadow: priority -10 shadows base workspace.toast entry, suppresses count 0 and armed runs, delegates otherwise, cleans up', () => {
  const env = makeEnv();
  try {
    const BaseToastComp = function BaseToast() { return null; };
    const baseStore = { getSnapshot: () => ({}), subscribe: () => () => {} };
    const baseInject = () => ({});
    env.toastEntries.push({
      component: BaseToastComp,
      options: { key: 'workspaceSessionsArchived', priority: 0 },
      locale: 'workspace',
      store: baseStore,
      inject: baseInject,
    });

    const mini = createMiniReact();
    const api = createClientModule(mini.React, core, ReactDOMStub, createArchiveGuard);
    api.apply(env.ctx);

    const shadowReg = env.registeredSlots.find(r => r.opts.name === 'workspace.toast' && r.opts.key === 'workspaceSessionsArchived' && r.opts.priority === -10);
    assert.ok(shadowReg, 'priority -10 shadow registration created via public slots.register');
    assert.equal(shadowReg.opts.store, baseStore, 'store handle forwarded');
    assert.equal(shadowReg.opts.inject, baseInject, 'inject factory forwarded');

    let dismissed = 0;
    const m0 = mini.mount(shadowReg.comp, { count: 0, dismissToast: () => { dismissed += 1; } });
    const t0 = m0.render();
    assert.equal(t0, null, 'count 0 workspace archive toast suppressed');
    assert.equal(dismissed, 1, 'dismissToast called so rowToast state does not linger');
    m0.unmount();

    const m1 = mini.mount(shadowReg.comp, { count: 5, dismissToast: () => {} });
    const t1 = m1.render();
    assert.equal(t1.type, BaseToastComp, 'normal toast delegates to original ArchiveToastEntry');
    assert.equal(t1.props.count, 5);
    m1.unmount();

    env.disposeEffects();
    assert.equal(shadowReg.disposed, true, 'shadow slot registration disposed cleanly on plugin teardown');
  } finally {
    env.restoreGlobals();
  }
});

test('search input regression: searchActive sync defers to macrotask after onChange so controlled input never loses characters', async () => {
  const env = makeEnv();
  let mounted = null;
  try {
    const fakeInput = { value: '' };
    globalThis.document.querySelector = (sel) => (sel === '[data-sidebar-workspace-header] input' ? fakeInput : null);

    const mini = createMiniReact();
    // Count only our HOC viewSource store notifications so we emulate React rendering ONLY when subscribed store notifies
    let pendingViewNotifies = 0;
    const origUseSES = mini.React.useSyncExternalStore.bind(mini.React);
    mini.React.useSyncExternalStore = (subscribe, getSnapshot) => origUseSES((fn) => subscribe(() => { pendingViewNotifies += 1; fn(); }), getSnapshot);

    const api = createClientModule(mini.React, core);
    api.apply(env.ctx);

    const Boundary = env.slotEntries[0].component;
    const base = makeBrowserProps(env);
    const bProps = Boundary(base).props;
    const HOC = Boundary(base).type;
    mounted = mini.mount(HOC, {
      ...bProps,
      ...base,
      actions: { ...base.actions, setArchivedFilter: () => {}, setGroupExpanded: () => {}, retainAccountKeys: () => {} },
    });

    // Emulate React controlled input commit: DOM value only written when React renders/commits
    let query = '';
    const flushIfNotified = () => {
      if (pendingViewNotifies > 0) {
        pendingViewNotifies = 0;
        mounted.render();
        fakeInput.value = query; // commitHostUpdate writes props.value into input DOM node
      }
    };
    const renderProjectedIds = () => {
      flushIfNotified();
      const tree = mounted.render();
      return findElements(tree, n => n && n.type === env.rawBrowser)[0].props.useSessions(s => s).ids;
    };
    pendingViewNotifies = 0;
    renderProjectedIds();
    assert.ok(!renderProjectedIds().includes('s-old'), 'without query, non-today session hidden by Today filter');

    const target = { closest: (sel) => (sel === '[data-sidebar-workspace-header]' ? {} : null) };

    // Simulate browser typing 'x': native value insert first, then input event dispatch with microtask checkpoints between listeners.
    fakeInput.value = 'x';
    for (const fn of [...(env.docListeners['input'] || [])]) {
      fn({ target, key: 'x', type: 'input' });
      await Promise.resolve(); // post-callback microtask checkpoint (browsers run microtasks here!)
      flushIfNotified();       // React only commits if store notification happened
    }
    flushIfNotified();
    const onChangeSawValue = fakeInput.value;
    query = onChangeSawValue;  // React onChange setQuery(e.target.value)
    fakeInput.value = query;   // React commits new query
    mounted.render();
    assert.equal(onChangeSawValue, 'x', 'React onChange must read typed character, not stale empty value');
    assert.equal(query, 'x', 'controlled query state becomes typed character');

    // Flush scheduled macrotask timers -> searchActive engages -> full list searchable, value intact
    await new Promise(r => setTimeout(r, 20));
    const searchedIds = renderProjectedIds();
    assert.ok(searchedIds.includes('s-old'), 'non-today session becomes searchable once searchActive engages');
    assert.equal(fakeInput.value, 'x', 'input DOM value stays intact after searchActive engages');

    // Clear input -> after onChange and macrotask, Today filter restores
    fakeInput.value = '';
    for (const fn of [...(env.docListeners['input'] || [])]) {
      fn({ target, key: '', type: 'input' });
      await Promise.resolve();
      flushIfNotified();
    }
    query = fakeInput.value;
    fakeInput.value = query;
    mounted.render();
    await new Promise(r => setTimeout(r, 20));
    assert.ok(!renderProjectedIds().includes('s-old'), 'Today filter restores after clearing search query');

    // Dispose cancels pending timer cleanly
    fakeInput.value = 'z';
    for (const fn of [...(env.docListeners['input'] || [])]) {
      fn({ target, type: 'input' });
    }
    env.disposeEffects();
    await new Promise(r => setTimeout(r, 15));
  } finally {
    try { mounted?.unmount(); } catch (_) {}
    env.disposeEffects();
    env.restoreGlobals();
  }
});

