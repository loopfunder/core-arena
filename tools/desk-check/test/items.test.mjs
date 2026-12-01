import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { loadProject, matchSlot } from '../lib/common.mjs';

const root = new URL('../../../', import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const itemsUrl = new URL('desk/items/', root);

test('project protects the base configuration and has only the 33 warrior bays', () => {
  const project = loadProject(new URL('desk/project.json', root));
  assert.equal(project.slug, 'core-arena');
  assert.equal(project.check_name, 'desk-check');
  assert.ok(project.protected.includes('warriors/index.json'));
  for (const path of ['tools/**', '.github/**', 'desk/**', 'src/**']) assert.ok(project.protected.includes(path));
  for (const id of ['w001', 'w009', 'w010', 'w030', 'w033']) {
    assert.equal(matchSlot(project, `warriors/${id}.json`)?.itemId, id);
  }
  for (const path of ['warriors/w000.json', 'warriors/w034.json', 'warriors/w100.json', 'warriors/W004.json', 'warriors/index.json']) {
    assert.equal(matchSlot(project, path), null);
  }
});

test('generated items are reproducible and have exactly ten bays in each tier', async () => {
  const { buildAllItems } = await import('../make-items.mjs');
  const { validateSpec } = await import('../warrior.mjs');
  const files = readdirSync(itemsUrl).sort();
  const items = buildAllItems();
  assert.equal(items.length, 33);
  assert.deepEqual(files, items.map(({ item_id }) => `${item_id}.json`));
  const tallies = new Map();
  for (const [i, item] of items.entries()) {
    assert.deepEqual(read(`desk/items/${item.item_id}.json`), item);
    assert.equal(validateSpec(item.spec), null);
    assert.equal(item.item_id, `w${String(i + 1).padStart(3, '0')}`);
    assert.equal(item.slot_path, `warriors/${item.item_id}.json`);
    assert.equal(item.check_kind, 'auto');
    assert.match(item.brief, /docs\/FORMAT.md/);
    assert.ok(item.acceptance.includes(String(item.spec.min_wins)));
    const {detail} = item;
    assert.deepEqual(Object.keys(detail).sort(), ['effort','needs','preview','summary','tier']);
    assert.ok(detail.summary.length >= 20 && detail.summary.length <= 600);
    assert.deepEqual(Object.keys(detail.effort).sort(), ['minutes','model','why']);
    assert.ok(Number.isInteger(detail.effort.minutes) && detail.effort.minutes >= 1 && detail.effort.minutes <= 600);
    assert.ok(['light','standard','heavy'].includes(detail.effort.model));
    assert.ok(detail.effort.why.length > 0 && detail.effort.why.length <= 200);
    assert.ok(['starter','standard','showcase'].includes(detail.tier));
    assert.equal(detail.preview, `thumbs/slot-${item.item_id}.svg`);
    assert.ok(detail.needs.length >= 1 && detail.needs.length <= 8);
    assert.ok(detail.needs.every(line => line.length > 0 && line.length <= 120 && !/[\r\n]/.test(line)));
    if (i > 2) tallies.set(item.points, (tallies.get(item.points) ?? 0) + 1);
  }
  assert.deepEqual([...tallies], [[1, 10], [3, 10], [6, 10]]);
});

test('desk words meet the title and label constraints', () => {
  const words = read('desk/words.json');
  assert.equal(words.slug, 'core-arena');
  assert.deepEqual(Object.keys(words).sort(), ['built_many', 'built_one', 'item_many', 'item_one', 'site_label', 'slug', 'summary', 'title', 'whole_name']);
  assert.match(words.summary, /^[A-Za-z0-9 -]+\. [A-Za-z0-9 -]+\.$/);
  for (const key of Object.keys(words).filter((key) => key !== 'summary')) {
    assert.match(words[key], /^[A-Za-z0-9 -]+$/);
    assert.ok(words[key].length <= (key === 'site_label' ? 40 : 30));
  }
});
