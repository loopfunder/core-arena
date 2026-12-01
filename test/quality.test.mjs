import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { checkWarrior, validateSpec, workedReferences } from '../tools/desk-check/warrior.mjs';
import { assemble, programKey } from '../src/vm.js';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const peers = JSON.parse(read('test/fixtures/founding-programs.json')).map(({id,program}) =>
  ({ name: id + '.json', key: programKey(assemble(program)) }));
for (const [tier, id] of [['starter','w004'], ['standard','w014'], ['showcase','w024']]) {
  test(tier + ' teaching program qualifies and its shortcut misses the floor', () => {
    const { spec } = JSON.parse(read('desk/items/' + id + '.json'));
    const text = read('docs/studies/' + id + '.json');
    const options = { expectedId: id, spec, existing: peers, studies: workedReferences().filter(ref => ref.text !== text) };
    const good = checkWarrior(text, options);
    assert.ok(good.ok, good.errors[0]);
    const resubmitted = checkWarrior(text, {...options, studies:workedReferences()});
    assert.match(resubmitted.errors[0], /same assembled program as docs\/studies/);
    const lazy = checkWarrior(read('test/fixtures/short-' + id + '.json'), options);
    assert.ok(lazy.stats.wins >= spec.min_wins);
    assert.match(lazy.errors[0], /needs at least/);
    const near = JSON.parse(text);
    near.program = near.program.replace(/#(\d+)/, (_, n) => '#' + (+n + 1));
    const clone = checkWarrior(JSON.stringify(near), { ...options, spec: {...spec, min_wins: 1},
      existing: [{name:'neighbour.json',key:programKey(assemble(JSON.parse(text).program))}] });
    assert.match(clone.errors[0], /distance.*neighbour/);
  });
}
test('missing quality limits fail closed', () => {
  assert.match(validateSpec({benchmarks:['stride'],positions:2,min_wins:1}), /quality/);
});
test('founding seeds and expanded teaching editions pass their assigned floors', async () => {
  const {teachingPrograms} = await import('../tools/desk-check/warrior.mjs');
  const studies = teachingPrograms();
  const founders = JSON.parse(read('test/fixtures/founding-programs.json'));
  for (const [i, study] of studies.entries()) {
    const {id} = JSON.parse(study.text);
    const {spec} = JSON.parse(read('desk/items/' + id + '.json'));
    const seed = founders.find(entry => entry.id === id);
    const original = checkWarrior(JSON.stringify(seed), {spec, existing:peers.filter(p => p.name !== id + '.json'), studies});
    assert.ok(original.ok, original.errors[0]);
    const tier = ['w004','w014','w024'][i];
    const quality = JSON.parse(read('desk/items/' + tier + '.json')).spec.quality;
    const current = checkWarrior(study.text, {spec:{...spec,quality}, existing:peers, studies:studies.filter(p => p !== study)});
    assert.ok(current.ok, current.errors[0]);
  }
});

test('distance ignores renumbering, data padding and unreachable tail instructions', async () => {
  const {patternDistance} = await import('../tools/desk-check/lib/pattern.mjs');
  const source = 'MOV 2,64\nJMP -1\nDAT';
  const decorated = 'MOV 2,65\nJMP -1\nDAT #0,#23\nSPL 0\nSUB #1,0';
  assert.equal(patternDistance(assemble(source), assemble(decorated)), 0);
  const different = 'MOV 2,@3\nADD #8,2\nJMP -2\nDAT';
  assert.equal(patternDistance(assemble(source), assemble(different)), 2);
});

test('activity thresholds reject one above each measured value', () => {
  const source = read('docs/studies/w004.json');
  const {spec} = JSON.parse(read('desk/items/w004.json'));
  const baseline = checkWarrior(source, {spec, existing:peers});
  for (const metric of ['sites', 'ops', 'reach']) {
    const value = baseline.stats.quality[metric];
    const quality = {...spec.quality, [metric]:value + 1};
    const result = checkWarrior(source, {spec:{...spec, quality}, existing:peers});
    assert.equal(result.ok, false);
    assert.match(result.errors[0], new RegExp('^' + value + ' .*needs at least ' + (value + 1)));
  }
});
