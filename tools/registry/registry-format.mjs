#!/usr/bin/env node
import { credit, addedCredit } from './history.mjs';
import { loadProject } from '../desk-check/lib/common.mjs';
// Build the public roster. GitHub Pages runs this on main with full history
// so credit comes from the commit that added each file most recently.
// Use --no-history for a preview without repository metadata.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWarrior, ID_RE, loadSpec, parseWarriorData, readLimitedText } from '../desk-check/warrior.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export { handleFrom, parseLog } from './history.mjs';
export function authorFrom(record) {
  return credit(record, loadProject(join(ROOT, 'desk/project.json')).desk_bot_id);
}

// Entries carry file data and optional trusted addition metadata.
export function buildWarriorsIndex(entries, { specsDir = join(ROOT, 'desk/items') } = {}) {
  const warriors = [];
  const skipped = [];
  for (const entry of [...entries].sort((a, b) => a.file.localeCompare(b.file))) {
    const id = entry.file.replace(/\.json$/, '');
    try {
      const spec = loadSpec(specsDir, id);
      const result = checkWarrior(entry.text, { expectedId: id, spec });
      if (!result.ok) throw new Error(result.errors[0]);
      const { data } = parseWarriorData(entry.text, { expectedId: id });
      warriors.push({
        ...data,
        author: authorFrom(entry) ?? 'unknown',
        positions: spec.positions,
        min_wins: spec.min_wins,
        stats: result.stats,
      });
    } catch (error) {
      skipped.push({ file: entry.file, reason: error.message });
    }
  }
  return { index: { version: 1, generated_by: 'tools/registry/build-warriors-index.mjs', warriors }, skipped };
}

export function serialize(index) {
  return `${JSON.stringify(index, null, 2)}\n`;
}

export function addedBy(file, cwd = ROOT) {
  return addedCredit("warriors/" + file, cwd);
}

export function main() {
  const dir = join(ROOT, 'warriors');
  const files = readdirSync(dir).filter((name) => name.length === 9 && name.endsWith('.json') && ID_RE.test(name.slice(0, 4)));
  const noHistory = process.argv.includes('--no-history');
  const entries = files.map((file) => ({
    file,
    text: readLimitedText(join(dir, file)),
    ...(noHistory ? {} : addedBy(file)),
  }));
  const { index, skipped } = buildWarriorsIndex(entries);
  if (skipped.length) {
    for (const { file, reason } of skipped) console.error(`invalid roster entry ${file}: ${reason}`);
    process.exitCode = 1;
    return;
  }
  const next = serialize(index);
  const target = join(dir, 'index.json');
  let prev = '';
  try {
    prev = readFileSync(target, 'utf8');
  } catch {}
  if (process.argv.includes('--check')) {
    if (prev !== next) {
      console.log('warriors/index.json is out of date');
      process.exit(1);
    }
    return;
  }
  if (prev !== next) writeFileSync(target, next);
  console.log(`warriors/index.json: ${index.warriors.length} warriors${prev === next ? ' (unchanged)' : ''}`);
}
