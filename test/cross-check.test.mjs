import assert from 'node:assert/strict';
import test from 'node:test';

const vm = await import('../src/vm.js').catch((error) => {
  if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url.endsWith('/src/vm.js')) return {};
  throw error;
});
const checker = await import('../tools/desk-check/warrior.mjs').catch((error) => {
  if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url.endsWith('/warrior.mjs')) return {};
  throw error;
});

test('assembly normalises labels, whitespace, case, ring aliases and blank trailing cells', () => {
  assert.equal(typeof vm.assemble, 'function');
  const one = vm.assemble('Start: MOV @+001, $799\nJMP start\nDAT\n');
  const two = vm.assemble('  mov @1, -1\r\njmp $-1\r\nDAT #0,#0');
  assert.equal(vm.programKey(one), vm.programKey(two));
  assert.notEqual(vm.programKey(one), vm.programKey(vm.assemble('MOV 1,-1\nJMP -1')));
});

test('the final scheduled turn can win, and a living loop only draws', () => {
  assert.equal(typeof vm.createMatch, 'function');
  const match = vm.createMatch(vm.assemble('JMP 0'), vm.assemble('DAT'), { offset: 64, first: 0, turnLimit: 2 });
  assert.equal(match.step().outcome, null);
  assert.equal(match.step().outcome, 'A');
  assert.equal(match.step(), null);
  assert.equal(vm.createMatch(vm.assemble('JMP 0'), vm.assemble('JMP 0'), {
    offset: 736, first: 1, turnLimit: 2,
  }).run(), 'draw');
});

const textFor = (program, fields = {}) => JSON.stringify({ id: 'w004', title: 'Test entry', program, ...fields });
const quality = { sites: 4, ops: 3, reach: 6, distance: 2 };
const spec = { quality, benchmarks: ['stride'], positions: 2, min_wins: 1 };
const check = (program, opts = {}) => checker.checkWarrior(textFor(program), { expectedId: 'w004', spec, ...opts });

test('a passive warrior cannot claim qualification, and zero budget cannot pass', () => {
  assert.equal(typeof checker.checkWarrior, 'function');
  const result = check('JMP 0');
  assert.equal(result.ok, false);
  assert.equal(result.stats.wins, 0);
  assert.equal(result.stats.matches, 4);
  assert.match(result.errors[0], /requires at least 1 win/);
  assert.match(check('JMP 0', { maxSteps: 0 }).errors[0], /too large to verify/);
});

test('rejects hostile JSON, metadata, assembly and item specs before play', () => {
  assert.equal(typeof checker.checkWarrior, 'function');
  const invalid = [
    ['{', /JSON/],
    ['null', /JSON object/],
    ['[]', /JSON object/],
    [textFor('JMP 0') + '{}', /trailing/],
    ['{"id":"w004","id":"w004","title":"X","program":"JMP 0"}', /duplicate key/],
    ['{"id":"w004","\\u0069d":"w004"}', /duplicate key/],
    ['{"__proto__":{},"id":"w004"}', /forbidden key/],
    ['{"x":[[[[[]]]]]}', /nesting/],
    [textFor('JMP 0').padEnd(4097), /too large/],
    [textFor('JMP 0', { id: 'w000' }), /id/],
    [textFor('JMP 0', { id: 'w005' }), /file name/],
    [textFor('JMP 0', { id: 'w034' }), /id/],
    [textFor('JMP 0', { id: 'w004\n' }), /id/],
    [textFor('JMP 0', { title: '' }), /title/],
    [textFor('JMP 0', { title: ' X ' }), /title/],
    [textFor('JMP 0', { title: '<script>' }), /title/],
    [textFor('JMP 0', { title: 'www.example.org' }), /title/],
    [textFor('JMP 0', { title: 'X\u202eY' }), /title/],
    [textFor('JMP 0', { title: 'X\ud800Y' }), /title/],
    [textFor('JMP 0', { title: 'X'.repeat(61) }), /title/],
    [textFor('JMP 0', { title: 2 }), /title/],
    [textFor('JMP 0', { program: [] }), /program must be text/],
    [textFor('JMP 0', { spec }), /exactly/],
    [textFor('JMP 0', { wins: 800 }), /exactly/],
  ];
  for (const [raw, reason] of invalid) {
    const result = checker.checkWarrior(raw, { expectedId: 'w004', spec });
    assert.equal(result.ok, false, raw.slice(0, 100));
    assert.equal(result.stats, null);
    assert.match(result.errors[0], reason);
  }
  const badPrograms = [
    ['', /at least one/],
    [' \t\n', /at least one/],
    ['MOV 0,1\n'.repeat(31), /30 instructions/],
    ['\n'.repeat(61), /60 lines/],
    [' '.repeat(97) + '\nJMP 0', /96 characters/],
    ['DAT\rJMP 0', /ASCII/],
    ['JMP\u00a00', /ASCII/],
    ['JMP 0\u0000', /ASCII/],
    ['JMP 0\u2028', /ASCII/],
    ['JMP 0 ; ignored', /address/],
    ['ORG 0', /unknown opcode/],
    ['MOV.I 0,1', /expected/],
    ['m: MOV 0,1\nM: JMP m', /duplicate label/],
    ['label:\nJMP 0', /expected/],
    ['label: JMP missing', /unknown label/],
    ['JMP #1', /address/],
    ['JMP 800', /799/],
    ['JMP 0e0', /address/],
    ['JMP 0000', /address/],
    ['JMP 0,1', /operand/],
    ['SPL', /operand/],
    ['MOV 0,,1', /operands/],
    ['MOV 0,#1', /address/],
    ['DAT 0,0', /immediate/],
    ['DAT #0', /operands/],
    ['NOP #0', /operand/],
    ['ADD #label,1\nlabel: DAT', /number/],
  ];
  for (const [program, reason] of badPrograms) assert.match(check(program).errors[0], reason, JSON.stringify(program));
  for (const bad of [null, {}, { ...spec, benchmarks: ['missing'] }, { ...spec, benchmarks: ['stride', 'stride'] },
    { ...spec, positions: 3 }, { ...spec, positions: 18 }, { ...spec, min_wins: 0 }, { ...spec, min_wins: 5 }]) {
    assert.match(check('JMP 0', { spec: bad }).errors[0], /item spec/);
  }
});

test('rejects copies of merged warriors even when labels and numeric aliases change', () => {
  assert.equal(typeof checker.checkWarrior, 'function');
  const key = vm.programKey(vm.assemble('origin: MOV 0,1\nJMP origin'));
  const result = check('copy: mov $000,+01\nJMP $799\nDAT #0,#0', { existing: [{ name: 'w001.json', key }] });
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /same assembled program as warriors\/w001\.json/);
});

test('all benchmarks survive when a passive warrior neither writes nor moves', async () => {
  const { BENCHMARKS } = await import('../src/benchmarks.js');
  const result = check('JMP 0', { spec: { quality, benchmarks: Object.keys(BENCHMARKS), positions: 16, min_wins: 1 } });
  assert.equal(result.ok, false);
  assert.equal(result.stats.wins, 0, JSON.stringify(result.stats.benchmarks));
  assert.equal(result.stats.matches, 160);
});

test('an unreadable base registry fails closed', () => {
  assert.throws(() => checker.loadExistingKeys(new URL('missing-registry/', import.meta.url).pathname), /existing warrior.*folder/i);
});

test('shipping benchmark programs cannot be submitted verbatim or under new labels', async () => {
  const { BENCHMARKS } = await import('../src/benchmarks.js');
  assert.match(check(BENCHMARKS.stride.program.toLowerCase() + '\nDAT').errors[0], /same assembled program as base benchmark stride/);
});

// A deliberately separate interpreter. Core cells are record objects, straight arrays hold
// FIFO processes, signed values are normalised by a different formula, and all fresh writes
// copy their target. It uses neither the production parser nor the production placement helper.
const cell = (op = 'DAT', a = ['#', 0], b = ['#', 0]) => ({ op, a, b });
const mod = (value) => value - 800 * Math.floor(value / 800);
function reference(fighter, opponent, offset, first, limit, visit) {
  const core = Array.from({ length: 800 }, () => cell());
  function translate({ op, a, b }) {
    return cell(op, [a[0], mod(a[1])], [b[0], mod(b[1])]);
  }
  core.splice(0, fighter.length, ...fighter.map(translate));
  core.splice(offset, opponent.length, ...opponent.map(translate));
  const bins = [[0], [offset]];
  for (let t = 0; t < limit; t++) {
    const side = (t + first) % 2;
    const queue = bins[side];
    const pc = queue.shift();
    const ins = core[pc];
    function resolve([mode, n]) {
      const addr = mod(pc + n);
      if (mode === '@') return mod(addr + core[addr].b[1]);
      return addr;
    }
    const src = resolve(ins.a);
    const dst = resolve(ins.b);
    const old = core[dst];
    const val = ins.a[0] === '#' ? ins.a[1] : core[src].b[1];
    const next = mod(pc + 1);
    let write = null;
    const replaceB = (number) => {
      write = dst;
      core[dst] = cell(old.op, old.a, [old.b[0], mod(number)]);
    };
    switch (ins.op) {
      case 'DAT': break;
      case 'JMP': queue.push(src); break;
      case 'JMZ': queue.push(old.b[1] === 0 ? src : next); break;
      case 'JMN': queue.push(old.b[1] !== 0 ? src : next); break;
      case 'DJN':
        replaceB(old.b[1] - 1);
        queue.push(core[dst].b[1] !== 0 ? src : next);
        break;
      case 'SPL':
        queue.push(next);
        if (queue.length < 32) queue.push(src);
        break;
      case 'ADD': replaceB(old.b[1] + val); queue.push(next); break;
      case 'SUB': replaceB(old.b[1] - val); queue.push(next); break;
      case 'MOV':
        if (ins.a[0] === '#') replaceB(val);
        else {
          core[dst] = { ...core[src] };
          write = dst;
        }
        queue.push(next);
        break;
      case 'NOP': queue.push(next); break;
      default: throw new Error('bad reference opcode');
    }
    const outcome = queue.length === 0 ? (side === 0 ? 'B' : 'A') : t + 1 === limit ? 'draw' : null;
    if (visit) visit({ side, pc, opcode: ins.op, written: write, outcome }, core, bins);
    if (outcome) return { outcome, turns: t + 1 };
  }
  throw new Error('reference exceeded its turn limit');
}

function asSource(program) {
  return program.map(({ op, a, b }) => {
    if (op === 'NOP') return op;
    const operand = ([mode, n]) => `${mode}${n}`;
    if (op === 'JMP' || op === 'SPL') return `${op} ${operand(a)}`;
    return `${op} ${operand(a)},${operand(b)}`;
  }).join('\n');
}

const referenceBenchmarks = {
  stride: [
    cell('MOV', ['$', 4], ['@', 3]), cell('ADD', ['#', 5], ['$', 2]), cell('JMP', ['$', -2]),
    cell('DAT', ['#', 0], ['#', 61]), cell(),
  ],
  needle: [cell('MOV', ['$', 0], ['$', 1])],
};

function compare(program, opponent, offset, first, limit) {
  const game = vm.createMatch(vm.assemble(asSource(program)), vm.assemble(asSource(opponent)), { offset, first, turnLimit: limit });
  const expected = reference(program, opponent, offset, first, limit, (step, memory, queues) => {
    assert.deepEqual(game.step(), step);
    assert.deepEqual(game.processCounts(), queues.map((queue) => queue.length));
    assert.deepEqual(game.nextAddresses(), queues.map((queue) => queue[0] ?? null));
    if (step.written !== null) {
      const { op, a, b } = memory[step.written];
      assert.deepEqual(game.cellAt(step.written), [op, ...a, ...b]);
      assert.equal(game.ownerAt(step.written), step.side + 1);
    }
  });
  assert.equal(game.turns, expected.turns);
  assert.equal(game.outcome, expected.outcome);
  assert.equal(game.step(), null);
  return expected;
}

test('independent trace covers process queue saturation, wraparound, self-writes and priority on the last turn', () => {
  const splitter = [cell('SPL', ['$', 0]), cell('JMP', ['$', -1])];
  const writer = [cell('MOV', ['#', -1], ['$', 0]), cell('ADD', ['$', -1], ['$', 0]), cell('JMP', ['$', -2])];
  compare(splitter, splitter, 736, 1, 400);
  compare(writer, writer, 736, 0, 400);
  compare([cell('JMP', ['$', -1])], [cell('JMP', ['$', 0])], 64, 1, 3);
  compare([cell('DJN', ['$', 0], ['$', 0])], [cell('JMP', ['$', 0])], 64, 0, 1600);
});

test('384 generated pairs agree on every small-match step and every qualification verdict', () => {
  let state = 0x54ea09fa;
  const pick = (n) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return (state >>> 12) % n;
  };
  const opcodes = ['DAT', 'MOV', 'ADD', 'SUB', 'JMP', 'JMZ', 'JMN', 'DJN', 'SPL', 'NOP'];
  const near = [-799, -65, -64, -3, -2, -1, 0, 1, 2, 3, 64, 65, 127, 736, 799];
  function randomProgram() {
    return Array.from({ length: 1 + pick(7) }, () => {
      const op = opcodes[pick(opcodes.length)];
      const addr = () => [pick(3) === 0 ? '@' : '$', near[pick(near.length)]];
      const immediate = () => ['#', near[pick(near.length)]];
      if (op === 'DAT') return cell(op, immediate(), immediate());
      if (op === 'NOP') return cell(op);
      if (op === 'JMP' || op === 'SPL') return cell(op, addr());
      return cell(op, ['MOV', 'ADD', 'SUB'].includes(op) && pick(2) ? immediate() : addr(), addr());
    });
  }
  const variants = [
    [cell('MOV', ['$', 1], ['$', 64]), cell(), cell('JMP', ['$', 0])],
    [cell('MOV', ['$', 2], ['$', 736]), cell('JMP', ['$', 0]), cell()],
    [cell('SPL', ['$', 1]), cell('JMP', ['$', 0])],
  ];
  const decisions = new Set();
  for (let i = 0; i < 384; i++) {
    const candidate = i % 8 < 3 ? variants[i % 8] : randomProgram();
    compare(candidate, randomProgram(), [64, 736, 127, 673][i % 4], pick(2), 1 + pick(80));

    const benchmarks = i % 3 === 0 ? ['stride', 'needle'] : [i % 3 === 1 ? 'stride' : 'needle'];
    const offsets = i % 5 === 0 ? [64, 736, 127, 673] : [64, 736];
    const expected = { wins: 0, draws: 0, losses: 0, turns: 0, matches: 0 };
    const scorecards = [];
    for (const id of benchmarks) {
      const card = { id, wins: 0, draws: 0, losses: 0, matches: 0 };
      for (const offset of offsets) {
        for (const first of [0, 1]) {
          const { outcome, turns } = reference(candidate, referenceBenchmarks[id], offset, first, 1600);
          const stat = { A: 'wins', B: 'losses', draw: 'draws' }[outcome];
          expected[stat]++;
          expected.turns += turns;
          expected.matches++;
          card[stat]++;
          card.matches++;
        }
      }
      scorecards.push(card);
    }
    const minimum = 1 + pick(expected.matches);
    const result = check(asSource(candidate), { archived: true, spec: { quality, benchmarks, positions: offsets.length, min_wins: minimum } });
    decisions.add(result.ok);
    const { quality: observedQuality, ...matchStats } = result.stats;
    assert.deepEqual(matchStats, { instructions: candidate.length, ...expected, benchmarks: scorecards }, `case ${i}`);
    assert.equal(result.ok, expected.wins >= minimum, `case ${i}`);
  }
  assert.deepEqual(decisions, new Set([true, false]));
});
