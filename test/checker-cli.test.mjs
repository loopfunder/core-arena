import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { evaluateGate } from '../tools/desk-check/gate.mjs';
import { loadProject } from '../tools/desk-check/lib/common.mjs';
import { checkWarrior, loadExistingKeys, loadSpec, MAX_BYTES } from '../tools/desk-check/warrior.mjs';

const root = new URL('../', import.meta.url);
const path = (name) => fileURLToPath(new URL(name, root));
const specsDir = path('desk/items/');
const existingDir = mkdtempSync(join(tmpdir(), 'core-arena-cli-'));
test.after(() => rmSync(existingDir, { recursive: true, force: true }));
const founders = JSON.parse(readFileSync(path('test/fixtures/founding-programs.json')));
for (const warrior of founders.filter(w => w.id !== 'w003')) {
  writeFileSync(join(existingDir, warrior.id + '.json'), JSON.stringify(warrior));
}
const fixture = JSON.stringify({ ...founders.find(w => w.id === 'w003'), id: 'w004' });
const formatExample = /\x60\x60\x60json\n([\s\S]*?)\n\x60\x60\x60/.exec(readFileSync(path('docs/FORMAT.md'), 'utf8'))[1];
const project = loadProject(path('desk/project.json'));
const item = loadSpec(specsDir, 'w004');
const existing = loadExistingKeys(existingDir);
const cli = path('tools/desk-check/warrior.mjs');
const final = path('tools/desk-check/final.mjs');
const launcher = (file, args, env = process.env) => spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', env });

function scratch(t) {
  const directory = mkdtempSync(join(path('test/'), '.arena-tmp-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('the format example falls below the floor and a qualifying study survives the exact byte limit', () => {
  const largest = fixture.padEnd(MAX_BYTES);
  const options = { expectedId: 'w004', spec: item, existing };
  const rejected = checkWarrior(formatExample, options);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.stats.wins, 2);
  assert.match(rejected.errors[0], /working/);
  for (const text of [fixture, largest]) {
    const result = checkWarrior(text, options);
    assert.equal(result.ok, true, result.errors[0]);
    assert.deepEqual([result.stats.wins, result.stats.matches], [2, 4]);
  }
  assert.match(checkWarrior(largest + ' ', options).errors[0], /too large/);
});

test('a lead still rejects without enough budget to finish the entire series', () => {
  const options = { expectedId: 'w004', spec: item, existing };
  const { stats } = checkWarrior(fixture, options);
  assert.equal(checkWarrior(fixture, { ...options, maxSteps: stats.turns }).ok, true);
  const short = checkWarrior(fixture, { ...options, maxSteps: stats.turns - 1 });
  assert.equal(short.ok, false);
  assert.equal(short.stats, null);
  assert.match(short.errors[0], /too large to verify/);
});

test('the gate, checker and final agree on acceptance, rejection and a desk removal', (t) => {
  const directory = scratch(t);
  const gateFile = join(directory, 'gate.json');
  const submission = join(directory, 'submission.json');
  const args = ['--gate', gateFile, '--existing', existingDir, '--specs', specsDir, '--out', directory];
  const finalArgs = ['--out', directory, '--stage', 'warrior'];
  const bytes = Buffer.from(fixture);
  const slot = 'warriors/w004.json';
  const extracted = evaluateGate({
    project,
    nameStatus: `A\0${slot}\0`,
    title: 'w004',
    git: { entryAt: () => ({ type: 'blob', mode: '100644' }), existsOnBase: () => false, size: () => bytes.length, read: () => bytes },
  });
  assert.equal(extracted.ok, true);
  const gate = {
    kind: extracted.kind, path: extracted.path, item_id: extracted.itemId, groups: extracted.groups, file: 'submission.json',
    bytes: extracted.bytes.length, sha256: createHash('sha256').update(extracted.bytes).digest('hex'),
  };
  writeFileSync(gateFile, JSON.stringify(gate));
  writeFileSync(submission, extracted.bytes);
  const accepted = launcher(cli, args);
  assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
  assert.match(accepted.stdout, /^ACCEPTED: w004 \(2\/4 wins,/m);
  assert.equal(launcher(final, finalArgs).status, 0);
  assert.equal(launcher(final, [...finalArgs.slice(0, -1), 'gate']).status, 1);

  const invalid = JSON.stringify({ ...JSON.parse(fixture), min_wins: 0 });
  writeFileSync(submission, invalid);
  writeFileSync(gateFile, JSON.stringify({ ...gate, bytes: Buffer.byteLength(invalid), sha256: createHash('sha256').update(invalid).digest('hex') }));
  const rejected = launcher(cli, args);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stdout, /exactly the keys/);
  assert.equal(launcher(final, finalArgs).status, 1);

  writeFileSync(gateFile, JSON.stringify({ ...gate, file: '../outside.json' }));
  assert.match(launcher(cli, args).stdout, /gate-extracted submission/);
  writeFileSync(gateFile, JSON.stringify(gate));
  assert.match(launcher(cli, ['--gate', gateFile, '--out', directory]).stdout, /fixed base/);

  const removed = evaluateGate({
    project, nameStatus: 'D\0warriors/w001.json\0',
    pr: { authorId: String(project.desk_bot_id), headRepo: 'loopfunder/core-arena', baseRepo: 'loopfunder/core-arena', headRef: 'desk/remove-w001-deadbeef' },
    git: { entryAt: () => null, existsOnBase: () => true },
  });
  assert.equal(removed.ok, true);
  writeFileSync(gateFile, JSON.stringify({ kind: removed.kind, path: removed.path, item_id: removed.itemId }));
  rmSync(submission);
  assert.match(launcher(cli, args).stdout, /ACCEPTED: removal of warriors\/w001.json by the desk/);
  assert.equal(launcher(final, finalArgs).status, 0);
});

test('the CLI rejects malformed bytes, link inputs, missing specs and corrupted base warriors', (t) => {
  const directory = scratch(t);
  const input = join(directory, 'w004.json');
  for (const [data, reason] of [
    [Buffer.from([0xff]), /valid UTF-8/],
    [Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(fixture)]), /byte order mark/],
    [fixture + '\0', /NUL/],
    ['', /invalid JSON/],
  ]) {
    writeFileSync(input, data);
    const result = launcher(cli, [input, '--existing', existingDir]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, reason);
  }
  const onDisk = join(directory, 'plain.json');
  writeFileSync(onDisk, fixture);
  rmSync(input);
  symlinkSync(onDisk, input);
  assert.equal(launcher(cli, [input, '--existing', existingDir]).status, 1);
  assert.match(launcher(cli, [onDisk, '--id', 'w004', '--specs', join(directory, 'absent')]).stdout, /no item spec found/);
  writeFileSync(join(directory, 'w001.json'), '{');
  assert.match(launcher(cli, [onDisk, '--id', 'w004', '--existing', directory]).stdout, /could not verify existing warriors\/w001.json/);
  writeFileSync(join(directory, 'w003.json'), fixture);
  assert.throws(() => loadSpec(directory, 'w003'), /item spec id and slot path/);
});

test('untrusted JSON error text is inert in the Actions summary and logs', (t) => {
  const directory = scratch(t);
  const file = join(directory, 'w004.json');
  const logfile = join(directory, 'summary.md');
  const key = '<img src=https://example.test>\n::error';
  writeFileSync(file, `{${JSON.stringify(key)}:1,${JSON.stringify(key)}:2}`);
  const result = launcher(cli, [file, '--existing', existingDir], { ...process.env, GITHUB_STEP_SUMMARY: logfile });
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout, /^::/m);
  assert.match(readFileSync(logfile, 'utf8'), /^    REJECTED|^    invalid JSON:.*duplicate key/m);
});
