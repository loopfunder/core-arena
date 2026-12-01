// Local entry point shares the same verdict path as the base-branch checker.
import { createHash } from 'node:crypto';
import { readBaseJson } from './lib/common.mjs';
import { basename, join } from 'node:path';
import { warriorVerdict } from './warrior.mjs';

export function isArchivedWarrior(specsDir, itemId, text) {
  const archive = readBaseJson(join(specsDir, '..', 'legacy.json'));
  return Object.hasOwn(archive, itemId) && archive[itemId] === createHash('sha256').update(text).digest('hex');
}

export async function runTemplateCheck({ text, itemId, path, root, published = false }) {
  const specsDir = join(root, 'desk/items');
  return warriorVerdict({
    text,
    itemId,
    specsDir,
    archived: published && isArchivedWarrior(specsDir, itemId, text),
    existingDir: join(root, 'warriors'),
    skipName: basename(path),
  });
}
