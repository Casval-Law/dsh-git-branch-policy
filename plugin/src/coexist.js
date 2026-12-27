// Read-only, point-in-time check of the old package in the Host Loader tree.
// This does not inspect preset compositions, other processes, or future changes.
const OLD_MODULE = 'dsh-git-branch-spec';
const PHASES = ['pending', 'loading', 'active', 'failed', null, 'unloading'];

// Pass the Loader itself, or a context/adapter exposing get("loader").
// Result status is "conflict", "clear", or "unknown"; it is not a lock.
export function detectLegacyConflict(source) {
  try {
    let loader;
    try { loader = source && typeof source.entries === 'function' ? source : undefined; } catch { loader = undefined; }
    if (!loader) {
      try { loader = typeof source?.get === 'function' ? source.get('loader') : undefined; } catch { loader = undefined; }
    }
    if (!loader || typeof loader.entries !== 'function') return { status: 'unknown', reason: 'loader-unavailable', entries: [] };
    const entries = [];
    let incomplete = false;
    for (const entry of loader.entries()) {
      if (entry?.options?.group === true) continue;
      if (typeof entry?.options?.name !== 'string') { incomplete = true; continue; }
      if (entry.options.name !== OLD_MODULE) continue;
      const disabled = entry.disabled;
      const fiber = entry.fiber;
      const phase = fiber === undefined || fiber === null ? null : PHASES[fiber.state];
      const observed = { id: typeof entry.id === 'string' ? entry.id : null, disabled, phase };
      entries.push(observed);
      if (typeof disabled !== 'boolean' || (fiber != null && phase === undefined)) incomplete = true;
    }

    // A live or starting old fiber can still act even if its row was disabled.
    if (entries.some((e) => ['pending', 'loading', 'active', 'unloading'].includes(e.phase))) {
      return { status: 'conflict', reason: 'legacy-fiber-live', entries };
    }
    if (incomplete || entries.some((e) => e.disabled !== true || e.phase === 'failed')) {
      return { status: 'unknown', reason: 'legacy-state-unsettled', entries };
    }
    return { status: 'clear', reason: entries.length ? 'legacy-disabled' : 'legacy-not-in-loader', entries };
  } catch (e) {
    return { status: 'unknown', reason: 'loader-read-failed', detail: String((e && e.message) || e), entries: [] };
  }
}

// Re-check before each operation that may modify a repository. This is a
// snapshot check, not a cross-process lock; callers must not run both plugins.
export function guardServiceOperations(service, check) {
  const safe = new Set(['cwdFor', 'detect', 'audit', 'capabilities', 'defaultRepo', 'repoRev', 'transformPreview', '_spawnStats']);
  return new Proxy(service, {
    get(target, key, receiver) {
      if (key === 'coexistStatus') return () => check();
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== 'function' || safe.has(key)) return value;
      return async (...args) => {
        const status = check();
        if (status.status !== 'clear') return { ok: false, error: 'legacy-plugin-conflict', hint: '请先停用旧版 dsh-git-branch-spec；状态未知时请检查插件管理器。', coexist: status };
        return value(...args);
      };
    },
  });
}
