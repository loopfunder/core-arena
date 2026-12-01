import assert from 'node:assert/strict';
import test from 'node:test';
import { BENCHMARKS } from '../src/benchmarks.js';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { evaluateGate } from '../tools/desk-check/gate.mjs';
import { loadProject } from '../tools/desk-check/lib/common.mjs';
import { checkWarrior, loadSpec, parseWarriorData, validateSpec } from '../tools/desk-check/warrior.mjs';
import { parseStrictJson } from '../tools/desk-check/lib/strict-json.mjs';
import { assemble, createMatch, programKey } from '../src/vm.js';

// Reference interpreter for well-formed sources. Model memory as a sparse map
// of immutable records and scheduling as two ordinary FIFO arrays.
const mod = (number) => (number % 800 + 800) % 800;
const zero = { mode: '#', value: 0 };
const empty = { op: 'DAT', a: zero, b: zero };

function decode(source) {
  const labels = new Map();
  const lines = source.toLowerCase().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const code = lines.map((line, pc) => {
    const colon = line.indexOf(':');
    if (colon >= 0) labels.set(line.slice(0, colon), pc);
    return line.slice(colon + 1).trim().split(/[\s,]+/);
  });
  return code.map(([opcode, ...args], pc) => {
    function operand(arg) {
      if (!arg) return zero;
      const explicit = ['#', '@', '$'].includes(arg[0]);
      const term = explicit ? arg.slice(1) : arg;
      return {
        mode: explicit ? arg[0] : '$',
        value: mod(labels.has(term) ? labels.get(term) - pc : Number(term)),
      };
    }
    return { op: opcode.toUpperCase(), a: operand(args[0]), b: operand(args[1]) };
  });
}

function battle(left, right, offset, first) {
  const cells = new Map();
  left.forEach((cell, index) => cells.set(index, cell));
  right.forEach((cell, index) => cells.set(offset + index, cell));
  const read = (address) => cells.get(address) ?? empty;
  const queues = [[0], [offset]];
  for (let turn = 1; turn <= 1600; turn++) {
    const side = (first + turn - 1) % 2;
    const queue = queues[side];
    const pc = queue.shift();
    const { op, a, b } = read(pc);
    function locate(field) {
      const base = mod(pc + field.value);
      return field.mode === '@' ? mod(base + read(base).b.value) : base;
    }
    const dst = locate(b);
    const original = read(dst);
    const src = locate(a);
    const value = a.mode === '#' ? a.value : read(src).b.value;
    const setB = (v) => cells.set(dst, { ...original, b: { ...original.b, value: mod(v) } });
    let next = mod(pc + 1);
    switch (op) {
      case 'DAT': break;
      case 'NOP': break;
      case 'MOV':
        if (a.mode === '#') setB(value);
        else cells.set(dst, read(src));
        break;
      case 'ADD': setB(original.b.value + value); break;
      case 'SUB': setB(original.b.value - value); break;
      case 'JMP': next = src; break;
      case 'JMZ': if (original.b.value === 0) next = src; break;
      case 'JMN': if (original.b.value !== 0) next = src; break;
      case 'DJN':
        setB(original.b.value - 1);
        if (original.b.value !== 1) next = src;
        break;
      case 'SPL': break;
      default: assert.fail(op);
    }
    if (op !== 'DAT') queue.push(next);
    if (op === 'SPL' && queue.length < 32) queue.push(src);
    if (!queue.length) return { result: side === 0 ? 'losses' : 'wins', turn };
  }
  return { result: 'draws', turn: 1600 };
}

const opponents = Object.fromEntries(Object.entries(BENCHMARKS).map(([id, entry]) => [id, decode(entry.program)]));
const placements = [64, 736, 127, 673, 191, 609, 256, 544, 319, 481, 383, 417, 96, 704, 352, 448];
function series(program, spec) {
  const code = decode(program);
  const totals = { instructions: code.length, wins: 0, draws: 0, losses: 0, matches: 0, turns: 0, benchmarks: [] };
  for (const id of spec.benchmarks) {
    const score = { id, wins: 0, draws: 0, losses: 0, matches: 0 };
    for (const offset of placements.slice(0, spec.positions)) {
      for (const first of [0, 1]) {
        const { turn, result } = battle(code, opponents[id], offset, first);
        totals.turns += turn;
        totals[result]++;
        score[result]++;
        totals.matches++;
        score.matches++;
      }
    }
    totals.benchmarks.push(score);
  }
  return totals;
}

function generatedPrograms(count) {
  let state = 0x45d9f3b;
  function pick(list) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return list[Math.floor(state / 2 ** 32 * list.length)];
  }
  const programs = [];
  for (let i = 0; i < count; i++) {
    const body = [];
    const address = () => pick(['', '@', '$']) + pick(['entry', 'tail', '0', '-001', '799', '-799', '+064', '2', '-3', '4', '127']);
    const immediate = () => '#' + pick(['+0', '-799', '799', '1', '-1', '000', '64']);
    const opening = ['MOV tail,64', 'SPL entry', 'JMP tail', 'NOP', 'MOV #1,@1', 'MOV tail,-64'][i % 6];
    body.push('entry: ' + opening);
    for (let k = 0; k < 1 + i % 12; k++) {
      const op = pick(['DAT', 'MOV', 'ADD', 'SUB', 'JMP', 'JMZ', 'JMN', 'DJN', 'SPL', 'NOP']);
      if (op === 'DAT') body.push(op + ' ' + immediate() + ',' + immediate());
      else if (op === 'NOP') body.push(op);
      else if (['JMP', 'SPL'].includes(op)) body.push(op + ' ' + address());
      else {
        const left = ['JMZ', 'JMN', 'DJN'].includes(op) ? address() : pick([address(), immediate()]);
        body.push(op + ' ' + left + ', ' + address());
      }
    }
    body.push('tail: DAT #0,#' + i);
    programs.push(body.join(i % 2 ? '\r\n' : '\n'));
  }
  return programs;
}

test('600 independent qualification series agree on every result, turn total and threshold verdict', t => {
  const ids = Object.keys(opponents);
  const seen = new Set();
  let matches = 0;
  let passes = 0;
  let failures = 0;
  for (const [i, program] of generatedPrograms(600).entries()) {
    const benchmarks = i % 19 ? [ids[i % 5]] : [ids[i % 5], ids[(i + 1) % 5]];
    const spec = { quality: options.spec.quality, benchmarks, positions: 2 * (1 + i % 8), min_wins: 1 };
    const expected = series(program, spec);
    spec.min_wins = Math.max(1, Math.min(expected.matches, expected.wins + i % 2));
    const actual = checkWarrior(JSON.stringify({ id: 'w004', title: 'Test', program }), { expectedId: 'w004', spec, archived: true });
    const { quality, ...matchStats } = actual.stats;
    assert.deepEqual(matchStats, expected, 'series ' + i);
    assert.equal(actual.ok, expected.wins >= spec.min_wins, 'threshold ' + i);
    matches += expected.matches;
    if (actual.ok) passes++;
    else failures++;
    seen.add(program);
  }
  assert.equal(seen.size, 600);
  assert.ok(passes > 0 && failures > 0);
  t.diagnostic(`${matches} matches; ${passes} qualifying files and ${failures} below target`);
});

const root = fileURLToPath(new URL('../', import.meta.url));
const project = loadProject(join(root, 'desk/project.json'));
const founding = JSON.parse(readFileSync(join(root, 'test/fixtures/founding-programs.json')));
const roster = founding.map(warrior => ({ name: warrior.id + '.json', key: programKey(assemble(warrior.program)) }));
const options = { spec: loadSpec(join(root, 'desk/items'), 'w004'), expectedId: 'w004', existing: roster };
const shot = JSON.parse(readFileSync(join(root, 'docs/studies/w004.json'))).program;
const data = (program = shot, fields = {}) => JSON.stringify({ id: 'w004', title: 'Entry', program, ...fields });
const read = (file) => readFileSync(join(root, file), 'utf8');
const run = (file, args, env = {}) => spawnSync(process.execPath, [file, ...args], {
  timeout: 20000, encoding: 'utf8', env: { ...process.env, TMPDIR: join(root, 'scratch'), GITHUB_STEP_SUMMARY: '', ...env },
});
function folder(t) {
  const dir = mkdtempSync(join(root, 'test/.adversary-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}
function copyChecker(dir) {
  for (const path of ['tools/desk-check', 'src', 'docs/seeds']) {
    cpSync(join(root, path), join(dir, path), { recursive: true, filter: source => !source.endsWith('/test') });
  }
}
const cli = join(root, 'tools/desk-check/warrior.mjs');

test('gate accepts only exact add titles', () => {
  const item = 'warriors/w004.json';
  const bytes = Buffer.from(data());
  const lookup = { entryAt: () => ({ type: 'blob', mode: '100644' }), existsOnBase: () => false, read: () => bytes, size: () => bytes.length };
  for (const title of [' w004', 'w004\t']) {
    assert.equal(evaluateGate({ project, nameStatus: 'A\0' + item + '\0', title, git: lookup }).ok, false);
  }
});

test('authorized removal requires the requested bay on both branch and change list', () => {
  const facts = { authorId: String(project.desk_bot_id), headRepo: 'owner/arena', baseRepo: 'owner/arena' };
  for (const [suffix, allowed] of [['w004-deadbeef', true], ['w004', false], ['w004-batch42', false], ['w005-deadbeef', false], ['w0040-deadbeef', false]]) {
    const result = evaluateGate({
      project, nameStatus: 'D\0warriors/w004.json\0',
      pr: { ...facts, headRef: 'desk/remove-' + suffix }, git: { existsOnBase: () => true, entryAt: () => null },
    });
    assert.equal(result.ok, allowed, suffix);
  }
});

test('gate rejects a change manifest beyond its bounded read before inspecting repository entries', t => {
  const dir = folder(t);
  const path = join(dir, 'name-status.z');
  writeFileSync(path, '');
  truncateSync(path, 8192);
  const result = run(join(root, 'tools/desk-check/gate.mjs'), [
    '--project', join(root, 'desk/project.json'), '--out', dir, '--repo', dir, '--name-status', path,
  ]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /too large|too long/);
});

test('local and direct checks both reject an executable candidate at its assigned path', t => {
  const dir = folder(t);
  copyChecker(dir);
  cpSync(join(root, 'desk'), join(dir, 'desk'), { recursive: true });
  mkdirSync(join(dir, 'warriors'));
  const candidate = join(dir, 'warriors/w004.json');
  writeFileSync(candidate, data(), { mode: 0o755 });
  chmodSync(candidate, 0o755);
  for (const entry of ['local.mjs', 'warrior.mjs']) {
    const result = run(join(dir, 'tools/desk-check', entry), [candidate]);
    assert.equal(result.status, 1, entry + ' ' + result.stdout);
    assert.match(result.stdout, /execut/);
  }
});

test('gate handoff validates both the size and digest of the extracted candidate', t => {
  const dir = folder(t);
  const text = data();
  const path = join(dir, 'gate.json');
  const args = ['--gate', path, '--existing', dir, '--specs', join(root, 'desk/items'), '--out', dir];
  const good = {
    kind: 'add', item_id: 'w004', path: 'warriors/w004.json', file: 'submission.json',
    bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex'),
  };
  writeFileSync(join(dir, 'submission.json'), text);
  for (const record of [{ ...good, sha256: '0'.repeat(64) }, { ...good, bytes: good.bytes + 1 }]) {
    writeFileSync(path, JSON.stringify(record));
    const result = run(cli, args);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /gate.*(digest|size|bytes)/i);
  }
});

test('valid integer spec values with long JSON decimal representations load from base', t => {
  const dir = folder(t);
  const spec = { item_id: 'w004', slot_path: 'warriors/w004.json', spec: options.spec };
  const raw = JSON.stringify(spec).replace('"positions":2', '"positions":2.' + '0'.repeat(80));
  writeFileSync(join(dir, 'w004.json'), raw);
  assert.deepEqual(loadSpec(dir, 'w004'), spec.spec);
});

test('the workflow binds the fetched revision and its base to the event before inspecting changes', () => {
  const workflow = read('.github/workflows/desk-check.yml');
  for (const [flag, env, expression] of [
    ['base', 'EVENT_BASE', 'github.event.pull_request.base.sha'],
    ['head', 'EVENT_HEAD', 'github.event.pull_request.head.sha'],
    ['merge', 'EVENT_MERGE', 'github.sha'],
  ]) {
    assert.ok(workflow.includes(env + ': $' + '{{ ' + expression + ' }}'));
    assert.ok(workflow.includes('--' + flag + ' "$' + env + '"'));
  }
});

test('a final verdict requires an explicit stage', t => {
  const dir = folder(t);
  writeFileSync(join(dir, 'verdict.json'), JSON.stringify({ accepted: true, item_id: 'w004' }));
  assert.equal(run(join(root, 'tools/desk-check/final.mjs'), ['--out', dir]).status, 1);
});

test('ordinary candidate filenames carry the bay id and JSON extension', t => {
  const dir = folder(t);
  for (const [file, args] of [['w004', []], ['w005.json', ['--id', 'w004']]]) {
    const target = join(dir, file);
    writeFileSync(target, data());
    const result = run(cli, [target, ...args]);
    assert.equal(result.status, 1, file);
    assert.match(result.stdout, /file name/);
  }
});

test('honest qualifiers survive simultaneous byte, text, label, line and instruction limits', () => {
  const label = 'A12345678901234Z';
  for (const ending of ['\n', '\r\n']) {
    for (const delta of [0, 1]) {
      const lines = shot.replaceAll('gate', label).split('\n');
      lines[0] = lines[0].padEnd(96 - delta, '\t');
      while (lines.length < 30 - delta) lines.push('DAT #-799,#+799');
      while (lines.length < 60 - delta) lines.push(' ');
      const program = lines.join(ending) + ending;
      const text = data(program, { title: '0' + "'- ".repeat(19) + 'Z'.repeat(2 - delta) }).padEnd(4096 - delta);
      assert.equal(Buffer.byteLength(text), 4096 - delta);
      const result = checkWarrior(text, options);
      assert.ok(result.ok, result.errors[0]);
      assert.equal(result.stats.instructions, 30 - delta);
      assert.equal(result.stats.wins, series(program, options.spec).wins);
    }
  }
  for (const [id, valid] of [['w000', false], ['w001', true], ['w033', true], ['w034', false], ['W004', false], ['w04', false]]) {
    const parse = () => parseWarriorData(data(shot, { id, title: '9' }), { expectedId: id });
    if (valid) assert.doesNotThrow(parse);
    else assert.throws(parse);
  }
  for (const program of ['X:JMP X', 'JMP z\nZ: JMP z', 'DAT #+000,#-000', 'a_b1:\tMOV\t@a_b1 , $-799\r\n']) {
    assert.doesNotThrow(() => parseWarriorData(data(program)));
  }
  for (const program of [
    '123: DAT', 'a : DAT', label + 'x: DAT', 'ADD # 1,0', 'JMP +', 'JMP -800',
    'JMP 1+1', 'JMP $0 0', 'JMP $$0', 'DAT #0,@0', 'label: NOP\nDAT #label,#0',
    'NOP\u007f', 'NOP\v', 'NOP\f', 'NOP\r', 'MOV 1 2', 'JMP -0000', ' '.repeat(94) + 'NOP',
    Array(31).fill('NOP').join('\n'), 'NOP\n' + '\n'.repeat(60),
  ]) assert.throws(() => parseWarriorData(data(program)), undefined, JSON.stringify(program));
  for (const title of ["'Hello", 'Hello-', 'x_y', 'a'.repeat(61), 'a\n', '\u00e9']) {
    assert.throws(() => parseWarriorData(data(shot, { title })), /title/);
  }
  for (const ending of ['', '\n', '\r\n']) {
    assert.equal(assemble(Array(60).fill(null).map((_, i) => i === 59 ? 'NOP' : '').join('\n') + ending).length, 1);
  }
});

test('size, depth, UTF-8 and strict JSON stop at their specified boundaries', t => {
  const dir = folder(t);
  const file = join(dir, 'w004.json');
  const existing = join(dir, 'warriors');
  mkdirSync(existing);
  const cliRejects = reason => {
    const result = run(cli, [file, '--existing', existing]);
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stdout, reason);
    assert.equal(result.stderr, '');
  };
  const good = Buffer.from(data().padEnd(4096));
  const invalid = [
    [Buffer.concat([good, Buffer.from(' ')]), /too large/],
    [Buffer.from([0xe2, 0x82]), /UTF-8/],
    [Buffer.from([0xed, 0xa0, 0x80]), /UTF-8/],
    [Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(data())]), /byte order mark/],
    [Buffer.from(data() + '\0'), /NUL/],
    [Buffer.from('['.repeat(2048) + ']'.repeat(2048)), /nesting/],
  ];
  for (const [bytes, reason] of invalid) {
    writeFileSync(file, bytes);
    cliRejects(reason);
  }
  truncateSync(file, 32 * 1024 * 1024);
  cliRejects(/too large/);
  for (const [key, expected] of [['__proto__', /forbidden/], ['prototype', /forbidden/], ['constructor', /forbidden/]]) {
    assert.throws(() => parseWarriorData('{"program":[{"' + key + '":0}]}'), expected);
  }
  assert.deepEqual(parseStrictJson('[[[{}]]]', { maxDepth: 4 }), [[[{}]]]);
  assert.throws(() => parseStrictJson('[[[[{}]]]]', { maxDepth: 4 }), /nesting/);
  for (const raw of ['{"id":0,"\\u0069d":0}', '[]true', '{}{}', 'false', '{}', '{"x":0,}', '["\\u12xx"]', '{"x":1e999}', '{"x":00}', data() + 'z']) {
    assert.throws(() => parseWarriorData(raw));
  }
  for (const key of ['spec', 'benchmarks', 'positions', 'min_wins', 'author', 'stats', 'wins']) {
    const result = checkWarrior(data(shot, { [key]: 0 }), options);
    assert.equal(result.stats, null);
    assert.match(result.errors[0], /exactly the keys/);
  }
});

test('every spec boundary, final-turn elimination, draw and full-work budget', () => {
  const benchmarks = Object.keys(opponents);
  for (let positions = 0; positions <= 18; positions++) {
    const matches = positions * 2 * benchmarks.length;
    for (const min_wins of [0, 1, matches, matches + 1]) {
      const valid = positions >= 2 && positions <= 16 && positions % 2 === 0 && min_wins > 0 && min_wins <= matches;
      assert.equal(validateSpec({ quality: options.spec.quality, positions, benchmarks, min_wins }) === null, valid);
    }
  }
  for (const changed of [{ benchmarks: [] }, { benchmarks: ['needle', 'needle'] }, { benchmarks: ['other'] }, { positions: 2.5 }, { min_wins: 1.5 }, { extra: 1 }]) {
    assert.ok(validateSpec({ ...options.spec, ...changed }));
  }
  const loop = 'JMP 0';
  const countdown = 'DJN 0,1\nDAT #0,#799';
  for (const [first, turns] of [[0, 1600], [1, 1599]]) {
    const match = createMatch(assemble(loop), assemble(countdown), { offset: 64, first });
    assert.equal(match.run(), 'A');
    assert.equal(match.turns, turns);
    assert.deepEqual(battle(decode(loop), decode(countdown), 64, first), { result: 'wins', turn: turns });
  }
  const splitter = 'SPL 0\nJMP -1';
  const duel = createMatch(assemble(splitter), assemble(splitter), { offset: 736, first: 1 });
  assert.equal(duel.run(), 'draw');
  assert.equal(duel.turns, 1600);
  assert.deepEqual(duel.processCounts(), [32, 32]);

  const spec = { quality: options.spec.quality, benchmarks, positions: 16, min_wins: 1 };
  const expected = series(splitter, spec);
  const { quality, ...matchStats } = checkWarrior(data(splitter), { ...options, spec, maxSteps: expected.turns }).stats;
  assert.deepEqual(matchStats, expected);
  for (const maxSteps of [0, expected.turns - 1]) {
    const result = checkWarrior(data(splitter), { ...options, spec, maxSteps });
    assert.equal(result.ok, false);
    assert.equal(result.stats, null);
    assert.match(result.errors[0], /too large to verify/);
  }
  for (const maxSteps of [-1, 0.5, 256001]) assert.match(checkWarrior(data(), { ...options, maxSteps }).errors[0], /invalid.*budget/);
});

test('canonical rewrites of all actual seeds and benchmarks are rejected', () => {
  const entries = [...Object.values(BENCHMARKS), ...founding];
  for (const { program } of entries) {
    const disguised = decode(program).map(({ op, a, b }) => {
      const field = ({ mode, value }) => mode + (value ? String(value - 800) : '+000');
      if (op === 'NOP') return op;
      if (op === 'JMP' || op === 'SPL') return op + '\t' + field(a);
      return op + '  ' + field(a) + ' , ' + field(b);
    }).join('\r\n\r\n').toLowerCase() + '\r\nextra: DAT #-0,#000';
    const result = checkWarrior(data(disguised), options);
    assert.match(result.errors[0], /same assembled program/);
    assert.equal(result.stats, null);
  }
  for (const trivial of ['DAT', 'NOP', 'JMP 0', 'SPL 0\nJMP -1']) {
    const spec = { quality: options.spec.quality, benchmarks: Object.keys(opponents), positions: 16, min_wins: 1 };
    const result = checkWarrior(data(trivial), { ...options, spec });
    assert.equal(result.stats.matches, 160);
    assert.equal(result.stats.wins, 0);
    assert.equal(result.ok, false);
  }
});

test('DAT A is unreadable even after whole-cell copies or B writes; DAT B remains significant', () => {
  for (const warrior of founding) {
    const program = warrior.program.replace(/\bDAT\b(?:\s+#0,\s*(#[+-]?\d+))?/g,
      (_, b) => 'DAT #47,' + (b ?? '#0')) + '\nDAT #-799,#0';
    const spec = loadSpec(join(root, 'desk/items'), warrior.id);
    const original = series(warrior.program, spec);
    const rewritten = series(program, spec);
    assert.deepEqual({ ...rewritten, instructions: original.instructions }, original);
    assert.match(checkWarrior(data(program), { ...options, spec }).errors[0] ?? '', /same assembled program/);
  }
  const { program } = founding[0];
  const distinct = program.replace('#56', '#57');
  assert.ok(checkWarrior(data(distinct), options).stats, 'a different B value still distinguishes the program');
});

test('padding a merged warrior or benchmark requires a live use of the extra memory in the issued series', () => {
  for (const seed of founding) {
    const padded = seed.program + '\nDAT #0,#47';
    const result = checkWarrior(data(padded), options);
    assert.equal(result.ok, false, seed.id);
    assert.match(result.errors[0], /padding/);
  }
  const paddedBenchmark = BENCHMARKS.needle.program + '\nDAT #0,#47';
  assert.match(checkWarrior(data(paddedBenchmark), options).errors[0], /padding/);
});

test('an extension a fighter actually reads can qualify even with a shared prefix', () => {
  const initial = assemble(shot).slice(0, 1);
  const baseKey = programKey(initial);
  const result = checkWarrior(data(shot), { ...options, existing: [{ key: baseKey, name: 'w001.json' }] });
  assert.ok(result.ok, result.errors[0]);
});

test('a fractional base target or position count cannot round into an allowed integer', t => {
  const dir = folder(t);
  const raw = JSON.stringify({ item_id: 'w004', slot_path: 'warriors/w004.json', spec: options.spec });
  for (const [field, value] of [['min_wins', '1.0000000000000000001'], ['positions', '1999999999999999999e-18']]) {
    const changed = raw.replace(new RegExp('"' + field + '":\\d+'), '"' + field + '":' + value);
    writeFileSync(join(dir, 'w004.json'), changed);
    assert.throws(() => loadSpec(dir, 'w004'), /integer/);
  }
  for (const value of ['0.01e2', '10000e-4', '100.00e-2']) {
    writeFileSync(join(dir, 'w004.json'), raw.replace('"min_wins":1', '"min_wins":' + value));
    assert.equal(loadSpec(dir, 'w004').min_wins, 1);
  }
});

test('a 160-match series completes at 256000 turns and rejects one turn short', async t => {
  const dir = folder(t);
  copyChecker(dir);
  const benches = {};
  for (const id of Object.keys(opponents)) benches[id] = { program: 'JMP 0' };
  writeFileSync(join(dir, 'src/benchmarks.js'), 'export const BENCHMARKS = ' + JSON.stringify(benches));
  const { checkWarrior: check } = await import(pathToFileURL(join(dir, 'tools/desk-check/warrior.mjs')));
  const spec = { quality: options.spec.quality, benchmarks: Object.keys(benches), positions: 16, min_wins: 1 };
  const candidate = data('SPL 0\nJMP -1');
  const full = check(candidate, { spec, maxSteps: 256000 });
  assert.equal(full.ok, false);
  assert.deepEqual([full.stats.turns, full.stats.matches, full.stats.draws], [256000, 160, 160]);
  const short = check(candidate, { spec, maxSteps: 255999 });
  assert.equal(short.stats, null);
  assert.match(short.errors[0], /too large to verify/);
});

test('the gate renders untrusted PR titles as literal text in the job summary', t => {
  const dir = folder(t);
  const manifest = join(dir, 'changes');
  const summary = join(dir, 'summary');
  writeFileSync(manifest, 'A\0warriors/w004.json\0');
  const result = run(join(root, 'tools/desk-check/gate.mjs'), [
    '--project', join(root, 'desk/project.json'), '--out', dir, '--repo', dir, '--name-status', manifest,
  ], { PR_TITLE: '[link](example)', GITHUB_STEP_SUMMARY: summary });
  assert.equal(result.status, 1);
  assert.match(readFileSync(summary, 'utf8'), /^    pull request title.+\[link\]/m);
});

test('padding read tracking distinguishes overwrites, opponent reads and indirect pointers', () => {
  const play = (left, right) => {
    const code = assemble(left);
    const initialReads = new Uint8Array(code.length);
    createMatch(code, assemble(right), { offset: 64, first: 1, initialReads }).run();
    return [...initialReads];
  };
  assert.deepEqual(play('MOV 0,1\nDAT #0,#47', 'JMP 0'), [1, 0]);
  assert.deepEqual(play('JMP 0\nDAT #0,#47', 'ADD -63,0\nJMP -1'), [1, 1]);
  assert.deepEqual(play('JMP @1\nDAT #0,#47', 'JMP 0'), [1, 1]);
});
