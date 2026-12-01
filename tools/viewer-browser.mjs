// Optional developer tools only. Serve the same public paths as the Pages assembly.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const origin = 'http://arena.test';
export const prefix = '/projects/core-arena/';
export const pageUrl = origin + prefix;
const types = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  svg: 'image/svg+xml',
  jpg: 'image/jpeg',
  png: 'image/png',
};
export const args = parseArgs({
  options: {
    playwright: { type: 'string', default: 'playwright' },
    chromium: { type: 'string' },
    'single-process': { type: 'boolean' },
    recording: { type: 'string' },
    out: { type: 'string', default: 'shots' },
  },
}).values;
export async function launch() {
  const { chromium } = createRequire(import.meta.url)(args.playwright);
  return chromium.launch({
    headless: true,
    executablePath: args.chromium,
    args: args['single-process'] ? ['--single-process', '--disable-gpu'] : [],
  });
}

export async function publishedPage(browser, width, remote, reducedMotion = 'reduce') {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    reducedMotion,
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(8000);
  await page.route('**/*', async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() !== 'GET') return route.abort();
    if (url.origin !== origin) return remote(route, url);
    if (!url.pathname.startsWith(prefix)) return route.fulfill({ status: 404, body: 'Outside site' });
    const file = url.pathname.slice(prefix.length) || 'index.html';
    if (!/^(?:index\.html|LICENSE(?:-WARRIORS)?|NOTICE|(?:src|warriors|thumbs|shots)\/[\w.-]+)$/.test(file)) {
      return route.fulfill({ status: 404, body: 'Outside publication' });
    }
    if (file === 'warriors/index.json' && page.catalogue) return route.fulfill({ json: page.catalogue });
    try {
      return await route.fulfill({
        body: await readFile(resolve(root, file)),
        contentType: types[file.split('.').at(-1)] || 'text/plain',
      });
    } catch {
      return route.fulfill({ status: 404, body: 'Missing published file' });
    }
  });
  return page;
}
