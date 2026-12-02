import { countLine, readBoard } from './count-line.js';
import { COUNT_WORDS, PROJECT, SEED_IDS } from './count-words.js';
import { assemble, CORE_SIZE, createMatch, offsetsFor } from './vm.js';
import { BENCHMARKS } from './benchmarks.js';

import { claimUrl, statusText } from './world.js';

const get = (id) => document.getElementById(id);
const canvas = get('memory-map');
const ctx = canvas.getContext('2d');
const controls = Object.fromEntries(['play', 'step', 'restart', 'opponent', 'offset', 'first'].map((id) => [id, get(id)]));
const benchmarkEntries = Object.entries(BENCHMARKS).map(([id, entry]) => ({ ...entry, id, kind: 'Benchmark', code: assemble(entry.program) }));
const unit = (count) => count === 1 ? 'process' : 'processes';
const byline = (author) => author === 'unknown' ? 'Author unavailable' : `By ${author}`;
const colors = ['#465461', '#ffc16e', '#91deef'];
const replayLinks = new Map();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let rim = new Map();
let historyCount = null;
export function drawBaysOnRing(states, count) {
  rim = states;
  historyCount = count;
  get('turn').textContent = count ?? String(match?.turns ?? 0).padStart(4, '0');
  drawMap();
}
let roster = [];
let studies = [];
let openSlots = [];
let publishedSignature;
let statusAt = () => ({ state: 'open' });
const slotControls = new Map();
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
    ctx.fillStyle = colors[historyCount === null ? match?.ownerAt(index) ?? 0 : 0];
    ctx.fillRect(-5.1, -3.2, 10.2, 6.4);
    ctx.restore();
  }
  // The outer bezel follows the numbered bay rack clockwise from twelve.
  for (const [id, status] of rim) {
    const n = Number(id.slice(1))-1;
    const a = n * 2*Math.PI/33 - Math.PI/2;
    ctx.strokeStyle = status.state === 'built' ? '#f6bb67' : status.state === 'claimed' ? '#f5edda'
      : ['open','vacant'].includes(status.state) ? '#65715d' : '#a6c6d5';
    ctx.lineWidth = ['open','vacant'].includes(status.state) ? 2 : 7;
    ctx.beginPath(); ctx.arc(256,256,249,a+.012,a+2*Math.PI/33-.012); ctx.stroke();
  }
  const next = historyCount === null ? match?.nextAddresses() ?? [] : [];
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
  // Give each opening instruction time on screen before batching longer matches.
  const opening = match.turns < 16;
  const interval = opening ? 850 : reducedMotion.matches ? 250 : 90;
  if (now - lastBatch >= interval) {
    lastBatch = now;
    const batch = opening || reducedMotion.matches ? 1 : 6;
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

function openingNote(entry) {
  const rival = benchmarkEntries.find(benchmark => benchmark.id === entry.stats.benchmarks[0].id);
  const sample = createMatch(entry.code, rival.code, { offset: 64, first: 0 });
  const destinations = new Set();
  let firstWrite;
  while (!sample.outcome && sample.turns < 128) {
    const turn = sample.step();
    if (turn.side === 0 && turn.written !== null) {
      destinations.add(turn.written);
      firstWrite ??= turn;
    }
  }
  const action = firstWrite
    ? `Its first write came from ${firstWrite.opcode} at cell ${firstWrite.pc}, landing on cell ${firstWrite.written}. It wrote to ${destinations.size} distinct ${destinations.size === 1 ? 'cell' : 'cells'} in the opening ${sample.turns} turns.`
    : `Its processes made no writes during the opening ${sample.turns} turns.`;
  return `${entry.title} opens against ${rival.title} at cell 64, with the first move. ${action}`;
}

function showQualification(entry) {
  const { stats } = entry;
  const plate = get('qualification-plate');
  plate.src = entry.preview ?? `thumbs/${entry.id}.svg`;
  plate.alt = `Opening write pattern for ${entry.title}`;
  get('opening-note').textContent = openingNote(entry);
  get('qualification').textContent = `${stats.wins} wins in ${stats.matches} matches. The bay required ${entry.min_wins}.`;
  if (stats.quality) {
    const { sites, ops, reach } = stats.quality;
    get('qualification').textContent += ` Across the series, ${sites} working source cells ran ${ops} opcodes and wrote ${reach} distinct addresses outside the program.`;
  }
  get('scorecard').replaceChildren(...stats.benchmarks.map((score) => element(
    'li', '', `${BENCHMARKS[score.id].title} · ${score.wins} wins · ${score.draws} draws · ${score.losses} losses`,
  )));
}

function activateReplay() {
  const linked = [...studies, ...roster].find(({ id }) => location.hash === `#${id}`);
  const featured = roster.find(entry => entry.tier === 'showcase') ?? studies.find(study => study.tier === 'showcase') ?? roster[0] ?? studies[0];
  const retained = [...studies, ...roster].find(p => p.id === selected?.id);
  const entry = linked ?? (location.hash && retained ? retained : featured);
  if (entry === selected) return;
  selected = entry;
  for (const [id, link] of replayLinks) {
    if (id === entry.id) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
  const teaching = studies.includes(entry);
  const rival = teaching ? undefined : roster.find(other => other.id !== entry.id);
  controls.opponent.value = rival?.id ?? entry.stats.benchmarks[0].id;
  controls.offset.value = teaching ? '64' : '127';
  controls.first.value = '0';
  get('warrior-name').textContent = entry.title;
  get('bay-label').textContent = teaching ? `/ ${entry.tier} study` : `/ ${entry.id.toUpperCase()}`;
  get('manual-copy').hidden = true;
  get('copy-link').textContent = 'Copy link';
  get('byline').textContent = teaching ? `${entry.author} teaching edition · based on ${entry.sourceBay.toUpperCase()}` : byline(entry.author);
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

function focusMatch(event) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  get('match-heading').focus();
}

function buildStudies() {
  get('teaching-editions').hidden = !studies.length;
  const links = studies.map(study => {
    const item = element('li');
    const link = element('a', 'study-link');
    link.href = `#${study.id}`;
    replayLinks.set(study.id, link);
    link.append(
      element('span', 'eyebrow', study.tier),
      element('strong', '', study.title),
      element('span', 'study-score', `${study.stats.wins}/${study.stats.matches} wins`),
    );
    link.addEventListener('click', focusMatch);
    item.append(link);
    return item;
  });
  get('study-list').replaceChildren(...links);
}

function buildRoster() {
  const entries = roster.map((entry) => {
    const { id, title, author, stats } = entry;
    const link = element('a', 'roster-card');
    link.href = `#${id}`;
    replayLinks.set(id, link);
    const plate = element('img', 'roster-plate');
    plate.src = entry.preview ?? `thumbs/${id}.svg`;
    plate.alt = `Opening write pattern for ${title}`;
    plate.loading = 'lazy';
    const admission = entry.archived ? 'original rules' : entry.tier;
    link.append(
      plate, element('span', 'bay-id', `Bay ${id.slice(1)}${admission ? ' / ' + admission : ''}`),
      element('strong', 'roster-title', title),
      element('span', 'roster-author', byline(author)),
      element('span', 'roster-score', `${stats.wins}/${stats.matches} wins · ${stats.instructions} instructions`),
    );
    link.addEventListener('click', focusMatch);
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

function renderSlots() {
  const tier = get('slot-tier').value;
  const matches = openSlots.filter(item => !tier || item.detail.tier === tier);
  get('no-slots').hidden = matches.length > 0;
  slotControls.clear();
  const cards = matches.map(({ item_id, title, detail }) => {
    const card = element('li', 'slot-card');
    const image = element('img', 'slot-plate');
    image.src = detail.preview;
    image.alt = `Arena study for bay ${item_id.toUpperCase()}`;
    image.loading = 'lazy';
    const body = element('div', 'slot-body');
    const requirements = element('details');
    const needs = element('ul');
    needs.replaceChildren(...detail.needs.map(need => element('li', '', need)));
    requirements.append(element('summary', '', 'Bay requirements'), needs, element('p', '', detail.effort.why));
    const join = element('a', 'slot-link', 'Claim this spot');
    join.href = claimUrl(item_id);
    const label = element('p', 'bay-status');
    const how = element('p', 'slot-summary', 'How it works · Reserve this bay on the board and give the instructions to your agent.');
    slotControls.set(item_id, { card, join, label, how });
    body.append(
      element('span', 'bay-id', `${item_id.toUpperCase()} / ${detail.tier}`),
      element('h3', '', title),
      element('p', 'slot-summary', detail.summary),
      element('p', 'slot-effort', `${detail.effort.minutes} min · ${detail.effort.model} effort`),
      label, requirements, how, join,
    );
    card.append(image, body);
    return card;
  });
  get('slot-list').replaceChildren(...cards);
  syncSlotStates();
}

function syncSlotStates() {
  let available = 0;
  for (const [id, { card, join, label, how }] of slotControls) {
    const status = statusAt(id);
    const occupied = status.state !== 'open';
    if (!occupied) available++;
    const message = occupied ? statusText(status) : '';
    if (label.textContent !== message) label.textContent = message;
    card.setAttribute('data-state', status.state);
    how.hidden = join.hidden = occupied;
  }
  const busy = slotControls.size - available;
  const count = available + ' open' + (busy ? ' · ' + busy + ' in progress' : '');
  if (get('slot-count').textContent !== count) get('slot-count').textContent = count;
}

export async function readCatalogue() {
  const response = await fetch('./warriors/index.json', {cache:'no-cache', credentials:'omit', signal:AbortSignal.timeout(8000)});
  if (!response.ok) throw Error('Roster unavailable');
  const data = await response.json();
  if (data.version !== 1 || !Array.isArray(data.warriors) || data.warriors.length > 33 || !Array.isArray(data.openSlots)) throw Error('Invalid roster');
  return data;
}

let countIds = null, countBoard = null;
function paintCount() {
  const line = get('count-line');
  if (!line || !countIds) return;
  const text = countLine(countIds, countBoard, COUNT_WORDS, SEED_IDS, PROJECT).text;
  if (line.textContent !== text) line.textContent = text;
}
async function refreshCount() {
  const board = await readBoard(PROJECT);
  if (board) countBoard = board;
  paintCount();
}

export function showCatalogue(data, lookup = statusAt) {
  statusAt = lookup;
  countIds = data.warriors.map(entry => entry.id);
  paintCount();
  const signature = JSON.stringify(data);
  if (signature === publishedSignature) { syncSlotStates(); return; }
  const prepare = entry => ({ ...entry, code:assemble(entry.program) });
  const nextRoster = data.warriors.map(prepare).sort((a,b) => Number(b.tier === 'showcase') - Number(a.tier === 'showcase'));
  const nextStudies = (data.studies ?? []).map(prepare);
  const saved = { entry:selected, rival:opponent };
  roster = nextRoster;
  studies = nextStudies;
  openSlots = data.openSlots;
  replayLinks.clear();
  buildStudies();
  buildRoster();
  renderSlots();
  get('retry').hidden = true;
  const empty = !roster.length && !studies.length;
  get('load-panel').hidden = !empty;
  get('instrument').hidden = get('match-details').hidden = empty;
  if (empty) {
    stop();
    selected = match = undefined;
    get('load-status').textContent = 'Waiting for the first program. Once an entry passes its checks, its replay and program card will appear here.';
  } else {
    const benchmarks = element('optgroup');
    benchmarks.label = 'Benchmarks';
    benchmarks.replaceChildren(...benchmarkEntries.map(entry => option(entry.id, entry.title)));
    const warriors = element('optgroup');
    warriors.label = 'Roster warriors';
    warriors.replaceChildren(...roster.map(entry => option(entry.id, entry.title)));
    controls.opponent.replaceChildren(benchmarks, warriors);
    if (!saved.entry) controls.offset.replaceChildren(...offsetsFor(16).map(offset => option(offset,String(offset))));
    const retained = [...studies,...roster].find(p => p.id === saved.entry?.id);
    const rival = [...benchmarkEntries,...roster].find(p => p.id === saved.rival?.id);
    if (retained && rival && retained.program === saved.entry.program && rival.program === saved.rival.program) {
      selected = retained;
      opponent = rival;
      controls.opponent.value = rival.id;
      if (!studies.includes(retained)) get('byline').textContent = byline(retained.author);
      get('warrior-name').textContent = retained.title;
      get('opponent-name').textContent = rival.title;
      get('opponent-kind').textContent = rival.kind ?? byline(rival.author);
      replayLinks.get(selected.id)?.setAttribute('aria-current','true');
    } else {
      activateReplay();
      if (!saved.entry && !location.hash && !reducedMotion.matches && !document.hidden && !new URLSearchParams(location.search).has('replay') && typeof requestAnimationFrame === 'function') play();
    }
    for (const control of Object.values(controls)) control.disabled = false;
    controls.step.disabled = match.outcome !== null;
  }
  publishedSignature = signature;
}

export function pauseMatch() {
  stop();
  if (match) render();
}

export function loadFailed() {
  get('retry').hidden = false;
  get('load-status').textContent = 'The roster could not be loaded. Reload to try again.';
}

function bindPlayer() {
  get('slot-tier').addEventListener('change', renderSlots);
  get('retry').addEventListener('click', () => location.reload());
  controls.play.addEventListener('click', play);
  get('copy-link').addEventListener('click', () => copyLink(selected, get('copy-link')));
  controls.step.addEventListener('click', () => {
    stop();
    lastStep = match.step();
    render(true);
  });
  controls.restart.addEventListener('click', () => reset());
  for (const control of [controls.opponent, controls.offset, controls.first]) control.addEventListener('change', () => reset());
  window.addEventListener('hashchange', activateReplay);
  const pause = pauseMatch;
  reducedMotion.addEventListener?.('change', () => { if (reducedMotion.matches) pause(); });
  document.addEventListener?.('visibilitychange', () => { if (document.hidden) pause(); });
}

if (typeof ResizeObserver === 'function') new ResizeObserver(drawMap).observe(canvas);
else window.addEventListener('resize', drawMap);
drawMap();
bindPlayer();
export const firstPublication = readCatalogue().then(data => { showCatalogue(data); return data; }).catch(() => { loadFailed(); return null; });
// The count line reads the desk only on the published page, never under a local test harness.
if (globalThis.location?.protocol?.startsWith('http') && !globalThis.process?.versions?.node) {
  void refreshCount();
  const timer = setInterval(() => { if (!document.hidden) void refreshCount(); }, 60000);
  timer?.unref?.();
}
