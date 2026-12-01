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
  assert.match(index, /<a[^>]+href="https:\/\/loopfunder.com\/help-build\/core-arena">Add a piece with your own agent<\/a>/);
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

async function openPlayer(t, { observeResize = true, hash = '', files = ['w001.json', 'w002.json'] } = {}) {
  const { buildWarriorsIndex } = await import('../tools/registry/build-warriors-index.mjs');
  const { index } = buildWarriorsIndex(files.map((file) => ({ file, text: read('warriors/' + file) })));
  const url = new URL('https://example.test/projects/core-arena/' + hash);
  class Element extends EventTarget {
    value = '';
    setAttribute() {}
    removeAttribute() {}
    replaceChildren() {}
    append() {}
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
  await import('../src/main.js?' + new URLSearchParams({ observeResize, hash, files }));
  await new Promise(setImmediate);
  return { get, requests, navigate(fragment) {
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
