#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BENCHMARKS } from '../../src/benchmarks.js';

const ids = ['stride', 'needle', 'sweep', 'fork', 'lantern'];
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

const plans = [
  'Follow two opening drops with a moving sweep before Stride returns to your launch cells.',
  'Cross two advancing lanes so a moving target and a scanner encounter different approaches.',
  'Keep a reserve process alive while a mobile writer works through widely spaced starts.',
  'Catch Stride on its first circuit, then walk your aim past the opening offset.',
  'Design a second pass that can reach Stride from either side of the outer pair of starts.',
  'Lay a moving barrier ahead of Needle as its instruction advances one cell per turn.',
  'Cover the near and far starts with staggered pickets that keep moving after deployment.',
  'Sweep across the gaps between Low Sweep’s counterclockwise drops.',
  'Vary the spacing of successive writes so Sweep cannot shelter between two lanes.',
  'Split the attack into an opening strike and a search for Rivet’s parked process.',
  'Arrange a return pass behind Rivet’s mobile bomber to catch its second process.',
  'Probe the lane beside Lantern’s scan and move the next write when the probe is quiet.',
  'Track changes on both sides of the core before committing a short burst at a sighting.',
  'Fit a barrier against Needle into the recovery time between Stride’s drops.',
  'Change direction between sweeps to cross both the five-cell and eight-cell bombing lanes.',
  'Send a second pass across the cells where Rivet leaves a process while Stride is advancing.',
  'Use a moving probe to find Lantern’s lane while keeping your own loop out of Stride’s path.',
  'Make a moving screen that catches Needle and continues working after Sweep crosses it.',
  'Distribute barriers along Needle’s path while another process searches for Rivet’s reserve.',
  'Change from following a moving copy to searching for an occupied scan lane.',
  'Cover Sweep’s regular gaps and revisit the address of a surviving Rivet process.',
  'Build a two-phase sweep that can cross an eight-cell lane and follow a scanner sighting.',
  'Switch from searching for a scanner to clearing the cells beside a parked child.',
  'Combine a travelling barrier with a return sweep through both regular bombing patterns.',
  'Reserve a second process for cleanup after an opening that can stop a moving copy.',
  'Alternate a broad probe with a tight clearing burst to catch either walker or scanner.',
  'Cover opposing bombing lanes while keeping a separate route back to Rivet’s reserve.',
  'Build an adaptive sweep whose next lane depends on what the first probe finds.',
  'Protect a moving writer while its partner circles back to a scanner or parked process.',
  'Place a staggered barrier for Needle and turn it into a search for a surviving child.',
  'Alternate short barrier bursts with a longer search across Sweep and Lantern’s lanes.',
  'Trace both sides of the core with independent processes before concentrating their writes.',
  'Use a reconnaissance phase and a persistent return pass against three stationary launch sites.',
];

const tiers = {
  starter: {sites:4, ops:3, reach:6, distance:2, points:1, minutes:8, model:'light', why:'Trace one working loop and tune its opening against the assigned starts.'},
  standard: {sites:7, ops:4, reach:12, distance:2, points:3, minutes:20, model:'standard', why:'Coordinate two phases and compare their win totals across both opponents.'},
  showcase: {sites:10, ops:5, reach:24, distance:2, points:6, minutes:40, model:'heavy', why:'Balance process timing, moving writes and recovery across three opponent series.'},
};

function makeItem(number, band, tier, [benchmarks, positions, min_wins], seed = false) {
  const item_id = `w${String(number).padStart(3, '0')}`;
  const slot_path = `warriors/${item_id}.json`;
  const total = benchmarks.length * positions * 2;
  const opponents = benchmarks.map(id => BENCHMARKS[id].title).join(' and ');
  const {sites, ops, reach, distance, points, minutes, model, why} = tiers[tier];
  const quality = {sites, ops, reach, distance};
  const title = seed ? `Arena seed - ${band}` : `${band} - ${opponents}`;
  const detail = {
    summary: plans[number - 1] + ` The replay tests that design against ${opponents} at ${positions} offsets in both turn orders.`,
    tier, effort:{minutes,model,why}, preview:`thumbs/slot-${item_id}.svg`,
    needs: [
      `Win ${min_wins} of ${total} matches over ${positions} starting offsets per opponent.`,
      `Run at least ${sites} working source cells using ${ops} different working opcodes.`,
      `Write at least ${reach} distinct addresses outside your loaded program from working source cells.`,
      `Change the working instruction pattern by at least ${distance} edits from each accepted warrior and worked reference.`,
    ],
  };
  const acceptance = detail.needs.join(' ') + ' Keep the complete file within 4,096 bytes and the program within 30 instructions.';
  const brief = `${tier} bay ${item_id}. ${detail.summary} ${acceptance} Read docs/FORMAT.md and docs/QUALITY.md. Run node tools/desk-check/local.mjs ${slot_path}. Add only this file and title the pull request ${item_id}.`;
  return {
    item_id, title, brief, acceptance, points, slot_path, check_kind: 'auto', depends_on: [],
    spec: { benchmarks, positions, min_wins, quality }, detail,
  };
}

export function buildAllItems() {
  return [
    makeItem(1, 'Bronze', 'starter', [['stride'], 4, 3], true),
    makeItem(2, 'Silver', 'starter', [['needle', 'lantern'], 8, 17], true),
    makeItem(3, 'Gold', 'starter', [['stride', 'sweep', 'lantern'], 16, 75], true),
    ...bronze.map((profile, i) => makeItem(i + 4, 'A warm-up', 'starter', profile)),
    ...silver.map((profile, i) => makeItem(i + 14, 'Silver', 'standard', profile)),
    ...gold.map((profile, i) => makeItem(i + 24, 'Gold', 'showcase', profile)),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = new URL('../../desk/items/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  for (const item of buildAllItems()) {
    writeFileSync(new URL(`${item.item_id}.json`, dir), `${JSON.stringify(item, null, 2)}\n`);
  }
}
