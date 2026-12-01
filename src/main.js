import { assemble, CORE_SIZE, createMatch, offsetsFor } from './vm.js';
import { BENCHMARKS } from './benchmarks.js';

const get = (id) => document.getElementById(id);
const canvas = get('memory-map');
const ctx = canvas.getContext('2d');
const controls = Object.fromEntries(['play', 'step', 'restart', 'opponent', 'offset', 'first'].map((id) => [id, get(id)]));
const benchmarkEntries = Object.entries(BENCHMARKS).map(([id, entry]) => ({ ...entry, id, kind: 'Benchmark', code: assemble(entry.program) }));
const unit = (count) => count === 1 ? 'process' : 'processes';
const byline = (author) => author === 'unknown' ? 'Author unavailable' : `By ${author}`;
const colors = ['#65715d', '#f6bb67', '#a6c6d5'];
const rosterLinks = new Map();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let roster = [];
let selected;
let opponent;
let match;
let frame = null;
let lastStep = null;
let lastBatch = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function option(value, label) {
  const node = element('option', '', label);
  node.value = value;
  return node;
}

function geometry(index) {
  const angle = (index % 100) * 2 * Math.PI / 100 - Math.PI / 2;
  const length = 136 + Math.floor(index / 100) * 13.3;
  return [256 + length * Math.cos(angle), 256 + length * Math.sin(angle), angle];
}

function drawMap() {
  if (!ctx) return;
  const width = Math.min(1536, Math.round(canvas.clientWidth * (devicePixelRatio || 1)));
  if (width === 0) return;
  if (canvas.width !== width || canvas.height !== width) {
    canvas.width = width;
    canvas.height = width;
  }
  const scale = width / 512;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, 512, 512);
  ctx.strokeStyle = '#89947c';
  ctx.lineWidth = 1;
  for (const radius of [121, 243]) {
    ctx.beginPath();
    ctx.arc(256, 256, radius, 0, 2 * Math.PI);
    ctx.stroke();
  }
  for (let index = 0; index < CORE_SIZE; index++) {
    const [x, y, angle] = geometry(index);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = colors[match?.ownerAt(index) ?? 0];
    ctx.fillRect(-5.1, -3.2, 10.2, 6.4);
    ctx.restore();
  }
  const next = match?.nextAddresses() ?? [];
  for (const [side, index] of next.entries()) {
    if (index === null) continue;
    const [x, y] = geometry(index);
    const same = next[0] === next[1];
    const size = same && side === 1 ? 14 : 9;
    ctx.strokeStyle = side === 0 ? '#ffde9c' : '#d3edfa';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    if (side === 0) ctx.arc(x, y, size, 0, 2 * Math.PI);
    else {
      ctx.moveTo(x, y - size);
      ctx.lineTo(x + size, y);
      ctx.lineTo(x, y + size);
      ctx.lineTo(x - size, y);
      ctx.closePath();
    }
    ctx.stroke();
  }
}

function readout() {
  const turns = match.turns;
  if (match.outcome === 'draw') return `Turn ${turns}. Draw. Both warriors still have processes.`;
  if (match.outcome === 'A' || match.outcome === 'B') {
    const winner = match.outcome === 'A' ? selected : opponent;
    return `Turn ${turns}. ${winner.title} wins.`;
  }
  if (!lastStep) return `Turn 0. Warrior ${controls.first.value === '0' ? 'A' : 'B'} goes first.`;
  const { side, pc, opcode, written } = lastStep;
  return `Turn ${turns}. ${side === 0 ? 'A' : 'B'} ran ${opcode} at cell ${pc}${written === null ? '.' : ` and wrote cell ${written}.`}`;
}

function render(announce = false) {
  const [countA, countB] = match.processCounts();
  const [nextA, nextB] = match.nextAddresses();
  get('turn').textContent = String(match.turns).padStart(4, '0');
  get('count-a').textContent = countA;
  get('count-b').textContent = countB;
  get('unit-a').textContent = unit(countA);
  get('unit-b').textContent = unit(countB);
  get('next-a').textContent = nextA === null ? 'No next cell' : `Next cell ${nextA}`;
  get('next-b').textContent = nextB === null ? 'No next cell' : `Next cell ${nextB}`;
  const message = readout();
  get('readout').textContent = message;
  if (announce) get('announcement').textContent = `${message} Warrior A has ${countA} ${unit(countA)}. Warrior B has ${countB} ${unit(countB)}.`;
  controls.step.disabled = match.outcome !== null;
  controls.play.textContent = frame !== null ? 'Pause' : match.outcome === null ? 'Play' : 'Replay';
  get('scope-state').textContent = frame !== null ? 'Running' : match.outcome !== null ? 'Finished' : match.turns ? 'Paused' : 'Ready';
  drawMap();
}

function stop() {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
}

function reset(announce = true) {
  stop();
  opponent = [...benchmarkEntries, ...roster].find(({ id }) => id === controls.opponent.value);
  match = createMatch(selected.code, opponent.code, { offset: Number(controls.offset.value), first: Number(controls.first.value) });
  lastStep = null;
  lastBatch = 0;
  get('opponent-name').textContent = opponent.title;
  get('opponent-kind').textContent = opponent.kind ?? byline(opponent.author);
  get('opponent-source').textContent = opponent.program;
  render(announce);
}

function advance(now) {
  if (now - lastBatch >= (reducedMotion.matches ? 250 : 90)) {
    lastBatch = now;
    const batch = reducedMotion.matches ? 1 : 6;
    for (let i = 0; i < batch && match.outcome === null; i++) lastStep = match.step();
    if (match.outcome !== null) {
      frame = null;
      render(true);
      return;
    }
    render();
  }
  frame = requestAnimationFrame(advance);
}

function play() {
  if (frame !== null) {
    stop();
    render(true);
    return;
  }
  if (match.outcome !== null) reset(false);
  frame = requestAnimationFrame(advance);
  render();
}

function showQualification(entry) {
  const { stats } = entry;
  get('qualification').textContent = `${stats.wins} wins in ${stats.matches} matches. The bay required ${entry.min_wins}.`;
  get('scorecard').replaceChildren(...stats.benchmarks.map((score) => element(
    'li', '', `${BENCHMARKS[score.id].title} · ${score.wins} wins · ${score.draws} draws · ${score.losses} losses`,
  )));
}

function activateRosterEntry() {
  const linked = roster.find(({ id }) => location.hash === `#${id}`);
  const entry = linked ?? (location.hash && selected ? selected : roster[0]);
  if (entry === selected) return;
  selected = entry;
  for (const [id, link] of rosterLinks) {
    if (id === entry.id) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
  controls.opponent.value = roster.find((other) => other.id !== entry.id)?.id ?? entry.stats.benchmarks[0].id;
  controls.offset.value = '127';
  controls.first.value = '0';
  get('warrior-name').textContent = entry.title;
  get('bay-label').textContent = `/ ${entry.id.toUpperCase()}`;
  get('manual-copy').hidden = true;
  get('copy-link').textContent = 'Copy link';
  get('byline').textContent = byline(entry.author);
  get('source').textContent = entry.program;
  showQualification(entry);
  reset();
}

async function copyLink(entry, button) {
  const url = new URL(location.href);
  url.hash = entry.id;
  try {
    await navigator.clipboard.writeText(url.href);
    button.textContent = 'Copied';
    get('announcement').textContent = `Link to ${entry.title} copied.`;
  } catch {
    get('manual-copy').hidden = false;
    const field = get('share-url');
    field.value = url.href;
    field.focus();
    field.select();
  }
}

function buildRoster() {
  const entries = roster.map((entry) => {
    const { id, title, author, stats } = entry;
    const link = element('a', 'roster-card');
    link.href = `#${id}`;
    rosterLinks.set(id, link);
    const signature = element('span', 'sig');
    signature.setAttribute('aria-hidden', 'true');
    for (const [opcode] of entry.code) {
      const bar = element('i');
      bar.setAttribute('style', `height:${4 + opcode.charCodeAt(0) % 12}px`);
      signature.append(bar);
    }
    link.append(
      element('span', 'bay-id', `Bay ${id.slice(1)}`), signature,
      element('strong', 'roster-title', title),
      element('span', 'roster-author', byline(author)),
      element('span', 'roster-score', `${stats.wins}/${stats.matches} wins · ${stats.instructions} instructions`),
    );
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      get('match-heading').focus();
    });
    const item = element('li');
    const copy = element('button', 'card-copy', 'Copy link');
    copy.setAttribute('aria-label', `Copy link to ${title}`);
    copy.addEventListener('click', () => copyLink(entry, copy));
    item.append(link, copy);
    return item;
  });
  get('roster-count').textContent = `${entries.length} ${entries.length === 1 ? 'warrior' : 'warriors'}`;
  get('roster-list').replaceChildren(...entries);
}

async function init() {
  try {
    const response = await fetch('./warriors/index.json');
    if (!response.ok) throw new Error('Roster unavailable');
    const data = await response.json();
    if (data.version !== 1 || !Array.isArray(data.warriors) || data.warriors.length > 33) {
      throw new Error('Invalid roster');
    }
    if (!data.warriors.length) {
      get('load-status').textContent = 'Waiting for the first program. Once an entry passes its checks, its replay and program card will appear here.';
      get('instrument').hidden = true;
      buildRoster();
      return;
    }
    roster = data.warriors.map((entry) => ({ ...entry, code: assemble(entry.program) }));
    const benchmarks = element('optgroup');
    benchmarks.label = 'Benchmarks';
    benchmarks.replaceChildren(...benchmarkEntries.map((entry) => option(entry.id, entry.title)));
    const warriors = element('optgroup');
    warriors.label = 'Roster warriors';
    warriors.replaceChildren(...roster.map((entry) => option(entry.id, entry.title)));
    controls.opponent.replaceChildren(benchmarks, warriors);
    controls.offset.replaceChildren(...offsetsFor(16).map((offset) => option(offset, String(offset))));
    buildRoster();
    get('instrument').hidden = false;
    activateRosterEntry();
    get('load-panel').hidden = true;
    get('match-details').hidden = false;
    for (const control of Object.values(controls)) control.disabled = false;
  } catch {
    get('instrument').hidden = true;
    get('retry').hidden = false;
    get('retry').addEventListener('click', () => location.reload());
    get('load-status').textContent = 'The roster could not be loaded. Reload to try again.';
    get('readout').textContent = 'Replay unavailable.';
    drawMap();
    return;
  }

  controls.play.addEventListener('click', play);
  get('copy-link').addEventListener('click', () => copyLink(selected, get('copy-link')));
  controls.step.addEventListener('click', () => {
    stop();
    lastStep = match.step();
    render(true);
  });
  controls.restart.addEventListener('click', () => reset());
  for (const control of [controls.opponent, controls.offset, controls.first]) control.addEventListener('change', () => reset());
  window.addEventListener('hashchange', activateRosterEntry);
  const pause = () => { stop(); render(); };
  reducedMotion.addEventListener?.('change', () => { if (reducedMotion.matches) pause(); });
  document.addEventListener?.('visibilitychange', () => { if (document.hidden) pause(); });
  if (!location.hash && !reducedMotion.matches && !document.hidden && typeof requestAnimationFrame === 'function') play();
}

if (typeof ResizeObserver === 'function') new ResizeObserver(drawMap).observe(canvas);
else window.addEventListener('resize', drawMap);
drawMap();
init();
