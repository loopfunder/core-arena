import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ArenaWorld, makeReplay, watchWorld } from '../src/world.js';
import { visitors } from '../src/visitors.js';

const recording = JSON.parse(readFileSync(new URL('./fixtures/arena-activity.json', import.meta.url)));
const warrior = (id) => ({ id, title: id, program: 'JMP 0', author: 'unknown' });
const index = (...ids) => ({ version: 1, warriors: ids.map(warrior), openSlots: [], studies: [] });
const at = '2026-12-01T19:00:00Z';
const page = (state, events = []) => ({
  cursor: 'opaque/' + state,
  live: state ? [{ item_id: 'w004', state, handle: '~ada', since: at }] : [],
  events,
});
const event = (seq, kind) => ({ seq, at, kind, item_id: 'w004', handle: '~ada' });

test('live snapshot, release, rejection, publication lag, removal and repeated pages', () => {
  const w = new ArenaWorld();
  w.publish(index('w001'));
  for (const state of ['claimed', 'submitted', 'checked', 'agreeing']) {
    w.activity(page(state));
    assert.equal(w.status('w004').state, state);
    assert.equal(w.status('w004').handle, '~ada');
  }
  for (const kind of ['released', 'rejected']) {
    w.activity(page('claimed'));
    w.activity(page('', [event(1, kind)]));
    assert.equal(w.status('w004').state, 'open');
  }
  w.activity(page('', [event(2, 'accepted')]));
  assert.equal(w.status('w004').state, 'pending');
  w.publish(index('w001', 'w004'));
  assert.equal(w.status('w004').state, 'built');
  assert.equal(w.status('w004').handle, '~ada');
  w.activity(page('', [event(3, 'removed')]));
  assert.equal(w.status('w004').state, 'open');
  w.publish(index('w001', 'w004'));
  assert.equal(w.built().length, 1);
  w.publish(index('w001'));
  w.activity(page('', [event(2, 'accepted')]));
  assert.equal(w.status('w004').state, 'open');
});

test('recorded desk timeline, founding bays, no removed pieces and exact final roster', () => {
  const w = new ArenaWorld();
  w.publish(index('w001', 'w002', 'w003', 'w005', 'w007', 'w013'));
  w.activity(recording.activity);
  const plan = makeReplay(w.built(), [...recording.timeline.items].reverse());
  assert.equal(plan.frame(0).size, 0);
  assert.deepEqual([...plan.frame(3).keys()], ['w001', 'w002', 'w003']);
  for (let i = 0; i <= plan.steps.length; i++) {
    assert.equal(plan.frame(i).has('w004'), false);
    assert.ok([...plan.frame(i).values()].every((bay) => bay.state === 'built'));
  }
  assert.ok(plan.steps.every((step) => !step.remove));
  assert.deepEqual([...plan.frame(plan.steps.length).keys()], w.built().map((p) => p.id));
  assert.equal(plan.duration, 1500);
  const offline = makeReplay(w.built(), []);
  assert.equal(offline.frame(6).size, 6);
});

test('desk outage clears transient work and keeps refreshing the local publication during backoff', async () => {
  const w = new ArenaWorld();
  w.activity(page('claimed'));
  let reads = 0, desk = 0, now = 0;
  const poll = watchWorld(w, {
    readIndex: async () => index(...(++reads === 1 ? ['w001'] : ['w001', 'w005'])),
    readActivity: async () => {
      desk++;
      throw Error('offline');
    },
    now: () => now,
    update() {},
  });
  await poll.refresh();
  assert.equal(w.status('w004').state, 'open');
  now = 15000;
  await poll.refresh();
  assert.equal(desk, 1);
  assert.equal(w.status('w005').state, 'built');
  now = 30000;
  await poll.refresh();
  assert.equal(desk, 2);
});

test('optional presence with fake module omits self, clamps coordinates, caps peers, throttles and leaves', async () => {
  let moved = [], left = 0, emit, result, now = 0;
  const p = visitors({
    load: async () => ({
      join: async (project, opts) => {
        assert.equal(project, 'core-arena');
        emit = opts.onChange;
        return { active: true, move: (v) => moved.push(v), leave: () => left++ };
      },
    }),
    now: () => now,
    change: (peers, count) => result = { peers, count },
  });
  await p.enable(true);
  const peer = { key: '000000000002', x: 9, y: -1, handle: '<tag>' };
  emit({
    enabled: true,
    selfKey: '000000000001',
    count: 74,
    visitors: [{ ...peer, key: '000000000001' }, ...Array(55).fill(peer)],
  });
  assert.equal(result.count, 74);
  assert.equal(result.peers.length, 50);
  assert.deepEqual(result.peers[0], { x: 1, y: 0, handle: 'a visitor' });
  p.move({ x: .25, y: .5, slot: 'w004' });
  p.move({ x: .5, y: .5 });
  now = 201;
  p.move({ x: .75, y: .5 });
  assert.equal(moved.length, 2);
  await p.enable(false);
  emit({ enabled: true, count: 3, visitors: [peer] });
  assert.equal(left, 1);
  assert.equal(result.count, 0);
});

test('a hidden or replaying view discards both responses from its previous polling cycle', async () => {
  const w = new ArenaWorld();
  let indexDone, activityDone, updates = 0;
  const poll = watchWorld(w, {
    readIndex: () =>
      new Promise((resolve) => {
        indexDone = resolve;
      }),
    readActivity: () =>
      new Promise((resolve) => {
        activityDone = resolve;
      }),
    update: () => {
      updates++;
    },
  });
  const pending = poll.refresh();
  poll.cancel();
  indexDone(index('w001'));
  activityDone(page('claimed'));
  await pending;
  assert.equal(w.index, null);
  assert.equal(updates, 0);
});

test('an undated refill arrives as a normal placement and removed occupants never appear', () => {
  const history = [
    { item_id: 'w004', accepted_at: '2026-01-01', removed_at: '2026-01-03' },
    { item_id: 'w004', accepted_at: '2026-01-02', removed_at: '2026-01-04' },
  ];
  const plan = makeReplay([warrior('w004')], history);
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.frame(0).has('w004'), false);
  assert.equal(plan.frame(1).get('w004').state, 'built');
});

test('a service refusal to join leaves presence unavailable and ignores movement', async () => {
  let moves = 0;
  const p = visitors({
    load: async () => ({ join: async () => ({ active: false }), move: () => moves++ }),
    change() {},
  });
  assert.equal(await p.enable(true), false);
  p.move({ x: 0, y: 0 });
  assert.equal(moves, 0);
});

test('an already open publication can fill again after a recorded withdrawal', () => {
  const w = new ArenaWorld();
  w.publish(index('w001'));
  w.activity(page('', [event(1, 'removed')]));
  w.activity(page('', [event(2, 'accepted')]));
  w.publish(index('w001', 'w004'));
  assert.equal(w.status('w004').state, 'built');
});

test('a cold start with a removal and later replacement in the same history window keeps the published occupant', () => {
  const w = new ArenaWorld();
  w.publish(index('w004'));
  w.activity(page('', [event(1, 'removed'), event(2, 'accepted')]));
  assert.equal(w.status('w004').state, 'built');
});

test('an intermediate empty publication preserves the acceptance of a replacement', () => {
  const w = new ArenaWorld();
  w.publish(index('w004'));
  w.activity(page('', [event(1, 'accepted')]));
  w.activity(page('', [event(2, 'removed')]));
  w.activity(page('', [event(3, 'accepted')]));
  w.publish(index());
  assert.equal(w.status('w004').state, 'pending');
  w.publish(index('w004'));
  assert.equal(w.status('w004').handle, '~ada');
});

test('the Pages card pack matches every reservable bay definition', async () => {
  const { packCards } = await import('../tools/pack-bay-cards.mjs');
  const actual = JSON.parse(readFileSync(new URL('../src/bay-cards.json', import.meta.url)));
  assert.deepEqual(actual, await packCards());
  assert.equal(Object.keys(actual).length, 30);
});
