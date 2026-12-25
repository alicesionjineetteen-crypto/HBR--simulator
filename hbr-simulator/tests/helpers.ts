/** テスト用(Node)。ブラウザ側は src/data/index.ts を使う */
import { readFileSync } from 'node:fs';
import { attachSaTexts, buildCatalog } from '../src/engine/catalog.ts';
import { buildEntries } from '../src/engine/abilities.ts';
import { buildAbilityBook } from '../src/engine/abilityBook.ts';
import type { Catalog } from '../src/engine/battle.ts';

type Row = Record<string, any>;

const DIR = new URL('../src/data/', import.meta.url).pathname;
const read = (f: string) => JSON.parse(readFileSync(DIR + f, 'utf-8'));

/** withTexts=true で、資料(S_A一覧)の効果文もスキルに結びつける */
export function loadCatalog(withTexts = false): Catalog {
  const cat = buildCatalog({ skills: read('skills.json'), effects: read('effects.json'), debuffs: read('debuffs.json') });
  if (withTexts) attachSaTexts(cat, buildEntries(read('sa_list.json')));
  return cat;
}

export const loadSaEntries = () => buildEntries(read('sa_list.json'));

/** 資料と既存スタイルの結びつけ(styles.json の rarity が空でない行だけがスタイル) */
export function loadAbilityBook() {
  const styles = read('styles.json')
    .filter((s: any) => s.rarity && s.character)
    .map((s: any) => ({ id: s.name, character: s.character, display: s.rarity === 'ー' ? '基本(スタイルなし)' : s.display ?? s.name, rarity: s.rarity, element: s.element ?? null, ability: null, ability3: null }));
  const entries = loadSaEntries();
  return { styles, entries, book: buildAbilityBook(styles, entries) };
}

export const loadEnemies = (): Row[] => read('enemies.json');
