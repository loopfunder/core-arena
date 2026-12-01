// Capture the actual Pages viewer at each scrub position. No server or application dependencies.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { args, launch, pageUrl, publishedPage, root } from './viewer-browser.mjs';

const browser = await launch();
let temp, encoder;
try {
  // A recorded timeline makes a past capture reproducible. Otherwise allow the
  // public timeline and activity GETs. The viewer handles unavailable history itself.
  const recorded = args.recording && JSON.parse(await readFile(args.recording, 'utf8'));
  const page = await publishedPage(browser, 1440, (route, url) => {
    if (
      url.origin === 'https://loopfunder.com' && url.pathname === '/api/desk' &&
      ['timeline', 'activity'].includes(url.searchParams.get('action')) &&
      url.searchParams.get('project') === 'core-arena'
    ) {
      return recorded ? route.fulfill({ json: recorded[url.searchParams.get('action')] }) : route.continue();
    }
    return route.abort();
  });
  await page.goto(pageUrl + '?replay=1');
  const scrub = page.locator('#history-step');
  await page.waitForFunction(() => Number(document.querySelector('#history-step').max) > 0);
  const steps = Number(await scrub.getAttribute('max'));
  const out = resolve(root, args.out);
  await mkdir(out, { recursive: true });
  temp = await mkdtemp(join(out, '.arena-render-'));
  const world = page.locator('#bay-world');
  // Keep every frame the same size even when a longer date wraps.
  await page.addStyleTag({ content: '#history-caption{min-height:4em} #bay-focus{visibility:hidden}' });
  const fps = 16, frames = Math.min(640, steps * 4);
  encoder = spawn('ffmpeg', [
    '-v',
    'error',
    '-f',
    'image2pipe',
    '-framerate',
    String(fps),
    '-vcodec',
    'mjpeg',
    '-i',
    'pipe:0',
    '-vf',
    'pad=ceil(iw/2)*2:ceil(ih/2)*2',
    '-c:v',
    'libvpx-vp9',
    '-pix_fmt',
    'yuv420p',
    '-b:v',
    '0',
    '-crf',
    '32',
    join(temp, 'replay.webm'),
  ], { stdio: ['pipe', 'ignore', 'inherit'] });
  const done = once(encoder, 'close');
  done.catch(() => {});
  encoder.stdin.on('error', () => {});
  let last = -1, picture;
  for (let i = 0; i <= frames + fps; i++) {
    const n = Math.min(steps, Math.floor(i * steps / frames));
    if (n !== last) {
      await scrub.evaluate((s, v) => {
        s.value = v;
        s.dispatchEvent(new Event('input'));
      }, n);
      await page.evaluate(async () =>
        Promise.all([...document.querySelectorAll('#bay-rack img:not([hidden])')].map((img) => img.decode()))
      );
      picture = await world.screenshot({
        type: 'jpeg',
        quality: 91,
        path: n === steps ? join(temp, 'replay.jpg') : undefined,
      });
      last = n;
    }
    await new Promise((ok, fail) => encoder.stdin.write(picture, (err) => err ? fail(err) : ok()));
  }
  encoder.stdin.end();
  const [code] = await done;
  if (code !== 0) throw Error('Video encoding failed');
  for (const file of ['replay.jpg', 'replay.webm']) await rename(join(temp, file), join(out, file.replace('replay', 'arena-history')));
  console.log('Rendered ' + steps + ' steps in ' + out);
} finally {
  encoder?.stdin.destroy();
  if (encoder && encoder.exitCode === null) encoder.kill();
  await browser.close();
  if (temp) await rm(temp, { recursive: true, force: true });
}
