// Headless interaction checks on the Pages file layout. All desk and visitor traffic is intercepted.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launch, pageUrl, publishedPage, root } from './viewer-browser.mjs';
import { join } from 'node:path';
const read = async (path) => JSON.parse(await readFile(join(root, path), 'utf8'));
const source = await read('warriors/index.json');
const fixture = await read('test/fixtures/arena-activity.json');
const fake = `export async function join(project,{onChange}) {
  window.joined = project;
  onChange({enabled:true,count:2,selfKey:'aaaaaaaaaaaa',visitors:[
    {key:'aaaaaaaaaaaa',x:0,y:0}, {key:'bbbbbbbbbbbb',x:.23,y:.41,handle:'visitor'}]});
  return {active:true,move:p=>window.lastPoint=p,leave:()=>window.left=true};
}`;
for (const width of [375, 1440]) {
  const browser = await launch();
  try {
    let activity = structuredClone(fixture.activity),
      offline = false,
      timelineOffline = false,
      presenceMissing = false,
      timelineGets = 0;
    const urls = [], errors = [];
    const page = await publishedPage(browser, width, (route, url) => {
      urls.push(url);
      if (url.pathname === '/js/world-presence.js') {
        return presenceMissing
          ? route.abort()
          : route.fulfill({ contentType: 'text/javascript', body: fake });
      }
      if (url.pathname !== '/api/desk') return route.abort();
      if (url.searchParams.get('action') === 'activity') {
        return offline ? route.abort() : route.fulfill({ json: activity });
      }
      if (url.searchParams.get('action') === 'timeline') {
        timelineGets++;
        return timelineOffline ? route.abort() : route.fulfill({ json: fixture.timeline });
      }
      throw Error('Unexpected request');
    });
    page.on('pageerror', (e) => errors.push(e.message));
    const el = (id) => page.locator('#' + id);
    const bay = (id) => page.locator('[data-bay="' + id + '"]');
    const state = async (id, s) =>
      page.waitForFunction(
        ([id, s]) => document.querySelector('[data-bay="' + id + '"]')?.dataset.state === s,
        [id, s],
      );
    const since = '2026-12-01T19:00:00Z';
    const refresh = async () => {
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    };
    const seek = async (n) =>
      el('history-step').evaluate((s, n) => {
        s.value = n;
        s.dispatchEvent(new Event('input'));
      }, n);
    await page.goto(pageUrl);
    await state('w004', 'open');
    assert.equal(await page.locator('[data-bay]').count(), 33);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    for (const item of source.openSlots) {
      await bay(item.item_id).focus();
      await page.keyboard.press('Enter');
      assert.equal(await el('bay-title').textContent(), item.item_id.toUpperCase() + ' · ' + item.title);
      assert.equal(
        await el('bay-claim').getAttribute('href'),
        'https://loopfunder.com/help-build/core-arena?claim=' + item.item_id,
      );
      assert.equal(
        await el('bay-meta').textContent(),
        'Open · ' + item.detail.tier + ' · ' + item.detail.effort.minutes + ' min',
      );
      assert.equal(await el('bay-picture').getAttribute('src'), item.detail.preview);
      await el('bay-picture').evaluate((img) => img.decode());
      assert.ok(await el('bay-title').evaluate((node) => node === document.activeElement));
    }
    console.log(width + 'px: keyboard cards passed');
    assert.ok(!urls.some((u) => u.pathname.endsWith('world-presence.js')));
    await el('people').click();
    await el('people-count').filter({ hasText: '2 people here' }).waitFor();
    await bay('w024').focus();
    await page.waitForFunction(() => window.lastPoint?.slot === 'w024');
    assert.equal(await page.locator('#visitor-marks i').count(), 1);
    await el('people').click();
    await page.waitForFunction(() => window.left);
    assert.equal(await page.locator('#visitor-marks i').count(), 0);
    console.log(width + 'px: visitor controls passed');
    for (const s of ['claimed', 'submitted', 'checked', 'agreeing']) {
      activity.live = [{ state: s, item_id: 'w004', handle: '~ada', since }];
      await refresh();
      await state('w004', s);
      await bay('w004').click();
      assert.equal(await el('bay-claim').isVisible(), false);
      assert.ok((await el('bay-meta').textContent()).includes('~ada'));
      assert.ok((await el('happenings').textContent()).includes('~ada'));
      assert.equal(await bay('w004').evaluate((e) => getComputedStyle(e).animationName), 'none');
    }
    activity.live = [];
    activity.events = [{ kind: 'released', item_id: 'w004', seq: 201, at: since }];
    await refresh();
    await state('w004', 'open');
    activity.events = [{ kind: 'accepted', item_id: 'w004', seq: 202, at: since, handle: '~ada' }];
    await refresh();
    await state('w004', 'pending');
    assert.equal(await bay('w004').locator('img').isVisible(), false);
    page.catalogue = structuredClone(source);
    const newPiece = {
      ...source.warriors[0],
      id: 'w004',
      title: 'Arrival fixture',
      preview: source.warriors[0].preview,
    };
    page.catalogue.warriors.push(newPiece);
    page.catalogue.openSlots = source.openSlots.filter((s) => s.item_id !== 'w004');
    await refresh();
    await state('w004', 'built');
    await bay('w004').click();
    await el('warrior-name').filter({ hasText: 'Arrival fixture' }).waitFor();
    await el('step').click();
    assert.equal(await el('turn').textContent(), '0001');
    assert.match(await el('happenings').textContent(), /Placed by ~ada/);
    activity.events = [{ kind: 'removed', item_id: 'w004', seq: 203, at: since }];
    await refresh();
    await state('w004', 'open');
    assert.equal(await page.locator('#roster-list a[href="#w004"]').count(), 0);
    // The old publication still contains only the retired source. The world must
    // offer the actual bay brief even before the next open-slot index arrives.
    await bay('w004').click();
    assert.equal(await el('bay-claim').isVisible(), true);
    assert.match(await el('bay-meta').textContent(), /starter · 8 min/);
    console.log(width + 'px: live transitions passed');
    offline = true;
    page.catalogue = source;
    await refresh();
    await page.locator('#slot-list a[href$="claim=w004"]').waitFor();
    await el('history-link').click();
    await page.waitForFunction(() => +document.querySelector('#history-step').max > 0);
    assert.ok(page.url().includes('replay=1'));
    assert.equal(await page.locator('[data-bay][data-state=built]').count(), 0);
    // The fixture starts by placing and withdrawing W004. Published warriors
    // with no fixture date appear first, including arrivals since the recording.
    const recorded = new Set(fixture.timeline.items.map(row => row.item_id));
    const undated = source.warriors.filter(w => !recorded.has(w.id)).length;
    await seek(undated + 1);
    await state('w004', 'historical');
    await seek(undated + 2);
    await state('w004', 'vacant');
    await el('history-speed').selectOption('16');
    await el('history-play').click();
    await page.waitForFunction(() => {
      const s = document.querySelector('#history-step');
      return s.value === s.max;
    });
    assert.equal(await page.locator('[data-bay][data-state=built]').count(), source.warriors.length);
    assert.match(await el('history-caption').textContent(), /Present day/);
    await el('history-play').click();
    await el('history-play').click();
    await el('back-live').click();
    assert.ok(!page.url().includes('replay=1'));
    await state('w004', 'open');
    await bay('w014').click();
    await el('step').click();
    assert.equal(await el('turn').textContent(), '0001');
    await el('history-link').click();
    await el('history-step').waitFor();
    assert.equal(timelineGets, 1);
    await page.goto(pageUrl + '?replay=1');
    await page.waitForFunction(() => +document.querySelector('#history-step').max > 0);
    assert.equal(await page.locator('[data-bay][data-state=built]').count(), 0);
    await el('back-live').click();
    await page.evaluate(() => {
      location.hash = 'w024';
    });
    await el('bay-claim').waitFor();
    assert.match(await el('bay-title').textContent(), /W024/);
    // Select the built W014 sector of the actual memory ring.
    const ring = el('memory-map');
    await ring.scrollIntoViewIfNeeded();
    const r = await ring.boundingBox(), angle = (13.5 / 33) * 2 * Math.PI - Math.PI / 2;
    await ring.click({
      position: { x: r.width * (.5 + .482 * Math.cos(angle)), y: r.height * (.5 + .482 * Math.sin(angle)) },
    });
    await el('warrior-name').filter({ hasText: source.warriors.find((p) => p.id === 'w014').title })
      .waitFor();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pageUrl + '#w024');
    await el('bay-claim').waitFor();
    await el('people-count').filter({ hasText: '2 people here' }).waitFor();
    await el('people').click();
    presenceMissing = true;
    timelineOffline = true;
    await page.goto(pageUrl + '?replay=1');
    await el('history-source').filter({ hasText: 'Published order' }).waitFor();
    await page.waitForFunction(() => {
      const s = document.querySelector('#history-step');
      return +s.max > 0 && s.value === s.max;
    });
    await el('back-live').click();
    await el('people').filter({ hasText: 'Show visitors' }).waitFor();
    await bay('w024').click();
    await el('bay-claim').waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(), /!|\b(?:token|Sokoban|prize|cash|reward)\b/i);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    // Verify the timer itself at both widths rather than relying only on forced refreshes.
    offline = false;
    activity.live = [{ state: 'checked', item_id: 'w004', handle: '~ada', since }];
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install();
    await page.goto(pageUrl);
    await state('w004', 'checked');
    const reads = () => urls.filter((u) => u.searchParams.get('action') === 'activity').length;
    const before = reads();
    activity.live = [];
    await page.clock.fastForward(15010);
    await state('w004', 'open');
    assert.equal(reads(), before + 1);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.fastForward(60000);
    assert.equal(reads(), before + 1);
    assert.deepEqual(errors, []);
    assert.ok(urls.some((u) => u.searchParams.get('since') === fixture.activity.cursor));
    console.log(
      width + 'px: ' + source.openSlots.length +
        ' keyboard claim cards, live ring and roster transitions, presence, offline publication, replay and live return passed',
    );
  } finally {
    await browser.close();
  }
}
