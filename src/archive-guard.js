/**
 * Confirmation guard for native workspace `archiveAllSessions` ("归档所有会话").
 *
 * Why this exists: DSH's built-in workspace menu action executes without confirmation,
 * clears native pins for every archived session (mutually exclusive with archived on
 * Host), and shows a count-only toast with no bulk Undo. We wrap the single funnel
 * `ctx.workspaces.archiveAllSessions` (also reached by `uiWorkspace.archiveAllSessions`)
 * and offer a DSH-themed modal with:
 *   ① 仅归档非置顶会话 (default recommended; keeps pinned rows and their pins)
 *   ② 全部归档（含清除所有 Pin） (native atomic archiveAllSessions semantics)
 *   取消 / Escape / mask click (settles outer promise with [] so nothing runs).
 *
 * No ui-primitives imports: Modal markup, token names and modal-layer focus/Escape/Tab
 * behavior are adapted from dsh-client-ui-primitives Modal.tsx / useModalLayer.ts.
 * Summary feedback renders through DSH's own `workspace.toast.content` factory, and a
 * priority-shadowed `workspace.toast` entry delegates to the original ArchiveToastEntry
 * except for our own handled runs (avoiding a duplicate count-only toast).
 */

const GUARD_CSS = `
.dtf-guard-root {
  pointer-events: auto;
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(24px, var(--dsh-frame-overlay-top, 24px)) 24px;
  box-sizing: border-box;
}
.dtf-guard-mask {
  position: absolute;
  inset: var(--dsh-frame-chrome-top, 0px) 0 0;
  backdrop-filter: var(--dsw-mask-blur);
  background: var(--dsw-alias-bg-mask-1);
}
.dtf-guard-dialog {
  box-sizing: border-box;
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: min(440px, 100%);
  max-height: 100%;
  overflow: auto;
  padding: 0 0 24px;
  border: 0;
  border-radius: var(--dsw-radius-panel, 28px);
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: var(--dsw-elevation-prominent);
  outline: none;
}
.dtf-guard-dialog:focus { outline: none; }
.dtf-guard-content {
  display: flex;
  flex-direction: column;
  width: 100%;
  box-sizing: border-box;
}
.dtf-guard-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 22px 24px 12px;
}
.dtf-guard-close:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover) !important;
}
.dtf-guard-opt-primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 16%, transparent) !important;
}
.dtf-guard-opt-danger:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover) !important;
}
.dtf-guard-footer-cancel:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover) !important;
}
.dtf-guard-opt:focus-visible,
.dtf-guard-close:focus-visible,
.dtf-guard-footer-cancel:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.dtf-guard-opt:disabled,
.dtf-guard-footer-cancel:disabled {
  opacity: 0.45;
}
.dtf-settings-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  padding: 14px 2px;
}
.dtf-settings-row + .dtf-settings-row {
  border-top: 1px solid var(--dsw-alias-border-l2);
}
.dtf-settings-row label {
  display: inline-flex;
  align-items: center;
  flex: none;
  cursor: pointer;
  padding-top: 2px;
}
.dtf-settings-row input[type="checkbox"]:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
`;

export function createArchiveGuard(opts) {
  const { React, ReactDOM, core } = opts;
  const h = React.createElement;
  const createPortal = ReactDOM && typeof ReactDOM.createPortal === 'function'
    ? ReactDOM.createPortal.bind(ReactDOM)
    : null;

  const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]';
  const MENU_POPUP_SELECTOR = '[data-menu-popup], [role="menu"]';
  const modalStack = [];

  function focusQuietly(el) {
    if (!el || typeof el.focus !== 'function') return;
    try { el.focus({ preventScroll: true }); } catch (_) { try { el.focus(); } catch (_) {} }
  }

  /** Modal keyboard ownership and focus restoration (adapted from useModalLayer.ts). */
  function useModalLayer(dialogRef, open, onClose) {
    const closeRef = React.useRef(onClose);
    closeRef.current = onClose;
    React.useLayoutEffect(() => {
      if (!open || dialogRef.current === null) return undefined;
      const element = dialogRef.current;
      const doc = element.ownerDocument || document;
      const previous = doc.activeElement;
      const layer = { element, close: () => closeRef.current() };
      modalStack.push(layer);
      const initial = element.querySelector('[data-modal-autofocus]:not(:disabled)')
        ?? element.querySelector(FOCUSABLE)
        ?? element;
      if (!element.contains(doc.activeElement)) focusQuietly(initial);

      const keydown = (event) => {
        if (modalStack[modalStack.length - 1] !== layer) return;
        if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
        if (event.key === 'Escape' && !event.shiftKey) {
          event.preventDefault();
          if (!event.repeat) closeRef.current();
          return;
        }
        if (event.key !== 'Tab') return;
        if (doc.activeElement?.closest?.(MENU_POPUP_SELECTOR)) return;
        const items = [...element.querySelectorAll(FOCUSABLE)].filter(item => !item.closest('[inert], [hidden]'));
        const first = items[0] ?? element;
        const last = items[items.length - 1] ?? element;
        const atEdge = event.shiftKey ? doc.activeElement === first : doc.activeElement === last;
        if (doc.activeElement === element || !element.contains(doc.activeElement) || atEdge) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      };
      doc.addEventListener('keydown', keydown);
      return () => {
        const idx = modalStack.indexOf(layer);
        const wasTop = idx !== -1 && idx === modalStack.length - 1;
        if (idx !== -1) modalStack.splice(idx, 1);
        doc.removeEventListener('keydown', keydown);
        if (wasTop && previous && previous.isConnected && !previous.closest?.('[inert], [hidden]')) {
          focusQuietly(previous);
        }
      };
    }, [dialogRef, open]);
  }

  function createObservable(initial) {
    let value = initial;
    const listeners = new Set();
    return {
      getSnapshot: () => value,
      subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
      set(next) {
        if (Object.is(value, next)) return;
        value = next;
        for (const fn of [...listeners]) fn();
      },
    };
  }

  const requestStore = createObservable(null);
  const toastStore = createObservable(null);
  const prefsStore = createObservable(0);
  const unsubPrefsStore = typeof opts.subscribePrefs === 'function'
    ? opts.subscribePrefs(() => { prefsStore.set(prefsStore.getSnapshot() + 1); })
    : null;
  let seq = 0;
  let activePending = null; // { request, resolve, settled, promise, originalFn, thisArg }
  let suppressNextNativeToast = false;
  let suppressResetTimer = null;
  let disposed = false;

  function clearSummaryToast() {
    toastStore.set(null);
  }

  function showSummaryToast(text, tone, showArchivedAction) {
    seq += 1;
    toastStore.set({
      seq,
      text,
      tone: tone || 'success',
      holdMs: 6500,
      showArchivedAction: Boolean(showArchivedAction),
    });
  }

  function armSuppressNativeToast() {
    suppressNextNativeToast = true;
    if (suppressResetTimer) clearTimeout(suppressResetTimer);
    suppressResetTimer = setTimeout(() => { suppressNextNativeToast = false; suppressResetTimer = null; }, 1500);
  }

  function consumeSuppressNativeToast(props) {
    if (props && typeof props.count === 'number' && props.count === 0) return true;
    if (suppressNextNativeToast) {
      suppressNextNativeToast = false;
      if (suppressResetTimer) clearTimeout(suppressResetTimer);
      suppressResetTimer = null;
      return true;
    }
    return false;
  }

  function settlePending(value) {
    if (!activePending || activePending.settled) return;
    activePending.settled = true;
    const pending = activePending;
    activePending = null;
    requestStore.set(null);
    pending.resolve(value);
  }

  function setGuardEnabled(enabled) {
    opts.updatePrefs({ archiveGuard: Boolean(enabled) });
  }

  function isGuardEnabled() {
    return opts.getPrefs().archiveGuard !== false;
  }

  /** Wraps ctx.workspaces.archiveAllSessions; returns native-compatible Promise<SessionId[]>. */
  function interceptArchiveAll(workspaceId, originalFn, thisArg) {
    const targetThis = thisArg || opts.ctx.workspaces;
    const callOriginal = () => Promise.resolve(originalFn.call(targetThis, workspaceId));
    if (!isGuardEnabled() || disposed) return callOriginal();

    if (activePending && activePending.request) {
      if (activePending.request.workspaceId === workspaceId && activePending.promise) {
        return activePending.promise;
      }
      // Another workspace's confirmation modal is open; ignore concurrent duplicate prompts.
      return Promise.resolve([]);
    }

    let ws;
    try { ws = opts.getWorkspaceSnapshot(); } catch (_) { return callOriginal(); }
    const workspaceItem = (ws?.items || []).find(w => w.workspaceId === workspaceId);
    if (!workspaceItem) return callOriginal();
    const stats = core.partitionArchiveCandidates(workspaceItem, ws?.archivedSessionIds, ws?.pinnedSessionIds);
    if (stats.totalCount === 0) return callOriginal();

    const request = {
      requestId: ++seq,
      workspaceId,
      workspaceTitle: workspaceItem.title || workspaceItem.path || String(workspaceId),
      ...stats,
    };
    let resolveFn;
    const promise = new Promise((resolve) => { resolveFn = resolve; });
    activePending = {
      request,
      resolve: resolveFn,
      settled: false,
      promise,
      originalFn,
      thisArg: targetThis,
    };
    requestStore.set(request);
    return promise;
  }

  /** Executes branch inside an open modal; settles outer promise on success; throws on failure. */
  async function runBranch(mode, onProgress) {
    const pending = activePending;
    if (!pending || pending.settled) return [];
    const req = pending.request;
    if (mode === 'all') {
      const archived = await pending.originalFn.call(pending.thisArg, req.workspaceId);
      const list = Array.isArray(archived) ? archived : [];
      const n = list.length;
      armSuppressNativeToast();
      const key = req.pinnedCount > 0 ? 'guard.doneAllWithPin' : 'guard.doneAllNoPin';
      showSummaryToast(opts.t(key, { n, pinned: req.pinnedCount }), req.pinnedCount > 0 ? 'warning' : 'success', n > 0);
      settlePending(list);
      return list;
    }

    // keep-pinned branch: archive non-pinned unarchived ids individually; never touch pinned rows.
    const result = await core.runNonPinnedArchive(
      req.nonPinnedIds,
      (id) => opts.archiveOneSession(id),
      (done, total) => onProgress?.(done, total),
    );
    const wsAfter = (() => { try { return opts.getWorkspaceSnapshot(); } catch (_) { return null; } })();
    const currentPinnedSet = new Set(wsAfter?.pinnedSessionIds || []);
    const keptPinnedCount = req.pinnedIds.filter(id => currentPinnedSet.has(id)).length;

    armSuppressNativeToast();
    const tone = (result.skippedActiveIds.length > 0 || result.failedIds.length > 0) ? 'warning' : 'success';
    const text = opts.t(tone === 'success' ? 'guard.doneKeepClean' : 'guard.doneKeepMixed', {
      archived: result.archivedIds.length,
      kept: keptPinnedCount,
      skipped: result.skippedActiveIds.length,
      failed: result.failedIds.length,
    });
    showSummaryToast(text, tone, result.archivedIds.length > 0);
    settlePending(result.archivedIds);
    return result.archivedIds;
  }

  function dialogMarkup(request, state) {
    const { busy, error, progress, onCancel, onRun, t, dialogRef } = state;
    const closeIcon = h('svg', {
      width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.5, strokeLinecap: 'round', 'aria-hidden': true,
    }, h('path', { d: 'M4 4l8 8M12 4l-8 8' }));
    const warnIcon = h('svg', {
      width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      style: { flex: 'none', marginTop: '3px', color: 'var(--dsw-alias-state-warn-primary)' },
    }, h('path', { d: 'M10 3.2 2.6 16.4h14.8L10 3.2Z' }), h('path', { d: 'M10 8v3.6' }));

    const optionButton = (mode, title, detail, variant, disabled) => {
      const baseStyle = {
        display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px',
        width: '100%', boxSizing: 'border-box', textAlign: 'left', cursor: disabled ? 'not-allowed' : 'pointer',
        padding: '12px 14px', borderRadius: 'var(--dsw-radius-md, 12px)', border: 'none',
        transition: 'background-color 120ms ease',
      };
      if (variant === 'primary') {
        return h('button', {
          key: mode, type: 'button', disabled,
          className: 'dtf-guard-opt dtf-guard-opt-primary',
          'data-testid': 'dtf-archive-keep-pinned',
          onClick: () => onRun(mode),
          style: {
            ...baseStyle,
            background: 'color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent)',
            boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-state-business-primary) 50%, transparent)',
            color: 'var(--dsw-alias-label-primary)',
          },
        },
        h('span', { style: { fontSize: '14px', lineHeight: '20px', fontWeight: 500 } }, title),
        h('span', { style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' } }, detail));
      }
      return h('button', {
        key: mode, type: 'button', disabled,
        className: 'dtf-guard-opt dtf-guard-opt-danger',
        'data-testid': 'dtf-archive-all-confirm',
        onClick: () => onRun(mode),
        style: {
          ...baseStyle,
          background: 'transparent',
          boxShadow: request.pinnedCount > 0
            ? 'inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-state-error-primary) 28%, transparent)'
            : 'inset 0 0 0 1px var(--dsw-alias-border-l3)',
          color: 'var(--dsw-alias-label-primary)',
        },
      },
      h('span', {
        style: {
          fontSize: '14px', lineHeight: '20px', fontWeight: 500,
          color: request.pinnedCount > 0 ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)',
        },
      }, title),
      h('span', { style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' } }, detail));
    };

    const keepDetail = request.nonPinnedCount > 0
      ? t('guard.optionKeepDetail', { n: request.nonPinnedCount, kept: request.pinnedCount })
      : t('guard.optionKeepEmpty', { kept: request.pinnedCount });
    const allDetail = request.pinnedCount > 0
      ? t('guard.optionAllDetailPin', { n: request.totalCount, pinned: request.pinnedCount })
      : t('guard.optionAllDetailNoPin', { n: request.totalCount });

    return h('div', { className: 'dtf-guard-root', role: 'presentation' },
      h('div', {
        className: 'dtf-guard-mask', 'aria-hidden': 'true',
        onClick: () => { if (!busy) onCancel(); },
      }),
      h('div', {
        ref: dialogRef,
        tabIndex: -1,
        className: 'dtf-guard-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': t('guard.title'),
        onKeyDown: (event) => {
          // Never let a bare Enter on the dialog container trigger any action.
          if (event.key === 'Enter' && event.target === event.currentTarget) event.preventDefault();
        },
      },
      h('div', { className: 'dtf-guard-content' },
        h('div', { className: 'dtf-guard-header' },
          h('h2', {
            style: { margin: 0, fontSize: '16px', lineHeight: '24px', fontWeight: 500, display: 'flex', alignItems: 'flex-start', gap: '8px', color: 'var(--dsw-alias-label-primary)' },
          }, warnIcon, t('guard.title')),
          h('button', {
            type: 'button', className: 'dtf-guard-close', 'aria-label': t('guard.closeAria'), disabled: busy,
            onClick: onCancel,
            style: {
              flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: '28px', height: '28px', padding: 0, border: 'none',
              borderRadius: 'var(--dsw-radius-sm, 8px)', background: 'transparent',
              cursor: busy ? 'not-allowed' : 'pointer', color: 'var(--dsw-alias-label-secondary)',
            },
          }, closeIcon)),
        h('p', {
          style: { margin: 0, padding: '0 24px', fontSize: '14px', lineHeight: '22px', color: 'var(--dsw-alias-label-primary)' },
        }, t('guard.desc', { workspace: request.workspaceTitle, total: request.totalCount, pinned: request.pinnedCount })),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '14px', padding: '0 24px' } },
          optionButton('keep-pinned', t('guard.optionKeepTitle'), keepDetail, 'primary', busy || request.nonPinnedCount === 0),
          optionButton('all', t('guard.optionAllTitle'), allDetail, 'danger', busy),
          h('div', { style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' } }, t('guard.footnote')),
          busy && h('div', {
            role: 'status',
            style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
          }, progress
            ? t('guard.progress', { done: progress.done, total: progress.total })
            : t('guard.pendingAll')),
          error && h('div', {
            role: 'alert',
            style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' },
          }, error))),
      h('div', {
        style: {
          display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px', padding: '0 24px',
        },
      },
      h('button', {
        type: 'button', disabled: busy, onClick: onCancel,
        className: 'dtf-guard-footer-cancel',
        'data-modal-autofocus': '',
        'data-testid': 'dtf-archive-cancel',
        style: {
          boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          height: '32px', padding: '0 14px', borderRadius: 'var(--dsw-radius-sm, 8px)', cursor: busy ? 'not-allowed' : 'pointer',
          fontSize: '13px', lineHeight: '20px', border: 'none',
          color: 'var(--dsw-alias-label-primary)', background: 'transparent',
          boxShadow: 'inset 0 0 0 0.5px var(--dsw-alias-border-l3)',
        },
      }, t('guard.cancel')))));
  }

  function ArchiveGuardForm({ request, onClose, t }) {
    const dialogRef = React.useRef(null);
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState(null);
    const [progress, setProgress] = React.useState(null);

    const guardedClose = React.useCallback(() => {
      if (busy) return;
      onClose();
    }, [busy, onClose]);

    useModalLayer(dialogRef, true, guardedClose);

    const run = React.useCallback((mode) => {
      if (busy) return;
      setBusy(true);
      setError(null);
      setProgress(null);
      runBranch(mode, (done, total) => setProgress({ done, total })).then(
        () => {
          onClose(true);
        },
        (reason) => {
          setBusy(false);
          setProgress(null);
          const msg = reason && reason.message ? reason.message : String(reason);
          setError(msg);
        },
      );
    }, [busy, onClose]);

    return dialogMarkup(request, {
      busy, error, progress,
      onCancel: guardedClose,
      onRun: run,
      t,
      dialogRef,
    });
  }

  /** Renders settings into plugins.bundle.config (`view: 'summary' | 'page'`). */
  function SettingsCard(props) {
    React.useSyncExternalStore(prefsStore.subscribe, prefsStore.getSnapshot);
    const guardOn = isGuardEnabled();
    const pinOn = opts.getPrefs().autoPinSessions !== false;
    if (props && props.view === 'summary') {
      return opts.t('settings.summary', {
        guard: opts.t(guardOn ? 'settings.on' : 'settings.off'),
        pin: opts.t(pinOn ? 'settings.on' : 'settings.off'),
      });
    }
    const row = (key, testId, title, desc, checked, onToggle) => h('div', {
      key, className: 'dtf-settings-row',
    },
    h('div', { style: { flex: 1, minWidth: 0 } },
      h('div', { style: { fontSize: '14px', lineHeight: '20px', fontWeight: 500, color: 'var(--dsw-alias-label-primary)' } }, title),
      h('div', { style: { marginTop: '4px', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' } }, desc)),
    h('label', null,
      h('input', {
        type: 'checkbox',
        role: 'switch',
        checked: Boolean(checked),
        'aria-label': title,
        'data-testid': testId,
        onChange: (e) => onToggle(e.target.checked),
        style: { margin: 0, width: 16, height: 16, accentColor: 'var(--dsw-alias-state-business-primary)' },
      })));

    return h('div', { className: 'dtf-settings-list', 'data-testid': 'dtf-settings-card' },
      row('guard', 'dtf-settings-guard-switch', opts.t('settings.guardTitle'), opts.t('settings.guardDesc'), guardOn, (next) => setGuardEnabled(next)),
      row('pin', 'dtf-settings-pin-switch', opts.t('settings.pinTitle'), opts.t('settings.pinDesc'), pinOn, (next) => opts.updatePrefs({ autoPinSessions: Boolean(next) })));
  }

  function OverlayComponent(slotProps) {
    const request = React.useSyncExternalStore(requestStore.subscribe, requestStore.getSnapshot);
    React.useSyncExternalStore(opts.extraSubscribe, opts.extraGetSnapshot);
    const summaryToast = React.useSyncExternalStore(toastStore.subscribe, toastStore.getSnapshot);

    const onFormClose = React.useCallback((alreadySettled) => {
      if (!alreadySettled) settlePending([]);
    }, []);

    const modalNode = request
      ? h(ArchiveGuardForm, {
          key: request.requestId,
          request,
          onClose: onFormClose,
          t: (...args) => opts.t(...args),
        })
      : null;
    const renderedModal = createPortal ? createPortal(modalNode, document.body) : modalNode;

    let toastNode = null;
    if (summaryToast && typeof slotProps?.renderFactorySlot === 'function') {
      const toastPayload = {
        seq: summaryToast.seq,
        text: summaryToast.text,
        tone: summaryToast.tone,
        holdMs: summaryToast.holdMs,
        onDone: clearSummaryToast,
      };
      if (summaryToast.showArchivedAction) {
        toastPayload.actions = [{
          label: opts.t('guard.viewArchived'),
          onClick: () => {
            clearSummaryToast();
            opts.onShowArchived?.();
          },
        }];
      }
      toastNode = slotProps.renderFactorySlot('workspace.toast.content', toastPayload);
    }

    return h(React.Fragment, null, renderedModal, toastNode);
  }

  // ---- Transparent workspace.toast priority shadow (priority -10 vs native 0) ----
  let toastShadowDispose = null;
  let originalArchiveToastComp = null;

  function ShadowArchiveToast(props) {
    const suppressed = consumeSuppressNativeToast(props);
    React.useEffect(() => {
      if (suppressed && typeof props.dismissToast === 'function') props.dismissToast();
    }, [suppressed, props.dismissToast]);
    if (suppressed || !originalArchiveToastComp) return null;
    return h(originalArchiveToastComp, props);
  }

  function reconcileToastShadow() {
    if (disposed || toastShadowDispose) return;
    let baseEntry;
    try {
      baseEntry = (opts.ctx.slots.entries('workspace.toast') || [])
        .find(e => e?.options?.key === 'workspaceSessionsArchived' && (e.options?.priority ?? 0) === 0);
    } catch (_) {
      return;
    }
    if (!baseEntry || typeof baseEntry.component !== 'function') return;
    originalArchiveToastComp = baseEntry.component;
    let disposeInner = null;
    try {
      disposeInner = opts.ctx.slots.register({
        name: 'workspace.toast',
        key: 'workspaceSessionsArchived',
        priority: -10,
        locale: baseEntry.locale,
        store: baseEntry.store,
        inject: baseEntry.inject,
      }, ShadowArchiveToast);
    } catch (_) {
      return;
    }
    toastShadowDispose = () => {
      try { disposeInner?.(); } catch (_) {}
      toastShadowDispose = null;
    };
  }

  function dispose() {
    if (disposed) return;
    // Settle any open prompt first so external callers never keep a hanging Promise.
    settlePending([]);
    disposed = true;
    if (suppressResetTimer) clearTimeout(suppressResetTimer);
    suppressResetTimer = null;
    suppressNextNativeToast = false;
    if (toastShadowDispose) toastShadowDispose();
    if (unsubPrefsStore) { try { unsubPrefsStore(); } catch (_) {} }
    toastStore.set(null);
    requestStore.set(null);
  }

  return {
    cssText: GUARD_CSS,
    OverlayComponent,
    SettingsCard,
    interceptArchiveAll,
    reconcileToastShadow,
    dispose,
    isGuardEnabled,
    setGuardEnabled,
  };
}
