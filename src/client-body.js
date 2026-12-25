/**
 * Client half factory for dsh-today-focus.
 * In `src/` this is an ES module for Node-side unit tests; `scripts/build-client.mjs`
 * strips the export keyword and wraps it inside the ModuleLoader factory closure.
 *
 * Design notes:
 * - Wraps the existing `sidebar.workspaces` entry's `.component` in place (never
 *   disposes or re-registers it, so child slot declarations and store handles stay intact).
 * - Wraps component props (`useSessions`, `useWorkspaces`, `useStore`, `actions`) rather
 *   than mutating global `ctx.workspaces.list` or localStorage view blobs, so Session
 *   Manager, hero pickers, new-session flows and global pin/archive sets are untouched.
 * - `WorkspacePickFlow` (the `+` picker inside WorkspaceBrowser) calls
 *   `useWorkspaces(state => state)`; identity selectors receive the full base snapshot so
 *   the picker still lists every workspace while browsing stays scoped to today.
 */

export function createClientModule(React, core) {
  const h = React.createElement;
  const PKG_NAME = 'dsh-today-focus';
  const NS = 'todayFocus';
  const PREFS_KEY = 'dsh.today-focus.prefs.v1';
  const PIN_STATE_KEY = 'dsh.today-focus.autopin.v1';
  const LOCK_NAME = 'dsh-today-focus-autopin-v1';
  const CROSS_TAB_LOCK_OK = typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function';

  const UI_EN = {
    'bar.regionAria': 'Today workspace filter',
    'bar.todaySummary': 'Active today · {n}',
    'bar.archiveFilterSummary': 'Archive filter on',
    'bar.searchSummary': 'Searching all sessions',
    'bar.allSummary': 'All workspaces',
    'bar.today': 'Today',
    'bar.all': 'All',
    'bar.todayAria': 'Show only workspaces with activity today',
    'bar.allAria': 'Show all workspaces',
    'bar.collapseAll': 'Collapse all workspaces',
    'bar.expandAll': 'Expand all workspaces',
    'bar.hint': 'Groups start collapsed. Today scopes to workspaces active today (plus the current workspace); sessions active today auto-pin and non-today auto-pins release next day. Typing in search searches all.',
    'menu.onlyToday': 'Show only workspaces active today',
    'menu.showAll': 'Show all workspaces',
    'menu.collapseAll': 'Collapse all workspaces',
    'menu.expandAll': 'Expand all workspaces',
    'notice.workspaceOrderLocked': 'Today view sorts by activity. Switch to All to reorder workspaces.',
  };
  const UI_ZH = {
    'bar.regionAria': '今日工作区筛选',
    'bar.todaySummary': '今日活跃 · {n} 组',
    'bar.archiveFilterSummary': '归档筛选中',
    'bar.searchSummary': '搜索全部会话',
    'bar.allSummary': '全部工作区',
    'bar.today': '今日',
    'bar.all': '全部',
    'bar.todayAria': '仅显示今天有活动的工作区',
    'bar.allAria': '显示全部工作区',
    'bar.collapseAll': '全部折叠工作区',
    'bar.expandAll': '全部展开工作区',
    'bar.hint': '默认全折叠；今日只显示今日活跃工作区（含当前会话所在组）并自动 Pin 今日会话，搜索时搜全部。切「全部」或刷新页面可查看/恢复完整列表。',
    'menu.onlyToday': '仅显示今日活跃工作区',
    'menu.showAll': '显示全部工作区',
    'menu.collapseAll': '全部折叠工作区',
    'menu.expandAll': '全部展开工作区',
    'notice.workspaceOrderLocked': '今日视图按活跃排序，工作区拖拽不落盘；切到「全部」可调整顺序',
  };

  const COLLAPSE_ICON_D = 'M3.5 2.5 8 6l4.5-3.5M3.5 13.5 8 10l4.5 3.5';
  const EXPAND_ICON_D = 'M3.5 5.5 8 2l4.5 3.5M3.5 10.5 8 14l4.5-3.5';

  const PLUGIN_CSS = `
.dtf-body {
  display: flex;
  flex-direction: column;
  flex: 0 1 auto;
  min-height: 0;
  min-width: 0;
  width: 100%;
}
.dtf-body > * {
  flex: 1 1 auto !important;
  min-height: 0 !important;
}
.dtf-bar button { cursor: pointer; border: none; font-family: inherit; }
.dtf-bar button:focus-visible {
  outline: var(--dsw-focus-ring-width, 1.5px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
.dtf-bar .dtf-seg-btn:hover:not([data-active="true"]) {
  color: var(--dsw-alias-label-primary) !important;
}
.dtf-bar .dtf-fold-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover) !important;
  color: var(--dsw-alias-label-primary) !important;
}
`;

  const IDENTITY_PROBE = Object.freeze({ __dtfIdentityProbe: true });
  const identityCache = new WeakMap();
  function isIdentitySelector(sel) {
    if (typeof sel !== 'function') return true;
    if (identityCache.has(sel)) return identityCache.get(sel);
    let result = false;
    try { result = sel(IDENTITY_PROBE) === IDENTITY_PROBE; } catch (_) { result = false; }
    identityCache.set(sel, result);
    return result;
  }

  function interpolate(text, params) {
    if (!params) return text;
    return String(text).replace(/\{(\w+)\}/g, (match, name) =>
      Object.hasOwn(params, name) ? String(params[name]) : match);
  }

  function fallbackTranslate(dict, key, params) {
    const text = Object.hasOwn(dict, key) ? dict[key] : (Object.hasOwn(UI_EN, key) ? UI_EN[key] : key);
    return interpolate(text, params);
  }

  function safeLoadPrefs() {
    const defaults = { enabled: true, todayOnly: true, autoPinSessions: true, defaultCollapsed: true, maxAutoPins: core.DEFAULT_MAX_AUTO_PINS };
    try {
      const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return defaults;
      return {
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
        todayOnly: typeof raw.todayOnly === 'boolean' ? raw.todayOnly : defaults.todayOnly,
        autoPinSessions: typeof raw.autoPinSessions === 'boolean' ? raw.autoPinSessions : defaults.autoPinSessions,
        defaultCollapsed: typeof raw.defaultCollapsed === 'boolean' ? raw.defaultCollapsed : defaults.defaultCollapsed,
        maxAutoPins: Number.isInteger(raw.maxAutoPins) && raw.maxAutoPins >= 0
          ? Math.min(raw.maxAutoPins, 500)
          : defaults.maxAutoPins,
      };
    } catch (_) {
      return defaults;
    }
  }

  function safeSavePrefs(prefs) {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  function isDayString(v) {
    return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  }

  function safeLoadPinState() {
    try {
      const raw = JSON.parse(localStorage.getItem(PIN_STATE_KEY) || 'null');
      const autoPinned = {};
      const manualUnpin = {};
      if (raw && typeof raw === 'object') {
        if (raw.autoPinned && typeof raw.autoPinned === 'object') {
          for (const [k, v] of Object.entries(raw.autoPinned)) if (isDayString(v)) autoPinned[k] = v;
        }
        if (raw.manualUnpin && typeof raw.manualUnpin === 'object') {
          for (const [k, v] of Object.entries(raw.manualUnpin)) if (isDayString(v)) manualUnpin[k] = v;
        }
      }
      return { autoPinned, manualUnpin };
    } catch (_) {
      return { autoPinned: {}, manualUnpin: {} };
    }
  }

  function safeSavePinState(state) {
    try {
      const payload = JSON.stringify({ version: 1, autoPinned: state.autoPinned, manualUnpin: state.manualUnpin });
      if (localStorage.getItem(PIN_STATE_KEY) !== payload) {
        localStorage.setItem(PIN_STATE_KEY, payload);
      }
    } catch (_) {}
  }

  function withTimeout(promise, ms) {
    let timer;
    return new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('operation timed out')), ms);
      Promise.resolve(promise).then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error) => { clearTimeout(timer); reject(error); },
      );
    });
  }

  function ScopeMenuIcon() {
    return h('svg', {
      width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
      'aria-hidden': true,
    },
    h('circle', { cx: 8, cy: 8, r: 4.6 }),
    h('path', { d: 'M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2' }));
  }

  function CollapseMenuIcon() {
    return h('svg', {
      width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
      'aria-hidden': true,
    },
    h('path', { d: COLLAPSE_ICON_D }));
  }

  function ExpandMenuIcon() {
    return h('svg', {
      width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
      'aria-hidden': true,
    },
    h('path', { d: EXPAND_ICON_D }));
  }

  function createTodayBar(t, actions) {
    return function TodayBar({ count, todayOnly, searching, archiveFilterMode, allCollapsed, showFold }) {
      const activeTodayMode = todayOnly;
      const statusText = searching
        ? t('bar.searchSummary')
        : (archiveFilterMode
            ? t('bar.archiveFilterSummary')
            : (activeTodayMode ? t('bar.todaySummary', { n: count }) : t('bar.allSummary')));
      const foldLabel = allCollapsed ? t('bar.expandAll') : t('bar.collapseAll');
      const segBase = {
        height: '22px',
        padding: '0 8px',
        borderRadius: '5px',
        boxSizing: 'border-box',
        fontSize: '12px',
        lineHeight: '20px',
        transition: 'color 120ms ease, background-color 120ms ease',
      };
      return h('div', {
        className: 'dtf-bar',
        role: 'region',
        'aria-label': t('bar.regionAria'),
        title: t('bar.hint'),
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '6px',
          height: '28px',
          padding: '0 var(--dsh-sidebar-row-padding, 12px)',
          boxSizing: 'border-box',
          flex: 'none',
          width: '100%',
          color: 'var(--dsw-alias-label-tertiary)',
          fontSize: '11px',
          lineHeight: '16px',
          userSelect: 'none',
        },
      },
      h('div', {
        style: {
          display: 'inline-flex', alignItems: 'center', gap: '6px',
          minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap',
        },
      },
      h('span', {
        'aria-hidden': true,
        style: {
          width: '6px', height: '6px', borderRadius: '50%', flex: 'none',
          background: (activeTodayMode && !searching)
            ? 'var(--dsw-alias-state-business-primary)'
            : 'var(--dsw-alias-label-tertiary)',
        },
      }),
      h('span', {
        id: 'dtf-status-text',
        style: {
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          color: activeTodayMode ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-label-tertiary)',
        },
      }, statusText)),
      h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px', flex: 'none' } },
        h('div', {
          'aria-describedby': (searching || archiveFilterMode) ? 'dtf-status-text' : undefined,
          style: {
            display: 'inline-flex', alignItems: 'center', gap: '1px', padding: '1px',
            borderRadius: '6px', background: 'var(--dsw-alias-interactive-bg-hover)',
          },
        },
        h('button', {
          type: 'button',
          className: 'dtf-seg-btn',
          'data-active': activeTodayMode ? 'true' : 'false',
          'aria-pressed': activeTodayMode,
          'aria-label': t('bar.todayAria'),
          title: t('bar.todayAria'),
          onClick: () => { actions.setTodayOnly(true); },
          style: {
            ...segBase,
            background: activeTodayMode ? 'var(--dsw-alias-button-elevated-fill)' : 'transparent',
            color: activeTodayMode ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
          },
        }, t('bar.today')),
        h('button', {
          type: 'button',
          className: 'dtf-seg-btn',
          'data-active': activeTodayMode ? 'false' : 'true',
          'aria-pressed': !activeTodayMode,
          'aria-label': t('bar.allAria'),
          title: t('bar.allAria'),
          onClick: () => { actions.setTodayOnly(false); },
          style: {
            ...segBase,
            background: !activeTodayMode ? 'var(--dsw-alias-button-elevated-fill)' : 'transparent',
            color: !activeTodayMode ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
          },
        }, t('bar.all'))),
        showFold ? h('button', {
          type: 'button',
          className: 'dtf-fold-btn',
          'data-mode': allCollapsed ? 'expand-all' : 'collapse-all',
          'aria-label': foldLabel,
          title: foldLabel,
          onClick: () => { if (allCollapsed) actions.expandAll(); else actions.collapseAll(); },
          style: {
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: '24px', height: '24px', padding: 0, borderRadius: '5px',
            background: 'transparent', color: 'var(--dsw-alias-label-tertiary)',
          },
        },
        h('svg', {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': true,
        }, h('path', { d: allCollapsed ? EXPAND_ICON_D : COLLAPSE_ICON_D }))) : null));
    };
  }

  function apply(ctx) {
    let disposed = false;
    let t = (key, params) => fallbackTranslate(UI_ZH, key, params);
    try { t = ctx.locale.bind(NS); } catch (_) {}

    let prefs = safeLoadPrefs();
    let todayOnlyOverride = null;
    let manualExpansion = {};
    let searchActive = false;
    let dayClock = { dayStart: core.startOfLocalDay(Date.now()), todayKey: core.localDayKey(Date.now()) };

    // Integer-version observable for our in-memory view state (stable getSnapshot).
    let viewRev = 0;
    const viewListeners = new Set();
    const viewSource = {
      getSnapshot: () => viewRev,
      subscribe: (fn) => { viewListeners.add(fn); return () => { viewListeners.delete(fn); }; },
    };
    function bumpView() {
      viewRev += 1;
      for (const fn of [...viewListeners]) {
        try { fn(); } catch (_) {}
      }
    }

    const effectiveTodayOnly = () => todayOnlyOverride ?? prefs.todayOnly;

    function readDomSearchActive() {
      try {
        const input = document.querySelector('[data-sidebar-workspace-header] input');
        return Boolean(input && typeof input.value === 'string' && input.value.trim() !== '');
      } catch (_) {
        return false;
      }
    }

    function syncSearchActive() {
      if (disposed) return;
      const next = readDomSearchActive();
      if (next !== searchActive) {
        searchActive = next;
        bumpView();
      }
    }

    // ---- Auto-pin executor state ----
    const pendingOps = new Set();
    const cooldownUntil = {};
    let reconcileTimer = null;
    let reconcileRunning = false;
    let reconcileAgain = false;
    let midnightTimer = null;

    function scheduleReconcile() {
      if (disposed) return;
      if (reconcileTimer !== null) clearTimeout(reconcileTimer);
      reconcileTimer = setTimeout(() => {
        reconcileTimer = null;
        void runReconcile();
      }, 350);
    }

    async function withCrossTabLock(fn) {
      if (CROSS_TAB_LOCK_OK) {
        return navigator.locks.request(LOCK_NAME, { mode: 'exclusive' }, fn);
      }
      return fn();
    }

    async function runReconcile() {
      if (disposed) return;
      if (reconcileRunning) {
        reconcileAgain = true;
        return;
      }
      reconcileRunning = true;
      try {
        await withCrossTabLock(executeReconcilePass);
      } catch (error) {
        console.warn('[dsh-today-focus] auto-pin reconcile failed:', error);
      } finally {
        reconcileRunning = false;
        if (reconcileAgain && !disposed) {
          reconcileAgain = false;
          scheduleReconcile();
        }
      }
    }

    async function executeReconcilePass() {
      if (disposed) return;
      let ws;
      let ss;
      try {
        ws = ctx.workspaces.list.getSnapshot();
        ss = ctx.sessions.list.getSnapshot();
      } catch (_) {
        return;
      }
      if (!ws || ws.phase !== 'ready' || ws.state === 'loading' || !ss || ss.phase !== 'ready') return;

      const persisted = safeLoadPinState();
      const plan = core.planAutoPin({
        enabled: prefs.enabled,
        autoPinSessions: prefs.autoPinSessions,
        maxAutoPins: prefs.maxAutoPins,
        dayStart: dayClock.dayStart,
        todayKey: dayClock.todayKey,
        now: Date.now(),
        sessionsList: ss,
        workspacesSnapshot: ws,
        autoPinned: persisted.autoPinned,
        manualUnpin: persisted.manualUnpin,
        pendingOps,
        cooldownUntil,
      });

      const workAuto = { ...plan.nextAuto };
      const workManual = { ...plan.nextManual };
      safeSavePinState({ autoPinned: workAuto, manualUnpin: workManual });

      for (const id of plan.toUnpin) {
        if (disposed) return;
        pendingOps.add(id);
        try {
          await withTimeout(ctx.workspaces.unpinSession(id), 10000);
          delete workAuto[id];
          safeSavePinState({ autoPinned: workAuto, manualUnpin: workManual });
          delete cooldownUntil[id];
        } catch (error) {
          cooldownUntil[id] = Date.now() + 30000;
          console.warn('[dsh-today-focus] unpin failed:', id, error);
        } finally {
          pendingOps.delete(id);
        }
      }

      for (const id of plan.toPin) {
        if (disposed) return;
        try {
          const currentWs = ctx.workspaces.list.getSnapshot();
          if ((currentWs.archivedSessionIds || []).includes(id)) continue;
        } catch (_) {}
        pendingOps.add(id);
        try {
          await withTimeout(ctx.workspaces.pinSession(id), 10000);
          workAuto[id] = dayClock.todayKey;
          safeSavePinState({ autoPinned: workAuto, manualUnpin: workManual });
          delete cooldownUntil[id];
        } catch (error) {
          cooldownUntil[id] = Date.now() + 30000;
          console.warn('[dsh-today-focus] pin failed:', id, error);
        } finally {
          pendingOps.delete(id);
        }
      }
    }

    function scheduleMidnightTimer() {
      if (midnightTimer !== null) clearTimeout(midnightTimer);
      const now = Date.now();
      const delay = Math.max(1000, core.nextLocalMidnight(now) - now + 1500);
      midnightTimer = setTimeout(() => {
        midnightTimer = null;
        refreshDay();
      }, delay);
    }

    function refreshDay() {
      const now = Date.now();
      const nextDayStart = core.startOfLocalDay(now);
      const nextDayKey = core.localDayKey(now);
      const changed = nextDayStart !== dayClock.dayStart || nextDayKey !== dayClock.todayKey;
      dayClock = { dayStart: nextDayStart, todayKey: nextDayKey };
      scheduleMidnightTimer();
      if (changed) {
        // A new calendar day resets an overnight tab to today's default and collapsed groups.
        manualExpansion = {};
        todayOnlyOverride = null;
        bumpView();
        scheduleReconcile();
      }
    }

    // ---- View actions shared by bar, menus, and HOC ----
    let latestFullAccountKeys = [core.UNGROUPED_KEY, core.FLAT_SESSION_ORDER_KEY];
    let latestAllGroupKeys = [core.UNGROUPED_KEY];
    let latestRawActions = null;
    let latestRawView = null;
    let latestAccountContext = null;
    let latestProjOptsForDrag = null;
    let latestRawInsertWorkspaceBefore = null;
    let contextMenusFace = null;
    let latestAllCollapsedState = true;

    const viewActions = {
      setTodayOnly(value) {
        // Session-local view mode: resets to default Today on reload and at midnight rollover.
        todayOnlyOverride = Boolean(value);
        // If native archive filter override was active, exit it so the chosen mode is immediately visible.
        if ((latestRawView?.archivedFilter ?? 'default') !== 'default' && latestRawActions?.setArchivedFilter) {
          try { latestRawActions.setArchivedFilter('default'); } catch (_) {}
        }
        bumpView();
      },
      collapseAll() {
        manualExpansion = {};
        if (!(prefs.enabled && prefs.defaultCollapsed) && latestRawActions) {
          for (const key of latestAllGroupKeys) {
            try { latestRawActions.setGroupExpanded(key, false); } catch (_) {}
          }
        }
        bumpView();
      },
      setOrderBy(mode, fallbackInitialOrders) {
        if (!latestRawActions) return;
        try {
          if (latestAccountContext) {
            latestRawActions.setOrderBy(mode, core.computeFullAccountOrders(latestAccountContext));
            return;
          }
        } catch (_) {}
        latestRawActions.setOrderBy(mode, fallbackInitialOrders);
      },
      setSessionOrder(accountKey, order, fallbackInitialOrders) {
        if (!latestRawActions) return;
        try {
          if (latestAccountContext) {
            const full = core.computeFullAccountOrders(latestAccountContext);
            const merged = core.mergeVisibleOrderIntoFull(full[accountKey] || [], order);
            const initial = { ...full, [accountKey]: merged };
            latestRawActions.setSessionOrder(accountKey, merged, initial);
            return;
          }
        } catch (_) {}
        latestRawActions.setSessionOrder(accountKey, order, fallbackInitialOrders);
      },
      async insertWorkspaceBefore(workspaceId, beforeWorkspaceId) {
        if (latestProjOptsForDrag && core.isTodayScopeActive(latestProjOptsForDrag)) {
          try { contextMenusFace?.notify?.(t('notice.workspaceOrderLocked')); } catch (_) {}
          return;
        }
        if (latestRawInsertWorkspaceBefore) {
          await latestRawInsertWorkspaceBefore(workspaceId, beforeWorkspaceId);
        }
      },
      expandAll() {
        if (prefs.enabled && prefs.defaultCollapsed) {
          const next = { ...manualExpansion };
          for (const key of latestAllGroupKeys) next[key] = true;
          manualExpansion = next;
        } else if (latestRawActions) {
          for (const key of latestAllGroupKeys) {
            try { latestRawActions.setGroupExpanded(key, true); } catch (_) {}
          }
        }
        bumpView();
      },
      setGroupExpanded(key, expanded) {
        if (prefs.enabled && prefs.defaultCollapsed) {
          if (manualExpansion[key] === expanded) return;
          manualExpansion = { ...manualExpansion, [key]: Boolean(expanded) };
          bumpView();
        } else if (latestRawActions) {
          latestRawActions.setGroupExpanded(key, expanded);
        }
      },
      retainAccountKeys() {
        if (!latestRawActions) return;
        try { latestRawActions.retainAccountKeys(latestFullAccountKeys); } catch (_) {}
      },
    };

    const TodayBar = createTodayBar(
      (...args) => t(...args),
      viewActions,
    );

    const wrappers = new WeakMap();
    const patchedEntries = new Map();
    let nudgingHandle = null;
    let reconcilingSlots = false;

    function makeWrappedComponent(Original) {
      function TodayWorkspaceBoundary(props) {
        return h(TodayWorkspaceBrowser, { ...props, __originalComponent: Original });
      }
      TodayWorkspaceBoundary.displayName = `TodayWorkspaceBoundary(${Original.displayName || Original.name || 'WorkspaceBrowser'})`;
      return TodayWorkspaceBoundary;
    }

    function isBrowserEntry(entry) {
      return Boolean(entry && typeof entry.component === 'function'
        && entry.module === '@deepseek-ai/dsh-client-ui-workspace');
    }

    function nudgeRoot() {
      try {
        if (nudgingHandle) {
          nudgingHandle();
          nudgingHandle = null;
        }
        nudgingHandle = ctx.slots.provideRoot({});
      } catch (_) {}
    }

    function reconcileSlotComponents() {
      if (disposed || reconcilingSlots) return;
      reconcilingSlots = true;
      try {
        const entries = ctx.slots.entries('sidebar.workspaces') || [];
        let targetEntries = entries.filter(isBrowserEntry);
        if (targetEntries.length === 0 && entries.length > 0) {
          const firstFn = entries.find(entry => entry && typeof entry.component === 'function');
          if (firstFn) targetEntries = [firstFn];
        }
        const targetSet = new Set(targetEntries);
        let changed = false;

        for (const [entry, rec] of [...patchedEntries.entries()]) {
          if (!targetSet.has(entry)) {
            if (entry.component === rec.wrapped) {
              entry.component = rec.orig;
              changed = true;
            }
            patchedEntries.delete(entry);
          }
        }

        for (const entry of targetEntries) {
          const existing = patchedEntries.get(entry);
          if (existing && entry.component === existing.wrapped) continue;
          const orig = entry.component;
          let wrapped = wrappers.get(orig);
          if (!wrapped) {
            wrapped = makeWrappedComponent(orig);
            wrappers.set(orig, wrapped);
          }
          patchedEntries.set(entry, { orig, wrapped });
          entry.component = wrapped;
          changed = true;
        }
        if (changed) nudgeRoot();
      } finally {
        reconcilingSlots = false;
      }
    }

    // ---- HOC wrapping the official WorkspaceBrowser ----
    function TodayWorkspaceBrowser(allProps) {
      const { __originalComponent: OriginalComponent, ...props } = allProps;
      const viewRevSnap = React.useSyncExternalStore(viewSource.subscribe, viewSource.getSnapshot);

      const rawList = props.useSessions(s => s);
      const rawWs = props.useWorkspaces(s => s);
      const rawView = props.useStore(s => s);
      latestRawActions = props.actions;
      latestRawView = rawView;
      latestRawInsertWorkspaceBefore = props.insertWorkspaceBefore;

      React.useEffect(() => {
        syncSearchActive();
      });

      const rawItems = rawWs?.items || [];
      const archivedIds = rawWs?.archivedSessionIds || [];
      const archivedSet = React.useMemo(() => new Set(archivedIds), [archivedIds]);
      const enabled = prefs.enabled;
      const todayOnly = effectiveTodayOnly();
      const defaultCollapsed = prefs.defaultCollapsed;
      const archivedFilter = rawView?.archivedFilter ?? 'default';
      const dayStart = dayClock.dayStart;

      const allGroupKeys = React.useMemo(
        () => [...rawItems.map(w => w.workspaceId), core.UNGROUPED_KEY],
        [rawItems],
      );
      const fullAccountKeys = React.useMemo(
        () => [...allGroupKeys, core.FLAT_SESSION_ORDER_KEY],
        [allGroupKeys],
      );
      latestFullAccountKeys = fullAccountKeys;

      const projOpts = {
        enabled, todayOnly, searchActive, archivedFilter, archivedSet, dayStart,
      };
      latestProjOptsForDrag = projOpts;
      latestAccountContext = {
        rawWs, rawList,
        orderBy: rawView?.orderBy ?? 'updated',
        sessionOrderByAccount: rawView?.sessionOrderByAccount || {},
        pinnedSessionIds: rawWs?.pinnedSessionIds || [],
        archivedSessionIds: rawWs?.archivedSessionIds || [],
      };
      const projectedList = React.useMemo(
        () => core.projectSessionsList(rawList, projOpts),
        [rawList, enabled, todayOnly, searchActive, archivedFilter, archivedSet, dayStart],
      );
      const projectedWs = React.useMemo(
        () => core.projectWorkspacesSnapshot(rawWs, rawList, projOpts),
        [rawWs, rawList, enabled, todayOnly, searchActive, archivedFilter, archivedSet, dayStart],
      );
      const projectedView = React.useMemo(
        () => core.projectViewState(rawView, allGroupKeys, {
          enabled, defaultCollapsed, manualExpansion,
        }),
        [rawView, allGroupKeys, enabled, defaultCollapsed, viewRevSnap],
      );

      const useSessionsView = React.useCallback(
        (selector) => (typeof selector === 'function' ? selector(projectedList) : projectedList),
        [projectedList],
      );
      const useWorkspacesView = React.useCallback(
        (selector) => {
          const sel = typeof selector === 'function' ? selector : (s => s);
          if (isIdentitySelector(sel)) return sel(rawWs);
          return sel(projectedWs);
        },
        [projectedWs, rawWs],
      );
      const useStoreView = React.useCallback(
        (selector) => (typeof selector === 'function' ? selector(projectedView) : projectedView),
        [projectedView],
      );
      const actionsView = React.useMemo(
        () => ({
          ...props.actions,
          setGroupExpanded: viewActions.setGroupExpanded,
          retainAccountKeys: viewActions.retainAccountKeys,
          setOrderBy: viewActions.setOrderBy,
          setSessionOrder: viewActions.setSessionOrder,
        }),
        [props.actions],
      );

      const renderedGroupKeys = React.useMemo(
        () => core.computeRenderedGroupKeys(projectedList, projectedWs?.items || [], archivedIds, archivedFilter),
        [projectedList, projectedWs, archivedIds, archivedFilter],
      );
      const rootRenderedKeys = React.useMemo(
        () => core.computeRootRenderedGroupKeys(renderedGroupKeys, projectedWs?.items || [], rawView?.groupBy ?? 'workspace', projectedView?.groupExpansion),
        [renderedGroupKeys, projectedWs, rawView?.groupBy, projectedView],
      );
      latestAllGroupKeys = renderedGroupKeys;

      const allCollapsed = React.useMemo(() => {
        const ge = projectedView?.groupExpansion || {};
        return rootRenderedKeys.every(key => !ge[key]);
      }, [projectedView, rootRenderedKeys]);
      latestAllCollapsedState = allCollapsed;

      const wrappedProps = {
        ...props,
        useSessions: useSessionsView,
        useWorkspaces: useWorkspacesView,
        useStore: useStoreView,
        actions: actionsView,
        insertWorkspaceBefore: viewActions.insertWorkspaceBefore,
      };

      if (!props.wide) {
        return h(OriginalComponent, wrappedProps);
      }
      return h(React.Fragment, null,
        h(TodayBar, {
          count: rootRenderedKeys.length,
          todayOnly: enabled && todayOnly,
          searching: Boolean(searchActive),
          archiveFilterMode: archivedFilter === 'only' || archivedFilter === 'show',
          allCollapsed,
          showFold: (rawView?.groupBy ?? 'workspace') !== 'flat',
        }),
        h('div', { className: 'dtf-body' }, h(OriginalComponent, wrappedProps)),
      );
    }

    // ---- Resource lifetime owned by our own plugin fiber ----
    ctx.effect(() => {
      const cleanups = [];
      const addCleanup = (fn) => {
        if (typeof fn === 'function') cleanups.push(fn);
      };

      try {
        addCleanup(ctx.locale.register(NS, { en: UI_EN, zh: UI_ZH }));
        try { t = ctx.locale.bind(NS); } catch (_) {}
        addCleanup(ctx.locale.subscribe(() => { bumpView(); }));
      } catch (error) {
        console.warn('[dsh-today-focus] locale setup skipped:', error);
      }

      // Styles
      try {
        const styleEl = document.createElement('style');
        styleEl.setAttribute('data-dsh-today-focus', '');
        styleEl.textContent = PLUGIN_CSS;
        document.head.appendChild(styleEl);
        cleanups.push(() => { styleEl.remove(); });
      } catch (_) {}

      // Slot component wrapping + public subscriptions (all disposers invoked on teardown)
      try {
        addCleanup(ctx.slots.subscribe('sidebar.workspaces', reconcileSlotComponents));
        reconcileSlotComponents();
        cleanups.push(() => {
          for (const [entry, rec] of patchedEntries) {
            try {
              if (entry.component === rec.wrapped) entry.component = rec.orig;
            } catch (_) {}
          }
          patchedEntries.clear();
          if (nudgingHandle) {
            try { nudgingHandle(); } catch (_) {}
            nudgingHandle = null;
          }
        });
      } catch (error) {
        console.warn('[dsh-today-focus] sidebar wrap setup failed:', error);
      }

      // Context-menu icon glyphs and workspace menu actions (optional, non-blocking)
      try {
        addCleanup(ctx.slots.inject('contextMenu.icon', () => {
          const d1 = ctx.slots.register({ name: 'contextMenu.icon', key: 'today-focus.scope' }, ScopeMenuIcon);
          const d2 = ctx.slots.register({ name: 'contextMenu.icon', key: 'today-focus.collapse' }, CollapseMenuIcon);
          const d3 = ctx.slots.register({ name: 'contextMenu.icon', key: 'today-focus.expand' }, ExpandMenuIcon);
          return () => { d1(); d2(); d3(); };
        }));
      } catch (_) {}

      const cm = (() => { try { return ctx.get('contextMenus'); } catch (_) { return undefined; } })();
      contextMenusFace = cm || null;
      cleanups.push(() => { contextMenusFace = null; });
      if (cm && typeof cm.register === 'function') {
        try {
          addCleanup(cm.register({
            id: 'dsh-today-focus.workspace',
            target: 'workspace',
            order: 900,
            resolve: () => {
              const curToday = prefs.enabled && effectiveTodayOnly();
              return [
                {
                  id: 'dtf-toggle-today',
                  label: t(curToday ? 'menu.showAll' : 'menu.onlyToday'),
                  icon: { key: 'today-focus.scope' },
                  separatorBefore: true,
                  run: () => { viewActions.setTodayOnly(!curToday); },
                },
                latestAllCollapsedState
                  ? {
                      id: 'dtf-expand-all',
                      label: t('menu.expandAll'),
                      icon: { key: 'today-focus.expand' },
                      run: () => { viewActions.expandAll(); },
                    }
                  : {
                      id: 'dtf-collapse-all',
                      label: t('menu.collapseAll'),
                      icon: { key: 'today-focus.collapse' },
                      run: () => { viewActions.collapseAll(); },
                    },
              ];
            },
          }));
        } catch (error) {
          console.warn('[dsh-today-focus] context menu registration skipped:', error);
        }
      }

      // Subscriptions & listeners
      try { addCleanup(ctx.workspaces.list.subscribe(() => scheduleReconcile())); } catch (_) {}
      try { addCleanup(ctx.sessions.list.subscribe(() => scheduleReconcile())); } catch (_) {}

      const onDomEvent = (event) => {
        try {
          const target = event.target;
          if (!target || typeof target.closest !== 'function') return;
          if (target.closest('[data-sidebar-workspace-header]')) {
            queueMicrotask(syncSearchActive);
          }
        } catch (_) {}
      };
      const onFocusRefresh = () => {
        syncSearchActive();
        refreshDay();
        scheduleReconcile();
      };
      const onVisibility = () => {
        if (document.visibilityState === 'visible') onFocusRefresh();
      };
      const onStorage = (event) => {
        if (event.key === PIN_STATE_KEY) {
          scheduleReconcile();
        } else if (event.key === PREFS_KEY || event.key === null) {
          prefs = safeLoadPrefs();
          bumpView();
          scheduleReconcile();
        }
      };

      if (typeof document !== 'undefined') {
        document.addEventListener('input', onDomEvent, true);
        document.addEventListener('keydown', onDomEvent, true);
        document.addEventListener('click', onDomEvent, true);
        document.addEventListener('visibilitychange', onVisibility);
        cleanups.push(() => {
          document.removeEventListener('input', onDomEvent, true);
          document.removeEventListener('keydown', onDomEvent, true);
          document.removeEventListener('click', onDomEvent, true);
          document.removeEventListener('visibilitychange', onVisibility);
        });
      }
      if (typeof window !== 'undefined') {
        window.addEventListener('focus', onFocusRefresh);
        window.addEventListener('storage', onStorage);
        cleanups.push(() => {
          window.removeEventListener('focus', onFocusRefresh);
          window.removeEventListener('storage', onStorage);
        });
      }

      scheduleMidnightTimer();
      cleanups.push(() => {
        if (midnightTimer !== null) clearTimeout(midnightTimer);
        if (reconcileTimer !== null) clearTimeout(reconcileTimer);
        midnightTimer = null;
        reconcileTimer = null;
      });

      // First auto-pin pass once baselines settle.
      scheduleReconcile();

      return () => {
        disposed = true;
        for (let i = cleanups.length - 1; i >= 0; i -= 1) {
          try { cleanups[i](); } catch (_) {}
        }
      };
    }, 'dsh-today-focus: client lifetime');
  }

  return {
    inject: ['slots', 'workspaces', 'sessions', 'locale', 'uiWorkspace'],
    apply,
  };
}
