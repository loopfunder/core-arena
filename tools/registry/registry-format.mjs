#!/usr/bin/env node
import { credit, addedCredit } from './history.mjs';
import { makeThumbs } from '../make-thumbs.mjs';
import { isArchivedWarrior } from '../desk-check/template-check.mjs';
import { loadProject, readBaseJson } from '../desk-check/lib/common.mjs';
// Build the public roster. GitHub Pages runs this on main with full history
// so credit comes from the commit that added each file most recently.
// Use --no-history for a preview without repository metadata.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWarrior, ID_RE, loadSpec, parseWarriorData, readLimitedText, teachingPrograms } from '../desk-check/warrior.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export { handleFrom, parseLog } from './history.mjs';
export function authorFrom(record) {
  return credit(record, loadProject(join(ROOT, 'desk/project.json')).desk_bot_id);
}

// Entries carry file data and optional trusted addition metadata.
export function buildWarriorsIndex(entries, { specsDir = join(ROOT, 'desk/items') } = {}) {
  const reserved = new Set(readBaseJson(join(specsDir, '..', 'kit.json')).seedIds);
  const items = readdirSync(specsDir).filter(name => /^w[0-9]{3}\.json$/.test(name)).sort()
    .map(name => readBaseJson(join(specsDir, name)));
  const byId = new Map(items.map(item => [item.item_id, item]));
  const warriors = [];
  const skipped = [];
  for (const entry of [...entries].sort((a, b) => a.file.localeCompare(b.file))) {
    const id = entry.file.replace(/\.json$/, '');
    try {
      const spec = loadSpec(specsDir, id);
      const archived = isArchivedWarrior(specsDir, id, entry.text);
      const result = checkWarrior(entry.text, { expectedId: id, spec, archived });
      if (!result.ok) throw new Error(result.errors[0]);
      const { data } = parseWarriorData(entry.text, { expectedId: id });
      warriors.push({
        ...data, archived,
        author: authorFrom(entry) ?? 'unknown',
        preview: `thumbs/${id}.svg`,
        tier: byId.get(id).detail.tier,
        positions: spec.positions,
        min_wins: spec.min_wins,
        stats: result.stats,
      });
    } catch (error) {
      skipped.push({ file: entry.file, reason: error.message });
    }
  }
  const filled = new Set(warriors.map(warrior => warrior.id));
  const openSlots = items.filter(item => !filled.has(item.item_id) && !reserved.has(item.item_id));
  const editions = teachingPrograms();
  const studies = editions.map((edition, i) => {
    const data = JSON.parse(edition.text);
    const item = byId.get(data.id);
    const tierSlot = byId.get(['w004', 'w014', 'w024'][i]);
    const spec = {...item.spec, quality:tierSlot.spec.quality};
    const result = checkWarrior(edition.text, {
      expectedId:data.id, spec, studies:editions.filter(other => other !== edition),
    });
    if (!result.ok) throw new Error(`Teaching edition ${data.id}: ${result.errors[0]}`);
    return {...data, id:edition.name, sourceBay:data.id, author:'Core Arena',
      preview:`thumbs/${edition.name}.svg`, tier:tierSlot.detail.tier,
      positions:spec.positions, min_wins:spec.min_wins, stats:result.stats};
  });
  return { index: { version: 1, generated_by: 'tools/registry/build-warriors-index.mjs', warriors, openSlots, studies }, skipped };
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
  const check = process.argv.includes('--check');
  makeThumbs(ROOT, { check });
  if (check) {
    if (prev !== next) {
      console.log('warriors/index.json is out of date');
      process.exit(1);
    }
    return;
  }
  if (prev !== next) writeFileSync(target, next);
  console.log(`warriors/index.json: ${index.warriors.length} warriors${prev === next ? ' (unchanged)' : ''}`);
}
