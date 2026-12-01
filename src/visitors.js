import { bayId, project } from './world.js';

function point(raw) {
  if (!Number.isFinite(raw?.x) || !Number.isFinite(raw.y)) return null;
  const clamp = (n) => Math.max(0, Math.min(1, n));
  const p = { x: clamp(raw.x), y: clamp(raw.y) };
  if (bayId.test(raw.slot)) p.slot = raw.slot;
  return p;
}

export function visitors(
  { change, load = () => import('https://loopfunder.com/js/world-presence.js'), now = Date.now },
) {
  let channel, version = 0, last = -Infinity, queue = Promise.resolve();
  let timer, pending, wanted = false;
  function flush() {
    clearTimeout(timer);
    if (!channel || !pending || !wanted) return;
    const delay = 200 - (now() - last);
    if (delay > 0) {
      timer = setTimeout(flush, delay);
      return;
    }
    const p = pending;
    pending = null;
    last = now();
    try {
      Promise.resolve(channel.move(p)).catch(() => {});
    } catch {}
  }
  return {
    enable(enabled) {
      const turn = ++version;
      wanted = enabled;
      pending = null;
      clearTimeout(timer);
      change([], 0);
      last = -Infinity;
      queue = queue.then(async () => {
        const old = channel;
        channel = null;
        await old?.leave();
        if (!enabled || version !== turn) return false;
        const api = await load();
        if (version !== turn) return false;
        const joined = await api.join(project, {
          onChange(state) {
            if (version !== turn) return;
            if (!state?.enabled || !Array.isArray(state.visitors)) {
              change([], 0);
              return;
            }
            const peers = [];
            for (const raw of state.visitors.slice(0, 100)) {
              if (state.selfKey && raw?.key === state.selfKey) continue;
              const p = point(raw);
              if (!p) continue;
              const name = typeof raw.handle === 'string' && /^[a-z\d][a-z\d-]{0,38}$/i.test(raw.handle)
                ? raw.handle
                : 'a visitor';
              peers.push({ ...p, handle: name });
              if (peers.length === 50) break;
            }
            change(peers, Number.isSafeInteger(state.count) && state.count >= 0 ? state.count : peers.length);
          },
        });
        if (joined === false || joined?.active === false) return false;
        channel = typeof joined?.move === 'function' ? joined : api;
        if (version === turn) flush();
        return version === turn;
      }).catch(() => false);
      return queue;
    },
    move(raw) {
      const p = point(raw);
      if (!wanted || !p) return;
      pending = p;
      flush();
    },
  };
}
