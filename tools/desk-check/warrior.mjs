#!/usr/bin/env node
// Reads the candidate as data. CI supplies fixed base paths and the gate's scratch record.
//   node tools/desk-check/warrior.mjs warriors/w004.json [--id w004] [--existing warriors] [--specs desk/items]
//   node base/tools/desk-check/warrior.mjs --gate scratch/gate.json --existing base/warriors --specs base/desk/items --out scratch
import { lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { assemble, createMatch, MAX_POSITIONS, offsetsFor, programKey, TURN_LIMIT } from '../../src/vm.js';
import { BENCHMARKS } from '../../src/benchmarks.js';
import { decodeUtf8, readBoundedFile, finish, safeText, summary } from './lib/common.mjs';
import { parseStrictJson } from './lib/strict-json.mjs';

import { patternDistance } from './lib/pattern.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const MAX_BYTES = 4096;
export const MAX_STEPS = 256000;
export const SLOT_COUNT = 33;
export const ID_RE = /^w(?:00[1-9]|0[12][0-9]|03[0-3])$/;
const TITLE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9 '-]{0,58}[A-Za-z0-9])?$/;
const TOP_KEYS = ['id', 'title', 'program'];
const SPEC_KEYS = ['benchmarks', 'positions', 'min_wins', 'quality'];
const assembledBenchmarks = new Map(
  Object.entries(BENCHMARKS).map(([id, { program }]) => [id, assemble(program)]),
);
const benchmarkKeys = new Map([...assembledBenchmarks].map(([id, program]) => [programKey(program), id]));

function hasExactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isId(id) {
  return typeof id === 'string' && id.length === 4 && ID_RE.test(id);
}

export function validateSpec(spec) {
  if (!hasExactKeys(spec, SPEC_KEYS)) return 'item spec must have exactly benchmarks, positions, min_wins and quality';
  const caps = {sites:30, ops:8, reach:799, distance:30};
  if (!hasExactKeys(spec.quality, Object.keys(caps)) || Object.entries(caps).some(([key, cap]) =>
    !Number.isInteger(spec.quality[key]) || spec.quality[key] < 1 || spec.quality[key] > cap)) return 'invalid item spec quality limits';
  if (!Array.isArray(spec.benchmarks) || spec.benchmarks.length < 1 || spec.benchmarks.length > assembledBenchmarks.size
    || spec.benchmarks.some((id) => !assembledBenchmarks.has(id))
    || new Set(spec.benchmarks).size !== spec.benchmarks.length) {
    return 'item spec benchmarks must be a nonempty list of distinct base benchmark ids';
  }
  if (!Number.isInteger(spec.positions) || spec.positions < 2 || spec.positions > MAX_POSITIONS || spec.positions % 2) {
    return `item spec positions must be an even integer from 2 to ${MAX_POSITIONS}`;
  }
  const matches = spec.benchmarks.length * spec.positions * 2;
  if (!Number.isInteger(spec.min_wins) || spec.min_wins < 1 || spec.min_wins > matches) {
    return `item spec min_wins must be an integer from 1 to ${matches}`;
  }
  return null;
}

export function readLimitedText(path, options) {
  const decoded = decodeUtf8(readBoundedFile(path, MAX_BYTES, options));
  if (decoded.reason) throw new Error(decoded.reason);
  return decoded.text;
}

export function loadSpec(dir, id) {
  if (!isId(id)) throw new Error('item id must be w001 to w033');
  let item;
  try {
    item = parseStrictJson(readLimitedText(join(dir, `${id}.json`)), {
      maxLength: MAX_BYTES, maxDepth: 4, integerFields: { spec: { positions: true, min_wins: true, quality: {sites:true, ops:true, reach:true, distance:true} } },
    });
  } catch (error) {
    const reason = error.code === 'ENOENT' ? 'no item spec found' : safeText(error.message);
    throw new Error(`desk/items/${id}.json: ${reason}`);
  }
  if (item?.item_id !== id || item.slot_path !== `warriors/${id}.json`) {
    throw new Error(`desk/items/${id}.json: item spec id and slot path must match the bay`);
  }
  const error = validateSpec(item.spec);
  if (error) throw new Error(`desk/items/${id}.json: ${error}`);
  return item.spec;
}

export function parseWarriorData(text, { expectedId } = {}) {
  if (typeof text !== 'string') throw new Error('file must be text');
  if (text.length > MAX_BYTES || Buffer.byteLength(text, 'utf8') > MAX_BYTES) {
    throw new Error(`file is too large (max ${MAX_BYTES} bytes)`);
  }
  let data;
  try {
    data = parseStrictJson(text, { maxLength: MAX_BYTES, maxDepth: 4 });
  } catch (error) {
    throw new Error(`invalid JSON: ${safeText(error.message, 120)}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('file must be a JSON object');
  if (!hasExactKeys(data, TOP_KEYS)) throw new Error('file must have exactly the keys id, title and program');
  if (!isId(data.id)) throw new Error('id must be w001 to w033');
  if (expectedId !== undefined && data.id !== expectedId) throw new Error('id must equal the bay file name');
  if (typeof data.title !== 'string' || !TITLE_RE.test(data.title) || data.title.trim() !== data.title) {
    throw new Error('title must be 1 to 60 characters, start and end with a letter or digit, and use only ASCII letters, digits, spaces, apostrophes and hyphens');
  }
  return { data, program: assemble(data.program) };
}

export function loadExistingKeys(dir, { skipName } = {}) {
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('existing warrior folder is missing or is not a directory');
  }
  // Enumerate only the 33 possible slot names. Keep malformed base entries
  // visible as a configuration failure instead of silently bypassing deduplication.
  const keys = [];
  for (let number = 1; number <= SLOT_COUNT; number++) {
    const id = `w${String(number).padStart(3, '0')}`;
    const name = `${id}.json`;
    if (name === skipName) continue;
    try {
      const parsed = parseWarriorData(readLimitedText(join(dir, name), { nonExecutable: true }), { expectedId: id });
      keys.push({ name, key: programKey(parsed.program) });
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error(`could not verify existing warriors/${name}: ${safeText(error.message, 120)}`);
    }
  }
  return keys;
}

function qualify(program, spec, maxSteps, initialReads) {
  const stats = { instructions: program.length, wins: 0, draws: 0, losses: 0, matches: 0, turns: 0, benchmarks: [] };
  const sites = new Set(), ops = new Set(), reach = new Set();
  const offsets = offsetsFor(spec.positions);
  for (const id of spec.benchmarks) {
    const score = { id, wins: 0, draws: 0, losses: 0, matches: offsets.length * 2 };
    for (const offset of offsets) {
      for (const first of [0, 1]) {
        const match = createMatch(program, assembledBenchmarks.get(id), { offset, first, initialReads });
        const lost = new Uint8Array(program.length);
        for (let turn = 0; turn < TURN_LIMIT && match.outcome === null; turn++) {
          if (stats.turns >= maxSteps) throw new Error('too large to verify: the total match turn budget was exhausted');
          const {side, pc, opcode, written} = match.step();
          if (side === 0 && pc < program.length && !lost[pc] && opcode === program[pc][0]
            && opcode !== 'DAT' && opcode !== 'NOP') {
            sites.add(pc);
            ops.add(opcode);
            if (written !== null && written >= program.length) reach.add(written);
          }
          if (side === 1 && written !== null && written < program.length) lost[written] = 1;
          stats.turns++;
        }
        const result = match.outcome === 'A' ? 'wins' : match.outcome === 'B' ? 'losses' : 'draws';
        score[result]++;
        stats[result]++;
        stats.matches++;
      }
    }
    stats.benchmarks.push(score);
  }
  stats.quality = {sites:sites.size, ops:ops.size, reach:reach.size};
  return stats;
}

export function checkWarrior(text, { expectedId, spec, existing = [], studies = [], archived = false, maxSteps = MAX_STEPS } = {}) {
  const rejected = (reason, stats = null) => ({ ok: false, errors: [reason], stats });
  const specError = validateSpec(spec);
  if (specError) return rejected(specError);
  if (!Number.isInteger(maxSteps) || maxSteps < 0 || maxSteps > MAX_STEPS) return rejected('invalid total match turn budget');
  if (!Array.isArray(existing) || existing.length > SLOT_COUNT) return rejected('invalid base warrior registry');
  if (!Array.isArray(studies) || studies.length > 6) return rejected('invalid teaching registry');
  const references = [...existing, ...studies];
  try {
    const { program } = parseWarriorData(text, { expectedId });
    const key = programKey(program);
    const copy = references.find((entry) => entry.key === key);
    if (copy) {
      const source = copy.path ?? `warriors/${copy.name}`;
      return rejected(`same assembled program as ${source}; write a different warrior`);
    }
    if (benchmarkKeys.has(key)) return rejected(`same assembled program as base benchmark ${benchmarkKeys.get(key)}; write a different warrior`);
    // Only a literal canonical prefix can be a padded copy. The longest
    // matching prefix suffices: every shorter one has the same extra tail.
    let suffixStart = program.length;
    let original;
    for (let end = program.length - 1; end > 0; end--) {
      const prefix = programKey(program.slice(0, end));
      original = benchmarkKeys.get(prefix) ?? references.find(entry => entry.key === prefix)?.name;
      if (original) {
        suffixStart = end;
        break;
      }
    }
    const initialReads = original ? new Uint8Array(program.length) : undefined;
    const stats = qualify(program, spec, maxSteps, initialReads);
    if (original && !program.some((cell, i) => i >= suffixStart && initialReads[i] && (cell[0] !== 'DAT' || cell[4] !== 0))) {
      return rejected(`unused padding after ${original}; neither fighter read the added nonblank cells before a write in any required match`, stats);
    }
    if (stats.wins < spec.min_wins) {
      const results = stats.benchmarks.map((score) => `${score.id} ${score.wins}/${score.matches}`).join(', ');
      return rejected(`won ${stats.wins} of ${stats.matches}; this bay requires at least ${spec.min_wins} win(s) (${results})`, stats);
    }
    if (!archived) {
      const units = {sites:'working source cells', ops:'working opcodes', reach:'external write addresses'};
      for (const [metric, unit] of Object.entries(units)) {
        const actual = stats.quality[metric], minimum = spec.quality[metric];
        if (actual < minimum) return rejected(`${actual} ${unit}; this bay needs at least ${minimum} (add ${minimum - actual})`, stats);
      }
      for (const peer of references) {
        const distance = patternDistance(program, JSON.parse(peer.key));
        if (distance < spec.quality.distance) {
          return rejected(`pattern distance ${distance} from ${peer.name}; this bay needs at least ${spec.quality.distance} edits (add ${spec.quality.distance - distance})`, stats);
        }
      }
    }
    return { ok: true, errors: [], stats };
  } catch (error) {
    return rejected(safeText(error.message));
  }
}

export function statsSummary(id, stats) {
  return stats ? `${id} (${stats.wins}/${stats.matches} wins, ${stats.draws} draws, ${stats.losses} losses, ${stats.instructions} instructions)` : id;
}

function referencePrograms(folder, ids) {
  return ids.map(id => {
    const path = `docs/${folder}/${id}.json`;
    const text = readLimitedText(join(ROOT, path));
    const { program } = parseWarriorData(text, { expectedId: id });
    return { name: folder === 'seeds' ? 'study-' + id : path, path, key: programKey(program), text };
  });
}

export function teachingPrograms() {
  return referencePrograms('seeds', ['w001', 'w002', 'w003']);
}

export function workedReferences() {
  return [...teachingPrograms(), ...referencePrograms('studies', ['w004', 'w014', 'w024'])];
}

export function warriorVerdict({ text, itemId, specsDir, existingDir, skipName, archived = false }) {
  const base = { stage: 'warrior', item_id: itemId };
  try {
    const spec = loadSpec(specsDir, itemId);
    const existing = loadExistingKeys(existingDir, { skipName });
    const { ok, errors, stats } = checkWarrior(text, { expectedId: itemId, spec, existing, archived, studies: archived ? [] : workedReferences() });
    return { ...base, accepted: ok, reason: errors[0], summary: statsSummary(itemId, stats), stats };
  } catch (error) {
    return { ...base, accepted: false, reason: safeText(error.message) };
  }
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(['gate', 'out', 'id', 'existing', 'specs'].map((key) => [key, { type: 'string' }])),
  });
  const out = values.out ? resolve(values.out) : null;
  let itemId;
  let verdict;
  try {
    const specsDir = resolve(values.specs ?? join(ROOT, 'desk/items'));
    const existingDir = resolve(values.existing ?? join(ROOT, 'warriors'));
    let file;
    let skipName;
    let gate;
    if (values.gate) {
      gate = parseStrictJson(readLimitedText(values.gate), { maxLength: MAX_BYTES, maxDepth: 4 });
      itemId = gate?.item_id;
      if (gate?.kind !== 'add' && gate?.kind !== 'remove') throw new Error('gate.json has an unknown kind');
      if (!isId(itemId) || gate.path !== `warriors/${itemId}.json`) throw new Error('gate.json must name a valid bay path and item id');
      if (gate.kind === 'remove') {
        const what = `removal of ${gate.path} by the desk`;
        summary(`### desk-check: ${what} accepted`);
        process.exit(finish(out, { stage: 'warrior', kind: 'remove', accepted: true, item_id: itemId, summary: what }));
      }
      if (!values.existing || !values.specs || gate.file !== 'submission.json') {
        throw new Error('the warrior step needs fixed base --existing and --specs paths and a gate-extracted submission.json');
      }
      file = join(dirname(values.gate), 'submission.json');
    } else {
      if (positionals.length !== 1) {
        console.log('usage: node tools/desk-check/warrior.mjs <warrior.json> [--id w004] [--existing warriors] [--specs desk/items]');
        process.exit(2);
      }
      [file] = positionals;
      const stem = basename(file, '.json');
      itemId = values.id ?? stem;
      if ((!values.id || isId(stem)) && basename(file) !== `${itemId}.json`) {
        throw new Error('file name must match the bay id and end in .json');
      }
      if (resolve(file) === join(existingDir, `${itemId}.json`)) skipName = `${itemId}.json`;
    }
    const text = readLimitedText(file, { nonExecutable: true });
    if (gate && (gate.bytes !== Buffer.byteLength(text) || gate.sha256 !== createHash('sha256').update(text).digest('hex'))) {
      throw new Error('gate record size or digest differs from the extracted file');
    }
    verdict = warriorVerdict({ text, itemId, specsDir, existingDir, skipName });
  } catch (error) {
    verdict = { stage: 'warrior', accepted: false, item_id: itemId, reason: safeText(error.message) };
  }
  summary(`### desk-check: warrior ${verdict.accepted ? 'accepted' : 'rejected'}\n\n    ${safeText(verdict.accepted ? verdict.summary : verdict.reason)}`);
  process.exit(finish(out, verdict));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
