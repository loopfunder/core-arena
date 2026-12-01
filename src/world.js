const states = new Set(['claimed', 'submitted', 'checked', 'agreeing']);
export const bayId = /^w0(?:0[1-9]|[12]\d|3[0-3])$/;
export const project = 'core-arena';
export const claimUrl = (id) =>
  'https://loopfunder.com/help-build/core-arena?claim=' + encodeURIComponent(id);
const handle = (value) =>
  typeof value === 'string' && /^[~@]?[a-z\d][a-z\d-]{0,38}$/i.test(value) && value !== 'unknown'
    ? value
    : '';

export async function deskRead(action, cursor) {
  const url = new URL('https://loopfunder.com/api/desk');
  url.search = new URLSearchParams({ action, project });
  if (cursor) url.searchParams.set('since', cursor);
  const reply = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(7000) });
  if (!reply.ok) throw Error('Desk unavailable');
  return reply.json();
}

export class ArenaWorld {
  index = null;
  live = new Map();
  accepted = new Map();
  removed = new Map();
  observed = new Map();
  cursor = '';
  seq = -1;

  publish(index, now = Date.now()) {
    if (index?.version !== 1 || !Array.isArray(index.warriors) || !Array.isArray(index.openSlots)) {
      throw Error('Invalid publication');
    }
    const previous = new Map(this.index?.warriors.map((p) => [p.id, p]));
    const current = new Map(index.warriors.map((p) => [p.id, p]));
    for (const id of previous.keys()) {
      if (!current.has(id)) {
        this.observed.delete(id);
        // An empty deployment may follow withdrawal while its replacement is already approved.
        if (!this.removed.has(id)) this.accepted.delete(id);
      }
    }
    for (const [id, old] of this.removed) {
      const entry = current.get(id);
      if (!entry || (old !== undefined && entry.program !== old)) {
        this.removed.delete(id);
      } else if (old === undefined) this.removed.set(id, entry.program);
    }
    for (const [id, entry] of current) {
      if (this.index && previous.get(id)?.program !== entry.program) {
        this.observed.set(id, new Date(now).toISOString());
      }
    }
    this.index = index;
  }

  activity(page) {
    if (typeof page?.cursor !== 'string' || !Array.isArray(page.live) || !Array.isArray(page.events)) {
      throw Error('Invalid activity');
    }
    this.live = new Map(
      page.live.filter((r) => bayId.test(r?.item_id) && states.has(r.state)).map((r) => [r.item_id, r]),
    );
    const initial = !this.cursor;
    for (const row of page.events) {
      if (!bayId.test(row?.item_id) || !Number.isSafeInteger(row.seq) || row.seq <= this.seq) continue;
      this.seq = row.seq;
      if (row.kind === 'accepted') {
        this.accepted.set(row.item_id, row);
        if (initial) this.removed.delete(row.item_id);
      }
      if (row.kind === 'removed') {
        const withdrawn = this.index?.warriors.find((p) => p.id === row.item_id);
        if (withdrawn || !this.index) this.removed.set(row.item_id, withdrawn?.program);
        this.accepted.delete(row.item_id);
        this.observed.delete(row.item_id);
      }
    }
    this.cursor = page.cursor;
  }

  built() {
    return this.index?.warriors.filter((p) => !this.removed.has(p.id)) ?? [];
  }

  status(id) {
    const credit = this.accepted.get(id);
    const piece = this.built().find((p) => p.id === id);
    if (piece) {
      return {
        state: 'built',
        handle: handle(credit?.handle) || handle(piece.author),
        at: credit?.at || this.observed.get(id),
        piece,
      };
    }
    const row = this.live.get(id);
    if (row) return { state: row.state, handle: handle(row.handle), at: row.since };
    if (credit) return { state: 'pending', handle: handle(credit.handle), at: credit.at };
    return { state: 'open' };
  }
}

export function statusText(status) {
  const who = status.handle;
  switch (status.state) {
    case 'open':
      return 'Open';
    case 'built':
      return who ? 'Placed by ' + who : 'Placed · author unrecorded';
    case 'pending':
      return 'Accepted · awaiting publication';
    case 'historical':
      return who ? 'Former program · placed by ' + who : 'Former program';
    case 'claimed':
      return who ? 'Claimed by ' + who : 'Claimed';
    default:
      return 'Being checked · ' + status.state + (who ? ' · ' + who : '');
  }
}

export function watchWorld(
  world,
  {
    readIndex,
    readActivity = (cursor) => deskRead('activity', cursor),
    update,
    failed = () => {},
    now = Date.now,
  },
) {
  let retryAt = 0, failures = 0, generation = 0;
  return {
    cancel() {
      generation++;
    },
    async refresh() {
      const run = ++generation;
      const current = () => run === generation;
      await Promise.all([
        readIndex().then((index) => {
          if (current()) {
            world.publish(index, now());
            update();
          }
        }).catch(() => {
          if (current() && !world.index) failed();
        }),
        now() >= retryAt && readActivity(world.cursor).then((page) => {
          if (!current()) return;
          world.activity(page);
          failures = retryAt = 0;
          update();
        }).catch(() => {
          if (!current()) return;
          world.live.clear();
          retryAt = now() + Math.min(120000, 15000 * 2 ** ++failures);
          update();
        }),
      ]);
    },
  };
}

export function makeReplay(pieces, rows) {
  const current = new Map(pieces.map((p) => [p.id, p]));
  const valid = rows.filter((r) => bayId.test(r?.item_id) && Number.isFinite(Date.parse(r.accepted_at)));
  const covered = new Set(valid.filter((r) => !r.removed_at).map((r) => r.item_id));
  const former = new Set(valid.filter((r) => r.removed_at).map((r) => r.item_id));
  const steps = [];
  function add(row, at, remove, time) {
    steps.push({ id: row.item_id, row, at, remove, time });
  }
  for (const row of valid) {
    add(row, row.accepted_at, false, Date.parse(row.accepted_at));
    const end = Date.parse(row.removed_at);
    if (Number.isFinite(end)) add(row, row.removed_at, true, Math.max(end, Date.parse(row.accepted_at)));
  }
  for (const p of pieces) {
    if (!covered.has(p.id)) {
      add({ item_id: p.id, handle: p.author }, null, false, former.has(p.id) ? Infinity : -Infinity);
    }
  }
  steps.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  return {
    steps,
    duration: Math.min(40000, steps.length * 250),
    frame(position) {
      const installed = new Map();
      for (const step of steps.slice(0, position)) {
        if (!step.remove) installed.set(step.id, step.row);
        else if (installed.get(step.id) === step.row) installed.delete(step.id);
      }
      const visible = new Map();
      for (const [id, row] of installed) {
        const piece = !row.removed_at && current.get(id);
        visible.set(id, {
          state: piece ? 'built' : 'historical',
          piece,
          handle: handle(row.handle) || handle(piece?.author),
        });
      }
      if (position >= steps.length) {
        for (const id of visible.keys()) if (!current.has(id)) visible.delete(id);
        for (const [id, piece] of current) {
          visible.set(id, { state: 'built', piece, handle: visible.get(id)?.handle || handle(piece.author) });
        }
      }
      return visible;
    },
  };
}
