#!/usr/bin/env node
// Build the public roster. GitHub Pages runs this on main with full history
// so credit comes from the commit that added each file most recently.
// Use --no-history for a preview without repository metadata.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWarrior, ID_RE, loadSpec, parseWarriorData, readLimitedText } from '../desk-check/warrior.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HANDLE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const NOREPLY_RE = /^(?:[0-9]+\+)?([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})@users\.noreply\.github\.com$/i;
const DESK_APP_RE = /^\d+\+loopfunder-desk\[bot\]@users\.noreply\.github\.com$/;
const BUILDER_LINE_RE = /^Builder: ~([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})$/;

export function handleFrom({ email, name }) {
  const m = NOREPLY_RE.exec(email ?? '');
  if (m) return m[1].toLowerCase();
  if (typeof name === 'string' && HANDLE_RE.test(name)) return name.toLowerCase();
  return null;
}

export function authorFrom({ email, name, message }) {
  if (DESK_APP_RE.test(email ?? '')) {
    for (const line of String(message ?? '').split(/\r?\n/)) {
      const m = BUILDER_LINE_RE.exec(line);
      if (m) return `~${m[1].toLowerCase()}`;
    }
  }
  return handleFrom({ email, name });
}

// git log output, one record per adding commit ("e-mail NUL name NUL message RS"), newest first
// (--topo-order: a commit is listed before its ancestors whatever its date says). The commit that
// added the file as it exists now is the first record.
export function parseLog(out) {
  const records = String(out).split('\x1e').map((r) => r.replace(/^\n/, '')).filter((r) => r.trim());
  const newest = records[0];
  if (!newest) return {};
  const [email, name, message] = newest.split('\0');
  return { email, name, message };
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
  try {
    return parseLog(execFileSync('git', ['log', '--topo-order', '--diff-filter=A', '--format=%ae%x00%an%x00%B%x1e', '--', `warriors/${file}`], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString());
  } catch {
    return {};
  }
}

function main() {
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
