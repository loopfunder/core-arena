// The same assembler and simulator drive the public replay and these engraved memory maps.
import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assemble, CORE_SIZE, createMatch, offsetsFor } from '../src/vm.js';
import { BENCHMARKS } from '../src/benchmarks.js';

const rootDir = fileURLToPath(new URL('../', import.meta.url));
const gold = '#ffd18c', blue = '#99d5df', ink = '#eaf0da', grid = '#526c65';
const benchmarkCode = Object.fromEntries(Object.entries(BENCHMARKS).map(([id, b]) => [id, assemble(b.program)]));
const xml = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function point(addr, r) {
  const t = addr / CORE_SIZE * Math.PI * 2 - Math.PI / 2;
  return [56 + r * Math.cos(t), 60 + r * Math.sin(t)].map(n => n.toFixed(1));
}
function line(from, to) {
  return 'M' + from.join(' ') + 'L' + to.join(' ');
}
function path(d, color, width, extra = '') {
  return '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="' + width + '" ' + extra + '/>';
}
function caption(x, y, s, size, color = ink) {
  return '<text x="' + x + '" y="' + y + '" font-size="' + size + '" fill="' + color + '">' + xml(s) + '</text>';
}
function circle(r, extra = '') {
  return '<circle cx="56" cy="60" r="' + r + '" fill="none" stroke="' + grid + '" ' + extra + '/>';
}
function card(title, description, body) {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="212" height="122" viewBox="0 0 212 122" role="img"><title>' + xml(title) + '</title><desc>' + xml(description) +
    '</desc><rect width="212" height="122" rx="9" fill="#162c29"/><g font-family="monospace">' +
    circle(43) + circle(37) +
    path(Array.from({ length: 32 }, (_, i) => line(point(25*i, 44), point(25*i, i%4 === 0 ? 49 : 46))).join(''), grid, 1) +
    body + '</g></svg>\n';
}

// Each illuminated tick covers ten cells. Only actual write destinations illuminate it.
function ticks(addresses, r, color) {
  const bins = [...new Set([...addresses].map(a => Math.floor(a / 10)))];
  return path(bins.map(bin => line(point(bin * 10 + 5, r - 2.5), point(bin * 10 + 5, r + 2.5))).join(''), color, 2.3);
}
function opening(a, b, offset) {
  const match = createMatch(a, b, { offset });
  const writes = [new Map(), new Map()];
  while (!match.outcome && match.turns < 192) {
    const { pc, written, side } = match.step();
    if (written !== null && !writes[side].has(written)) writes[side].set(written, pc);
  }
  return { writes, turns: match.turns };
}

function tracePlate(item, warrior) {
  const program = assemble(warrior.program);
  // Use the richest opening across the assigned starts against the first benchmark.
  const benchmark = item.spec.benchmarks[0];
  let best;
  for (const offset of offsetsFor(item.spec.positions)) {
    const trial = opening(program, benchmarkCode[benchmark], offset);
    if (!best || trial.writes[0].size > best.writes[0].size) best = { ...trial, offset };
  }
  const [a, b] = best.writes;
  const chords = [...a].slice(0, 12).map(([dest, pc]) => line(point(pc, 34), point(dest, 34))).join('');
  const desc = 'Opening against ' + BENCHMARKS[benchmark].title + ' at cell ' + best.offset + ', ' + best.turns +
    ' turns. Gold outer ticks mark writes by the entrant and blue inner ticks mark opponent writes. Lines join the first twelve distinct destinations to the instructions that wrote them.';
  return card(warrior.title, desc, path(chords, gold, 1, 'opacity=".67"') + ticks(a.keys(), 41, gold) + ticks(b.keys(), 35, blue) +
    caption(114, 28, item.item_id.toUpperCase(), 17, gold) + caption(114, 49, 'OPENING', 12) +
    caption(114, 70, 'T' + best.turns, 15) + caption(114, 89, 'vs ' + benchmark, 12, blue) +
    caption(114, 106, '@ ' + best.offset, 12, blue));
}

const idle = assemble('JMP 0');
function slotPlate(item) {
  const { benchmarks, positions, min_wins } = item.spec;
  const offsets = offsetsFor(positions);
  const starts = offsets.map(n => line(point(n, 28), point(n, 41))).join('');
  let lanes = '';
  for (const [i, id] of benchmarks.entries()) {
    const { writes } = opening(idle, benchmarkCode[id], offsets[0]);
    lanes += ticks(writes[1].keys(), 22 - i * 7, blue);
  }
  const count = positions * 2 * benchmarks.length;
  const desc = 'Bay ' + item.item_id + ', ' + item.detail.tier + '. Dashed rays mark each prescribed opponent start. Inner bands show writes in the first 192 turns from cell 64 against a parked process, outer to inner: ' + benchmarks.map(id => BENCHMARKS[id].title).join(', ') + '.';
  return card(item.item_id + ' commissioning study', desc, circle(26, 'stroke-dasharray="2 3"') +
    path(starts, gold, 2, 'stroke-dasharray="3 2"') + lanes +
    caption(111, 25, item.item_id.toUpperCase(), 16, gold) + caption(111, 44, item.detail.tier.toUpperCase(), 12) +
    caption(111, 65, min_wins + '/' + count + ' wins', 12, gold) +
    benchmarks.map((id, i) => caption(111, 82 + 14 * i, id, 12, blue)).join(''));
}

function optionalProgram(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export function makeThumbs(root = rootDir, { check = false } = {}) {
  const dir = join(root, 'thumbs');
  if (!check) mkdirSync(dir, { recursive: true });
  const expected = new Set();
  const store = (name, svg) => {
    if (Buffer.byteLength(svg) >= 20000) throw new Error('thumbnail exceeds 20 KB: ' + name);
    expected.add(name);
    const file = join(dir, name);
    let before;
    try { before = readFileSync(file, 'utf8'); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    if (before === svg) return;
    if (check) throw new Error('thumbnail out of date: ' + name);
    writeFileSync(file, svg);
  };
  const itemsDir = join(root, 'desk/items');
  for (const name of readdirSync(itemsDir).sort()) {
    if (!/^w\d{3}\.json$/.test(name)) continue;
    const item = JSON.parse(readFileSync(join(itemsDir, name)));
    const id = name.slice(0, -5);
    if (item.item_id !== id) throw new Error('item id differs from ' + name);
    const teaching = optionalProgram(join(root, 'docs/seeds', name));
    if (teaching) store('study-' + id + '.svg', tracePlate(item, teaching));
    const warrior = optionalProgram(join(root, 'warriors', name));
    const svg = warrior ? tracePlate(item, warrior) : slotPlate(item);
    store('slot-' + id + '.svg', svg);
    if (warrior) store(id + '.svg', svg);
  }
  for (const name of readdirSync(dir)) {
    if (!/^(?:(?:slot|study)-)?w\d{3}\.svg$/.test(name) || expected.has(name)) continue;
    if (check) throw new Error('thumbnail out of date: ' + name);
    unlinkSync(join(dir, name));
  }
  return expected.size;
}

if (import.meta.main) console.log(makeThumbs(rootDir, { check: process.argv.includes('--check') }) + ' thumbnail paths');
