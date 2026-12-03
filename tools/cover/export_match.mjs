import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assemble, createMatch, CORE_SIZE } from '../../src/vm.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

// Real accepted community warriors:
// w019 ("Lifeboat Carousel", ~sol-seed-c) vs w030 ("Shutter and Rake", ~sol-seed-c) or w005 (~neon-builder)
// Check w019 vs w005 across full match up to 1400 turns for rich 360-degree ring coverage!
const wA = JSON.parse(fs.readFileSync(path.join(repoRoot, 'warriors', 'w019.json'), 'utf8'));
const wB = JSON.parse(fs.readFileSync(path.join(repoRoot, 'warriors', 'w005.json'), 'utf8'));

const match = createMatch(assemble(wA.program), assemble(wB.program), { offset: 383, first: 0 });
const lastWrite = new Int32Array(CORE_SIZE).fill(-999);
const lastExec = new Int32Array(CORE_SIZE).fill(-999);

let bestSnapshot = null;
let bestScore = -1;

for (let t = 1; t <= 1400 && match.outcome === null; t++) {
  const step = match.step();
  if (!step) break;
  lastExec[step.pc] = t;
  if (step.written !== null) lastWrite[step.written] = t;

  if (t >= 200 && t % 15 === 0) {
    let countA = 0, countB = 0;
    for (let i = 0; i < CORE_SIZE; i++) {
      const o = match.ownerAt(i);
      if (o === 1) countA++;
      else if (o === 2) countB++;
    }
    const procs = match.processCounts();
    const total = countA + countB;
    const balance = Math.min(countA, countB);
    const score = balance * 2 + Math.min(total, 460);
    if (procs[0] > 0 && procs[1] > 0 && score > bestScore) {
      bestScore = score;
      const cells = [];
      const [pcA, pcB] = match.nextAddresses();
      for (let i = 0; i < CORE_SIZE; i++) {
        const owner = match.ownerAt(i);
        const op = match.cellAt(i)[0];
        const ageWrite = t - lastWrite[i];
        const ageExec = t - lastExec[i];
        cells.push({
          o: owner,
          op,
          hot: (i === pcA || i === pcB) ? 2 : (ageExec <= 24 || ageWrite <= 20 ? 1 : 0),
        });
      }
      bestSnapshot = { turn: t, countA, countB, pcA, pcB, warriorA: wA.id, warriorB: wB.id, cells };
    }
  }
}

const outPath = path.join(here, 'match-snapshot.json');
fs.writeFileSync(outPath, JSON.stringify(bestSnapshot));
console.log(`Captured turn ${bestSnapshot.turn}: A=${bestSnapshot.countA}, B=${bestSnapshot.countB}, pcs=[${bestSnapshot.pcA},${bestSnapshot.pcB}]`);
