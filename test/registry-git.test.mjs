import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { isArchivedWarrior, runTemplateCheck } from '../tools/desk-check/template-check.mjs';
import { join } from 'node:path';
import { addedBy, authorFrom, buildWarriorsIndex, parseLog } from '../tools/registry/build-warriors-index.mjs';

const noGit = process.env.DESK_NO_GIT === '1';
const hasGit = !noGit && spawnSync('git', ['--version']).status === 0;

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'registry-git-'));
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'warriors'), { recursive: true });
  const git = (email, name, date, ...args) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: repo,
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).toString();
  git('t@example.invalid', 't', '2026-01-01T00:00:00Z', 'init', '-q', '-b', 'main', '--template=');
  return { root, repo, git };
}

const ALICE = '11+alice@users.noreply.github.com';
const BOB = '22+bob@users.noreply.github.com';
const DESK = '363262555+loopfunder-desk[bot]@users.noreply.github.com';

test('the generated registry has source, attribution and verified scores for every seed', () => {
  const founding = JSON.parse(readFileSync(new URL('fixtures/founding-programs.json', import.meta.url)));
  const entries = ['w003', 'w001', 'w002'].map((id) => ({
    file: `${id}.json`,
    text: JSON.stringify(founding.find(warrior => warrior.id === id), null, 2) + '\n',
    email: id === 'w001' ? ALICE : BOB,
  }));
  const { index, skipped } = buildWarriorsIndex(entries);
  assert.equal(index.version, 1);
  assert.equal(index.generated_by, 'tools/registry/build-warriors-index.mjs');
  assert.deepEqual(index.warriors.map(({ id, title, author }) => [id, title, author]), [
    ['w001', 'First Strike', 'alice'], ['w002', 'Crossrail', 'bob'], ['w003', 'Second Watch', 'bob'],
  ]);
  assert.ok(index.openSlots.every(item => !['w001', 'w002', 'w003'].includes(item.item_id)));
  assert.equal(index.openSlots.length, 30);
  assert.deepEqual(index.openSlots[0], JSON.parse(readFileSync(new URL('../desk/items/w004.json', import.meta.url))));
  assert.equal(index.warriors[0].preview, 'thumbs/w001.svg');
  const [first, second, third] = index.warriors;
  assert.match(first.program, /MOV bomb/);
  assert.deepEqual([first.stats.wins, second.stats.wins, third.stats.wins], [3, 21, 88]);
  assert.deepEqual([first.min_wins, first.positions], [3, 4]);
  assert.deepEqual(skipped, []);
});

test('the registry reports malformed and unqualified base entries to the caller', () => {
  const { index, skipped } = buildWarriorsIndex([
    { file: 'w004.json', text: '{not json' },
    { file: 'w005.json', text: '{"id":"w005","title":"Idle","program":"JMP 0"}' },
  ]);
  assert.deepEqual(index.warriors, []);
  assert.match(skipped[0].reason, /invalid JSON/);
  assert.match(skipped[1].reason, /requires at least/);
});

test('archived eligibility binds the catalogue ID and exact bytes to the base record', t => {
  const root = mkdtempSync(join(tmpdir(), 'warrior-archive-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const original = '{"id":"w005"}\n';
  const digest = createHash('sha256').update(original).digest('hex');
  const specs = join(root, 'items');
  mkdirSync(specs);
  writeFileSync(join(root, 'legacy.json'), JSON.stringify({ w005: digest }));
  assert.equal(isArchivedWarrior(specs, 'w005', original), true);
  assert.equal(isArchivedWarrior(specs, 'w005', original.trim()), false);
  assert.equal(isArchivedWarrior(specs, 'w006', original), false);
});

test('registry readback is the only path that admits a historical low-craft qualifier', async t => {
  const root = mkdtempSync(join(tmpdir(), 'warrior-readback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const specs = join(root, 'desk/items');
  mkdirSync(specs, { recursive: true });
  mkdirSync(join(root, 'warriors'));
  writeFileSync(join(specs, 'w004.json'), readFileSync(new URL('../desk/items/w004.json', import.meta.url)));
  const warrior = { id: 'w004', title: 'Archive Test', program: 'MOV bomb,65\nMOV bomb,67\nMOV bomb,62\nJMP 0\nbomb: DAT' };
  const text = JSON.stringify(warrior);
  const base = { root, itemId: warrior.id, path: 'warriors/w004.json', text };
  const record = source => writeFileSync(join(root, 'desk/legacy.json'), JSON.stringify({
    w004: createHash('sha256').update(source).digest('hex'),
  }));
  record(text);
  assert.equal((await runTemplateCheck({ ...base, published: true })).accepted, true);
  assert.equal((await runTemplateCheck(base)).accepted, false);
  assert.equal((await runTemplateCheck({ ...base, published: true, text: text + '\n' })).accepted, false);
  const parked = JSON.stringify({ ...warrior, program: 'JMP 0' });
  record(parked);
  const loss = await runTemplateCheck({ ...base, text: parked, published: true });
  assert.equal(loss.accepted, false);
  assert.match(loss.reason, /requires at least/);
});

test('newest addition metadata round-trips without history access', () => {
  const input = `${BOB}\0Bob\0Add warrior\n\x1e\n${ALICE}\0Alice\0Earlier\n\x1e`;
  assert.equal(authorFrom(parseLog(input)), 'bob');
  assert.deepEqual(parseLog(''), {});
});

test('authorFrom honours Builder: ~name only from the desk App', () => {
  assert.equal(authorFrom({ email: DESK, name: 'loopfunder-desk[bot]', message: 'w004 (#1)\n\nBuilder: ~carol' }), '~carol');
  assert.equal(authorFrom({ email: ALICE, name: 'Alice', message: 'w004 (#1)\n\nBuilder: ~carol' }), 'alice');
});

test('real git: a warrior removed by the desk and added again is credited to the newest adder', { skip: !hasGit && (noGit ? 'git explicitly disabled' : 'git not installed') }, () => {
  const { root, repo, git } = makeRepo();
  try {
    const commit = (email, name, date, msg) => (git(email, name, date, 'add', '-A'), git(email, name, date, 'commit', '-q', '-m', msg));
    writeFileSync(join(repo, 'warriors', 'w004.json'), '{"id":"w004","v":1}');
    commit(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'w004 (#1)');
    assert.equal(authorFrom(addedBy('w004.json', repo)), 'alice');

    rmSync(join(repo, 'warriors', 'w004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-03-01T00:00:00Z', 'Remove w004 (#2)');
    writeFileSync(join(repo, 'warriors', 'w004.json'), '{"id":"w004","v":2}');
    // Credit follows history, not dates: a re-adding commit with an earlier date is still the newest addition.
    commit(BOB, 'Bob', '2026-01-15T00:00:00Z', 'w004 (#3)');
    assert.equal(authorFrom(addedBy('w004.json', repo)), 'bob');

    rmSync(join(repo, 'warriors', 'w004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-04-01T00:00:00Z', 'Remove w004 (#4)');
    writeFileSync(join(repo, 'warriors', 'w004.json'), '{"id":"w004","v":3}');
    commit(DESK, 'loopfunder-desk[bot]', '2026-05-01T00:00:00Z', 'w004 (#5)\n\nBuilder: ~carol');
    assert.equal(authorFrom(addedBy('w004.json', repo)), '~carol');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('real git: a warrior never removed keeps its only adder, and a missing file gives no author', { skip: !hasGit && (noGit ? 'git explicitly disabled' : 'git not installed') }, () => {
  const { root, repo, git } = makeRepo();
  try {
    writeFileSync(join(repo, 'warriors', 'w004.json'), '{}');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'add', '-A');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'commit', '-q', '-m', 'w004 (#1)');
    writeFileSync(join(repo, 'warriors', 'w004.json'), '{"edited":true}');
    git(BOB, 'Bob', '2026-03-01T00:00:00Z', 'commit', '-q', '-am', 'edit w004');
    assert.equal(authorFrom(addedBy('w004.json', repo)), 'alice', 'an edit is not an addition');
    assert.deepEqual(addedBy('w099.json', repo), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
