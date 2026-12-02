import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('the arena has a relative entry point and native accessible controls', () => {
  const index = read('index.html');
  assert.match(index, /<h1>Core Arena<\/h1>/);
  assert.match(index, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(index, /<script type="module" src="\.\/src\/main.js">/);
  assert.match(index, /<canvas[^>]+aria-describedby="[^"]+"/);
  assert.match(index, /<a[^>]+href="https:\/\/loopfunder.com\/help-build\/core-arena">Choose an open bay<\/a>/);
  assert.match(index, /<a[^>]+href="#roster"/);
  for (const id of ['opponent', 'offset', 'first']) {
    assert.match(index, new RegExp(`<label[^>]+for="${id}"`));
    assert.match(index, new RegExp(`<select[^>]+id="${id}"`));
  }
  for (const id of ['play', 'step', 'restart']) assert.match(index, new RegExp(`<button[^>]+id="${id}"`));
  const js = read('src/main.js');
  assert.match(js, /from '\.\/vm.js'/);
  assert.match(js, /warriors\/index\.json/);
  assert.match(js, /hashchange/);
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|\beval\(/);
  assert.match(read('src/style.css'), /prefers-reduced-motion/);
});

test('the introduction explains bays and match replays and sends builders straight to the board', () => {
  const intro = read('index.html').split('<section id="bay-world"')[0].split('<h1>Core Arena</h1>')[1];
  assert.match(intro, /bay is a spot for one tiny program/i);
  assert.match(intro, /match replay shows two programs taking turns/i);
  assert.match(intro, /href="https:\/\/loopfunder\.com\/help-build\/core-arena">Add your program<\/a>/);
  assert.match(read('index.html'), /Your name stays with your program on the roster and on your contributor page/);
});

async function openPlayer(t, { observeResize = true, hash = '', files = ['w001.json', 'w002.json'], slots, studies = [] } = {}) {
  const { buildWarriorsIndex } = await import('../tools/registry/build-warriors-index.mjs');
  const { index, skipped } = buildWarriorsIndex(files.map((file) => ({ file, text: read('warriors/' + file), email: 'roster-fixture@users.noreply.github.com' })));
  assert.deepEqual(skipped, []);
  if (slots) index.openSlots = slots;
  index.studies = studies;
  const url = new URL('https://example.test/projects/core-arena/' + hash);
  class Element extends EventTarget {
    value = '';
    setAttribute() {}
    removeAttribute() {}
    children = [];
    replaceChildren(...nodes) { this.children = nodes; }
    append(...nodes) { this.children.push(...nodes); }
    getContext() { return null; }
  }
  const elements = new Map();
  function get(id) {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  }
  const window = new EventTarget();
  const requests = [];
  function install(name, value) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  install('document', { getElementById: get, createElement: () => new Element() });
  install('window', window);
  install('location', url);
  install('matchMedia', () => ({ matches: false }));
  install('ResizeObserver', observeResize ? class { observe() {} } : undefined);
  install('fetch', async (relative) => {
    requests.push(new URL(relative, url).pathname);
    return { ok: true, json: async () => index };
  });
  await import('../src/main.js?' + new URLSearchParams({ observeResize, hash, files, studies: studies.map(study => study.id), slots: slots?.map(slot => slot.item_id) }));
  await new Promise(setImmediate);
  return { get, index, requests, navigate(fragment) {
    url.hash = fragment;
    window.dispatchEvent(new Event('hashchange'));
  } };
}

test('Back from a warrior link restores the initial match at the bare subpath', async (t) => {
  const page = await openPlayer(t);
  assert.deepEqual(page.requests, ['/projects/core-arena/warriors/index.json']);
  assert.equal(page.get('warrior-name').textContent, 'First Strike');
  page.navigate('#w002');
  assert.equal(page.get('warrior-name').textContent, 'Crossrail');
  page.get('step').dispatchEvent(new Event('click'));
  assert.equal(page.get('turn').textContent, '0001');
  page.navigate('#roster');
  assert.equal(page.get('warrior-name').textContent, 'Crossrail');
  page.navigate('#w002');
  page.navigate('');
  assert.equal(page.get('warrior-name').textContent, 'First Strike');
  assert.equal(page.get('turn').textContent, '0000');
});

test('a phone without ResizeObserver can open and step a linked match', async (t) => {
  const page = await openPlayer(t, { observeResize: false, hash: '#w002' });
  assert.equal(page.get('warrior-name').textContent, 'Crossrail');
  assert.equal(page.get('step').disabled, false);
  page.get('step').dispatchEvent(new Event('click'));
  assert.equal(page.get('turn').textContent, '0001');
});

test('phone selectors use at least the default font size', () => {
  assert.match(read('src/style.css'), /@media \(max-width: 760px\)\s*\{[^@]*?\bselect\s*\{[^}]*font-size:\s*1rem\b/);
});

test('the share control copies the selected program at the deployment subpath', async (t) => {
  const page = await openPlayer(t, { hash: '#w001' });
  const writes = [];
  const original = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => writes.push(text) } });
  t.after(() => original ? Object.defineProperty(globalThis.navigator, 'clipboard', original) : delete globalThis.navigator.clipboard);
  page.navigate('#w002');
  page.navigate('#roster');
  page.get('copy-link').dispatchEvent(new Event('click'));
  await new Promise(setImmediate);
  assert.deepEqual(writes, ['https://example.test/projects/core-arena/#w002']);
});

test('an empty catalogue invites the first program instead of reporting a load error', async (t) => {
  const page = await openPlayer(t, { files: [] });
  assert.match(page.get('load-status').textContent, /waiting for the first program/i);
  assert.equal(page.get('instrument').hidden, true);
});


test('a linked replay displays its opening and every roster card carries its plate', async t => {
  const page = await openPlayer(t, { hash: '#w002' });
  assert.match(page.get('opening-note').textContent, /Crossrail.*Copper Needle.*cell/i);
  for (const [position, item] of page.get('roster-list').children.entries()) {
    assert.equal(item.children[0].children[0].src, `thumbs/w00${position + 1}.svg`);
  }
  page.navigate('#w001');
  assert.match(page.get('opening-note').textContent, /First Strike.*Five-Step Stride.*cell/i);
});

test('an open bay keeps its illustration, needs and effort together with the contribution link', async t => {
  const detail = { tier: 'showcase', summary: 'Split the two firing lanes. Cover four start radii.', effort: { minutes: 30, model: 'heavy', why: 'Tune the two lanes.' }, preview: 'thumbs/slot-w024.svg', needs: ['Cover four radii.'] };
  const page = await openPlayer(t, { files: [], slots: [{ item_id: 'w024', title: 'Two lanes', detail }] });
  const card = page.get('slot-list').children[0];
  const nodes = [];
  function visit(node) { nodes.push(node); node.children.forEach(visit); }
  visit(card);
  assert.ok(nodes.some(node => node.src === detail.preview));
  for (const copy of [detail.summary, detail.effort.why, ...detail.needs, 'showcase', '30 min', 'heavy effort']) {
    assert.ok(nodes.some(node => node.textContent?.includes(copy)), copy);
  }
  assert.ok(nodes.some(node => node.href === 'https://loopfunder.com/help-build/core-arena?claim=w024' && node.textContent === 'Claim this spot'));
});


test('catalogue navigation and tier selection track the generated index', async t => {
  const files = ['w001.json', 'w002.json', 'w003.json'];
  const { get, navigate, index } = await openPlayer(t, { files });
  for (const warrior of index.warriors) {
    navigate('#' + warrior.id);
    assert.equal(get('warrior-name').textContent, warrior.title);
    assert.equal(get('source').textContent, warrior.program);
    assert.ok(get('opening-note').textContent.includes(warrior.title));
    assert.ok(get('qualification').textContent.includes(`${warrior.stats.wins} wins in ${warrior.stats.matches} matches`));
    assert.equal(get('scorecard').children.length, warrior.stats.benchmarks.length);
    assert.equal(get('byline').textContent, warrior.author === 'unknown' ? 'Author unavailable' : 'By ' + warrior.author);
  }
  const control = get('slot-tier');
  for (const tier of ['', 'starter', 'standard', 'showcase']) {
    control.value = tier;
    control.dispatchEvent(new Event('change'));
    const expected = index.openSlots.filter(item => !tier || item.detail.tier === tier);
    const shown = get('slot-list').children;
    assert.equal(shown.length, expected.length);
    assert.equal(get('no-slots').hidden, expected.length > 0);
    for (const [position, card] of shown.entries()) {
      const { detail } = expected[position];
      assert.equal(card.children[0].src, detail.preview);
      assert.ok(card.children[1].children.some(child => child.textContent === detail.summary));
    }
  }
});


test('teaching editions open with the showcase and stay outside the credited roster', async t => {
  const source = JSON.parse(read('warriors/w001.json'));
  const studies = ['starter', 'standard', 'showcase'].map((tier, i) => ({
    ...source, id: `study-w00${i + 1}`, title: `Teaching edition ${i + 1}`, tier,
    sourceBay: `w00${i + 1}`, min_wins: 1, author: 'Core Arena',
    stats: { wins: 3, matches: 8, benchmarks: [{ id: 'stride', wins: 3, draws: 2, losses: 3 }] },
  }));
  const page = await openPlayer(t, { studies });
  assert.equal(page.get('warrior-name').textContent, 'Teaching edition 3');
  assert.equal(page.get('roster-count').textContent, '2 warriors');
  assert.equal(page.get('study-list').children.length, studies.length);
  for (const study of studies) {
    page.navigate('#' + study.id);
    assert.equal(page.get('warrior-name').textContent, study.title);
    assert.match(page.get('byline').textContent, /Core Arena.*teaching edition/i);
    assert.equal(page.get('opponent').value, 'stride');
    assert.equal(page.get('source').textContent, source.program);
    page.get('step').dispatchEvent(new Event('click'));
    assert.equal(page.get('turn').textContent, '0001');
  }
  page.navigate('#w001');
  assert.equal(page.get('warrior-name').textContent, 'First Strike');
  page.navigate('');
  assert.equal(page.get('warrior-name').textContent, 'Teaching edition 3');
});

test('a credited showcase warrior opens the replay ahead of the teaching editions', async t => {
  const source = JSON.parse(read('warriors/w001.json'));
  const studies = ['starter', 'standard', 'showcase'].map((tier, i) => ({
    ...source, id: `study-w00${i + 1}`, title: `Teaching edition ${i + 1}`, tier,
    sourceBay: `w00${i + 1}`, min_wins: 1, author: 'Core Arena',
    stats: { wins: 3, matches: 8, benchmarks: [{ id: 'stride', wins: 3, draws: 2, losses: 3 }] },
  }));
  const page = await openPlayer(t, { files: ['w001.json', 'w030.json'], studies });
  const showcase = JSON.parse(read('warriors/w030.json'));
  assert.equal(page.get('warrior-name').textContent, showcase.title);
  page.navigate('#study-w003');
  assert.equal(page.get('warrior-name').textContent, 'Teaching edition 3');
});
