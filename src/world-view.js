import briefs from './bay-cards.json' with { type: 'json' };
import {
  ArenaWorld,
  bayId,
  claimUrl,
  deskRead,
  makeReplay,
  project,
  statusText,
  watchWorld,
} from './world.js';
import {
  drawBaysOnRing,
  firstPublication,
  loadFailed,
  pauseMatch,
  readCatalogue,
  showCatalogue,
} from './main.js';
import { visitors } from './visitors.js';

const $ = (id) => document.getElementById(id);
const world = new ArenaWorld();
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const buttons = new Map();
const scope = document.querySelector('.scope');
const scopeHome = scope.parentElement;
const counter = scope.querySelector('.counter');
const scopeState = $('scope-state');
const ring = $('memory-map');
const ringDescription = ring.getAttribute('aria-describedby');
function ringBay(event) {
  const r = ring.getBoundingClientRect();
  const x = (event.clientX - r.left) / r.width - .5, y = (event.clientY - r.top) / r.height - .5;
  if (Math.hypot(x, y) < .454 || Math.hypot(x, y) > .5) return;
  const angle = (Math.atan2(y, x) + 2.5 * Math.PI) % (2 * Math.PI);
  return 'w' + String(1 + Math.floor(angle * 33 / (2 * Math.PI))).padStart(3, '0');
}
ring.onclick = (e) => {
  const id = ringBay(e);
  if (id && buttons.has(id)) inspect(id, true);
};
ring.onpointermove = (e) => {
  const id = ringBay(e);
  if (id && buttons.has(id)) {
    focusLabel(id);
    shareBayPoint(buttons.get(id));
  }
};
function focusLabel(id) {
  setText($('bay-focus'), buttons.get(id)?.title || '');
}
function shareBayPoint(button) {
  const r = button.getBoundingClientRect();
  moveTo(r.left + r.width / 2, r.top + r.height / 2, button.dataset.bay);
}
const rack = $('bay-rack'), scrub = $('history-step'), play = $('history-play');
const utc = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' });
let selected, active = false, playback, position = 0, frame, timeline, timer, cycle = 0;
let first = firstPublication, closed = false, playing, previousStates = new Map(), visitorPreference;
let presenceOn = false, presenceVersion = 0, replayVersion = 0, lastFragment, previousLabels = new Map();

const presence = visitors({
  change(peers, count) {
    $('people-count').textContent = count ? count + (count === 1 ? ' person here' : ' people here') : '';
    $('visitor-marks').replaceChildren(...peers.map((p) => {
      const marker = document.createElement('i');
      marker.style.left = 100 * p.x + '%';
      marker.style.top = 100 * p.y + '%';
      marker.title = p.handle;
      return marker;
    }));
  },
});
function syncPresence() {
  const wanted = visitorPreference ?? !reduced.matches;
  $('people').setAttribute('aria-pressed', String(wanted));
  $('people').textContent = wanted ? 'Hide visitors' : 'Show visitors';
  const next = wanted && !closed && !document.hidden && !active && !!world.index;
  if (next === presenceOn) return;
  presenceOn = next;
  const turn = ++presenceVersion;
  void presence.enable(next).then((joined) => {
    if (turn === presenceVersion && next && !joined && presenceOn && !active && !document.hidden) {
      visitorPreference = false;
      syncPresence();
    }
  });
}
$('people').onclick = () => {
  visitorPreference = !(visitorPreference ?? !reduced.matches);
  syncPresence();
};
function moveTo(x, y, slot) {
  if (!presenceOn) return;
  const r = rack.getBoundingClientRect();
  if (r.width && r.height) presence.move({ x: (x - r.left) / r.width, y: (y - r.top) / r.height, slot });
}
rack.onpointermove = (e) => moveTo(e.clientX, e.clientY, e.target.closest('button')?.dataset.bay);
rack.addEventListener('focusin', (e) => {
  focusLabel(e.target.dataset.bay);
  shareBayPoint(e.target);
});

function setText(el, value) {
  if (el.textContent !== value) el.textContent = value;
}
function status(id) {
  // At the final frame show the same bay markings as live.
  if (active && (!playback || position < playback.steps.length)) return frame?.get(id) ?? { state: 'vacant' };
  return world.status(id);
}
function label(s) {
  return s.state === 'vacant' ? 'Empty' : statusText(s);
}
function slot(id) {
  const published = world.index?.openSlots.find((s) => s.item_id === id);
  if (published || !world.removed.has(id)) return published;
  const brief = briefs[id];
  if (!brief) return;
  // The old slot thumbnail can still depict the retired program.
  return {
    title: brief.title,
    detail: {
      tier: brief.tier,
      effort: { minutes: brief.minutes },
      summary: brief.summary,
      preview: './src/arena-plate.jpg',
    },
  };
}

function inspect(id, focus) {
  selected = id;
  const s = status(id), brief = slot(id);
  if (s.piece && focus && !active) {
    $('bay-detail').hidden = true;
    location.hash = id;
    $('match-heading').focus();
    return;
  }
  const detail = $('bay-detail'), title = s.piece?.title || brief?.title || 'Arena bay';
  detail.hidden = false;
  setText($('bay-title'), id.toUpperCase() + ' · ' + title);
  const canClaim = !active && s.state === 'open' && !!brief;
  const meta = [label(s)];
  if (brief && !active) meta.push(brief.detail.tier, brief.detail.effort.minutes + ' min');
  setText($('bay-meta'), meta.join(' · '));
  setText($('bay-description'), active ? '' : brief?.detail.summary || '');
  const picture = $('bay-picture');
  const src = s.piece?.preview || (!active && brief?.detail.preview);
  picture.hidden = !src;
  if (src && picture.getAttribute('src') !== src) picture.src = src;
  $('bay-claim').hidden = $('bay-how').hidden = !canClaim;
  if (canClaim) $('bay-claim').href = claimUrl(id);
  else $('bay-claim').removeAttribute('href');
  if (focus) $('bay-title').focus();
}
function drawBays() {
  if (!world.index) return;
  const ids = new Set([
    ...world.index.openSlots.map((s) => s.item_id),
    ...world.index.warriors.map((w) => w.id),
    ...(frame?.keys() ?? []),
  ]);
  for (const id of [...ids].filter((id) => bayId.test(id)).sort()) {
    let button = buttons.get(id);
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.dataset.bay = id;
      const n = Number(id.slice(1)) - 1;
      button.setAttribute('aria-controls', 'bay-detail');
      button.style.gridArea = (1 + Math.floor(n / 6)) + ' / ' + (1 + n % 6);
      const img = document.createElement('img');
      img.alt = '';
      img.hidden = true;
      button.append(img, document.createTextNode(id.toUpperCase()));
      button.onclick = () => inspect(id, true);
      button.onpointerenter = () => focusLabel(id);
      buttons.set(id, button);
      rack.append(button);
    }
    const s = status(id);
    const description = [id.toUpperCase(), s.piece?.title ?? slot(id)?.title, label(s)].filter(Boolean).join(
      ' · ',
    );
    button.setAttribute('aria-label', description);
    button.title = description;
    if (!active && previousStates.has(id) && previousStates.get(id) !== 'built' && s.state === 'built') {
      button.classList.remove('arrived');
      void button.offsetWidth;
      button.classList.add('arrived');
    }
    button.dataset.state = s.state;
    button.setAttribute('aria-controls', s.piece && !active ? 'instrument' : 'bay-detail');
    const image = button.firstElementChild;
    image.hidden = !s.piece;
    if (s.piece) {
      const url = s.piece.preview ?? 'thumbs/' + id + '.svg';
      if (image.getAttribute('src') !== url) image.src = url;
    }
  }
  for (const [id, button] of buttons) {
    if (!ids.has(id)) {
      button.remove();
      buttons.delete(id);
    }
  }
  drawBaysOnRing(
    new Map([...buttons.keys()].map((id) => [id, status(id)])),
    active ? frame?.size ?? 0 : null,
  );
  if (buttons.has(document.activeElement?.dataset?.bay)) focusLabel(document.activeElement.dataset.bay);
  if (selected && !$('bay-detail').hidden) inspect(selected, false);
}

function relative(at) {
  const age = Math.max(0, (Date.now() - Date.parse(at)) / 1000);
  if (!Number.isFinite(age)) return 'Date unrecorded';
  if (age < 60) return 'Just now';
  if (age < 3600) return Math.floor(age / 60) + 'm ago';
  if (age < 86400) return Math.floor(age / 3600) + 'h ago';
  return Math.floor(age / 86400) + 'd ago';
}
function syncStrip() {
  const states = new Map(), labels = new Map(), live = [], arrivals = [], changed = [];
  for (const id of buttons.keys()) {
    const s = world.status(id);
    states.set(id, s.state);
    const text = [id.toUpperCase(), s.piece?.title || slot(id)?.title, label(s)].filter(Boolean).join(' · ');
    if (s.state === 'built') arrivals.push({ text, at: s.at });
    else if (s.state !== 'open') live.push({ text, at: s.at });
    labels.set(id, text);
    // A bay that reopens after a removal is not announced; only arrivals and work in progress are.
    if (previousLabels.size && previousLabels.get(id) !== text && s.state !== 'open') changed.push(text);
  }
  const lines = live.concat(
    arrivals.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)).slice(0, 5),
  )
    .map((row) => row.text + ' · ' + relative(row.at));
  if (!lines.length) lines.push('No activity yet.');
  const list = $('happenings');
  if (list.textContent !== lines.join('')) {
    list.replaceChildren(...lines.map((text) => {
      const li = document.createElement('li');
      li.textContent = text;
      return li;
    }));
  }
  if (changed.length) setText($('world-announcement'), changed.join('. '));
  previousStates = states;
  previousLabels = labels;
}

function update() {
  if (!world.index || active) return;
  const warriors = world.built().map((p) => {
    const credit = world.status(p.id).handle;
    return credit && credit !== p.author ? { ...p, author: credit } : p;
  });
  showCatalogue({ ...world.index, warriors }, (id) => world.status(id));
  drawBays();
  syncStrip();
  syncPresence();
  followFragment();
}
function followFragment() {
  if (active || !world.index || lastFragment === location.hash) return;
  lastFragment = location.hash;
  const id = lastFragment.slice(1);
  if (buttons.has(id) && !world.status(id).piece) inspect(id, true);
}

const poll = watchWorld(world, {
  readIndex: async () => {
    if (!first) return readCatalogue();
    const pending = first;
    first = null;
    const data = await pending;
    if (!data) throw Error('Roster unavailable');
    return data;
  },
  update,
  failed: loadFailed,
});
function schedule(immediate) {
  const turn = ++cycle;
  clearTimeout(timer);
  poll.cancel();
  if (closed || document.hidden || active) return;
  const tick = async () => {
    const start = Date.now();
    await poll.refresh();
    if (turn === cycle) timer = setTimeout(tick, Math.max(0, 15000 - (Date.now() - start)));
  };
  if (immediate) void tick();
}

function pause() {
  cancelAnimationFrame(playing);
  playing = null;
  play.textContent = playback && position === playback.steps.length ? 'Play again' : 'Play';
}
function seek(n) {
  position = n;
  scrub.value = n;
  scopeState.textContent = 'Bay history';
  frame = playback.frame(n);
  const last = playback.steps[n - 1];
  const date = last?.at
    ? utc.format(new Date(last.at)) + ' UTC'
    : n
    ? 'Date unrecorded'
    : 'Before the first placement';
  const placed = last && frame.get(last.id);
  const action = last
    ? ' · ' + last.id.toUpperCase() +
      (placed?.handle ? ' placed by ' + placed.handle : ' placed')
    : '';
  const count = frame.size + (frame.size === 1 ? ' program' : ' programs');
  const caption = date + ' · ' + count + action + (n === playback.steps.length ? ' · Present day' : '');
  setText($('history-caption'), caption);
  scrub.setAttribute('aria-valuetext', caption);
  if (n === playback.steps.length) setText($('world-announcement'), caption);
  drawBays();
}
function start() {
  if (!playback?.steps.length) return;
  if (position === playback.steps.length) seek(0);
  let elapsed = position * playback.duration / playback.steps.length, stamp = performance.now();
  function tick(t) {
    elapsed += (t - stamp) * Number($('history-speed').value);
    stamp = t;
    const n = Math.min(
      playback.steps.length,
      Math.floor(elapsed * playback.steps.length / playback.duration),
    );
    if (n !== position) seek(n);
    if (n === playback.steps.length) pause();
    else playing = requestAnimationFrame(tick);
  }
  play.textContent = 'Pause';
  playing = requestAnimationFrame(tick);
}
play.onclick = () => playing != null ? pause() : start();
scrub.oninput = () => {
  seek(scrub.valueAsNumber);
  pause();
};

async function mode(next, focus = false) {
  if (active === next) return;
  const run = ++replayVersion;
  active = next;
  pause();
  playback = frame = null;
  position = 0;
  $('history-controls').hidden = !next;
  for (const id of ['history-link', 'live-notes', 'arena', 'roster', 'open-bays']) $(id).hidden = next;
  $('bay-detail').hidden = true;
  selected = null;
  setText($('bay-focus'), '');
  if (focus) $(next ? 'back-live' : 'history-link').focus();
  syncPresence();
  schedule(!next);
  if (!next) {
    scopeHome.prepend(scope);
    counter.firstElementChild.textContent = 'Turn';
    counter.lastElementChild.hidden = false;
    ring.setAttribute('aria-describedby', ringDescription);
    $('readout').hidden = false;
    pauseMatch();
    update();
    return;
  }
  pauseMatch();
  $('history-scope').append(scope);
  counter.firstElementChild.textContent = 'Programs';
  counter.lastElementChild.hidden = true;
  $('readout').hidden = true;
  scopeState.textContent = 'Bay history';
  ring.setAttribute('aria-describedby', 'history-caption');
  drawBays();
  scrub.disabled = play.disabled = true;
  setText($('history-caption'), 'Opening history…');
  timeline ??= deskRead('timeline').then((data) =>
    data.project === project && Array.isArray(data.items) ? data : null
  ).catch(() => null);
  // A direct replay link also needs a live snapshot for its final frame.
  const snapshot = !world.cursor ? deskRead('activity').catch(() => null) : null;
  const [history, initial, activity] = await Promise.all([timeline, firstPublication, snapshot]);
  if (run !== replayVersion) return;
  if (!world.index && initial) world.publish(initial);
  if (!world.index) {
    try {
      const index = await readCatalogue();
      if (run !== replayVersion) return;
      world.publish(index);
    } catch {
      setText($('history-caption'), 'The published roster is unavailable.');
      return;
    }
  }
  first = null;
  if (activity) {
    try {
      world.activity(activity);
    } catch {}
  }
  playback = makeReplay(world.built(), history?.items ?? []);
  $('history-source').textContent = !history
    ? 'Published order · dates unavailable'
    : history.truncated
    ? 'Partial history'
    : '';
  scrub.max = playback.steps.length;
  scrub.disabled = play.disabled = !playback.steps.length;
  seek(0);
  pause();
  if (!reduced.matches && !document.hidden) start();
}
function changeMode(next) {
  const url = new URL(location.href);
  if (next) url.searchParams.set('replay', '1');
  else url.searchParams.delete('replay');
  history.pushState(null, '', url);
  void mode(next, true);
}
$('history-link').onclick = (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  e.preventDefault();
  changeMode(true);
};
$('back-live').onclick = () => changeMode(false);
const route = () => mode(new URLSearchParams(location.search).get('replay') === '1');
window.addEventListener('popstate', route);
window.addEventListener('hashchange', followFragment);
reduced.addEventListener('change', () => {
  if (reduced.matches) {
    pause();
    visitorPreference = false;
  }
  syncPresence();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
  schedule(true);
  syncPresence();
});
window.addEventListener('pagehide', () => {
  closed = true;
  pause();
  schedule(false);
  syncPresence();
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) {
    closed = false;
    schedule(true);
    syncPresence();
  }
});
if (new URLSearchParams(location.search).get('replay') === '1') void route();
else {
  schedule(true);
  syncPresence();
}
