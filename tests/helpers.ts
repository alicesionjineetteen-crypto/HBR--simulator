/** テスト用(Node)。ブラウザ側は src/data/index.ts を使う */
import { readFileSync } from 'node:fs';
import { buildCatalog } from '../src/engine/catalog.ts';
import type { Catalog } from '../src/engine/battle.ts';

type Row = Record<string, any>;

export function loadCatalog(dir = new URL('../src/data/', import.meta.url).pathname): Catalog {
  const read = (f: string) => JSON.parse(readFileSync(dir + f, 'utf-8'));
  return buildCatalog({ skills: read('skills.json'), effects: read('effects.json'), debuffs: read('debuffs.json') });
}

export function loadEnemies(dir = new URL('../src/data/', import.meta.url).pathname): Row[] {
  return JSON.parse(readFileSync(dir + 'enemies.json', 'utf-8'));
}
