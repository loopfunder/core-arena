#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BENCHMARKS } from '../../src/benchmarks.js';

const ids = ['stride', 'needle', 'sweep', 'fork', 'lantern'];
const tips = {
  stride: 'Bomb the loop before it reaches you, or protect your active instructions from the five-cell stride.',
  needle: 'It copies itself into the next clockwise cell each turn. Seed a barrier ahead of it or cut into its path.',
  sweep: 'It drops blank cells counterclockwise every eight cells. Try a different direction or a faster opening.',
  fork: 'Take out both the bomber loop and the parked second process. Watch their execution order in the replay.',
  lantern: 'It looks for a nonzero B field along one lane. Try moving the fight away from that lane.',
};

const bronze = ids.flatMap((id) => [
  [[id], 2, 1],
  [[id], 4, id === 'needle' || id === 'fork' ? 1 : 3],
]);
const silver = [
  [['stride', 'needle'], 6, 7], [['stride', 'sweep'], 8, 13],
  [['stride', 'fork'], 6, 6], [['stride', 'lantern'], 8, 15],
  [['needle', 'sweep'], 6, 8], [['needle', 'fork'], 8, 4],
  [['needle', 'lantern'], 6, 9], [['sweep', 'fork'], 8, 10],
  [['sweep', 'lantern'], 6, 14], [['fork', 'lantern'], 8, 10],
];
const gold = [
  [['stride', 'needle', 'sweep'], 12, 29], [['stride', 'needle', 'fork'], 16, 30],
  [['stride', 'needle', 'lantern'], 12, 33], [['stride', 'sweep', 'fork'], 16, 41],
  [['stride', 'sweep', 'lantern'], 12, 45], [['stride', 'fork', 'lantern'], 16, 46],
  [['needle', 'sweep', 'fork'], 12, 19], [['needle', 'sweep', 'lantern'], 16, 50],
  [['needle', 'fork', 'lantern'], 12, 23], [['sweep', 'fork', 'lantern'], 16, 45],
];

function makeItem(number, tier, points, [benchmarks, positions, min_wins], seed = false) {
  const item_id = `w${String(number).padStart(3, '0')}`;
  const slot_path = `warriors/${item_id}.json`;
  const total = benchmarks.length * positions * 2;
  const opponents = benchmarks.map((id) => BENCHMARKS[id].title).join(' and ');
  const title = seed ? `Arena seed - ${tier}` : `${tier} - ${opponents}`;
  const brief = [
    `Build an original warrior for bay ${item_id}. Write a single JSON file at ${slot_path} with id, title and program. Use at most 30 instructions. The instruction table and a complete example are in docs/FORMAT.md.`,
    `Face ${opponents} from ${positions} offsets per opponent with both first-turn orders. Win at least ${min_wins} of ${total} matches. A draw scores zero wins.`,
    benchmarks.length === 1 ? tips[benchmarks[0]] : 'Start with one opponent, then run the full series. Use the replay to see which side ran out of processes.',
    `Run node tools/desk-check/local.mjs ${slot_path}. Open a pull request titled exactly ${item_id} that adds only this file.`,
  ].join('\n\n');
  const acceptance = `One original UTF-8 JSON file at ${slot_path}, at most 4,096 bytes, matching docs/FORMAT.md. The local check must print ACCEPTED with at least ${min_wins} wins of ${total} against ${opponents}.`;
  return { item_id, title, brief, acceptance, points, slot_path, check_kind: 'auto', depends_on: [], spec: { benchmarks, positions, min_wins } };
}

export function buildAllItems() {
  return [
    makeItem(1, 'Bronze', 10, [['stride'], 4, 3], true),
    makeItem(2, 'Silver', 20, [['needle', 'lantern'], 8, 17], true),
    makeItem(3, 'Gold', 30, [['stride', 'sweep', 'lantern'], 16, 75], true),
    ...bronze.map((profile, i) => makeItem(i + 4, 'A warm-up', 10, profile)),
    ...silver.map((profile, i) => makeItem(i + 14, 'Silver', 20, profile)),
    ...gold.map((profile, i) => makeItem(i + 24, 'Gold', 30, profile)),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = new URL('../../desk/items/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  for (const item of buildAllItems()) {
    writeFileSync(new URL(`${item.item_id}.json`, dir), `${JSON.stringify(item, null, 2)}\n`);
  }
}
