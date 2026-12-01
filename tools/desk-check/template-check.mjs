// Local entry point shares the same verdict path as the base-branch checker.
import { basename, join } from 'node:path';
import { warriorVerdict } from './warrior.mjs';

export async function runTemplateCheck({ text, itemId, path, root }) {
  return warriorVerdict({
    text,
    itemId,
    specsDir: join(root, 'desk/items'),
    existingDir: join(root, 'warriors'),
    skipName: basename(path),
  });
}
