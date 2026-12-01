// Public card fields for a withdrawal that arrives before the next registry build.
import { readdir, readFile, writeFile } from 'node:fs/promises';

export async function packCards() {
  const root = new URL('../desk/', import.meta.url);
  const { seedIds } = JSON.parse(await readFile(new URL('kit.json', root), 'utf8'));
  const cards = {};
  for (const file of (await readdir(new URL('items/', root))).sort()) {
    if (!/^w\d{3}\.json$/.test(file)) continue;
    const { item_id, title, detail } = JSON.parse(await readFile(new URL('items/' + file, root), 'utf8'));
    if (!seedIds.includes(item_id)) {
      cards[item_id] = { title, tier: detail.tier, minutes: detail.effort.minutes, summary: detail.summary };
    }
  }
  return cards;
}

if (import.meta.main) {
  const cards = await packCards();
  await writeFile(new URL('../src/bay-cards.json', import.meta.url), JSON.stringify(cards, null, 2) + '\n');
}
