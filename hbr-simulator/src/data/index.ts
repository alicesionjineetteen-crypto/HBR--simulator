import skills from './skills.json';
import effects from './effects.json';
import debuffs from './debuffs.json';
import enemies from './enemies.json';
import styles from './styles.json';
import { buildCatalog } from '../engine/catalog.ts';

export const catalog = buildCatalog({ skills: skills as any, effects: effects as any, debuffs: debuffs as any });
// (資料の効果文はこのファイルの末尾で catalog に結びつける)

export interface EnemyRecord {
  name: string;
  dp: number;
  hp: number;
  dr: number;
  destructionCap: number;
  stat: number;
  category: string;
  affinity: Record<string, number>;
  initialDestruction: number | null;
  threshold: number | null;
  ratioMaxMin: number | null;
}
export const enemyList = enemies as unknown as EnemyRecord[];

/** 敵データは異時層EXのみ表示する(それ以外は仮想敵で自由に設定する) */
export const exEnemies: EnemyRecord[] = enemyList.filter((e) => e.name.startsWith('異時層EX'));

import type { StyleRec } from '../engine/abilityBook.ts';
export type { StyleRec };

/** レアリティのあるスタイルだけ(空行・集計用の行は除く)。キャラごとの並びは元データの順 */
export const styleList: StyleRec[] = (styles as any[])
  .filter((s) => s.rarity && s.character)
  .map((s) => ({
    id: s.name,
    character: s.character,
    display: s.rarity === 'ー' ? '基本(スタイルなし)' : s.display ?? s.name,
    rarity: s.rarity,
    element: s.element ?? null,
    ability: s.abilityBase && s.abilityBase !== '-' ? s.abilityBase : null,
    ability3: s.ability3 ?? null,
  }));

export const characters: string[] = Array.from(new Set(styleList.map((s) => s.character)));
export const stylesOf = (character: string): StyleRec[] => styleList.filter((s) => s.character === character);
export const styleById = new Map(styleList.map((s) => [s.id, s]));

/** キャラ固有のOD増加パッシブ(パッシブ表の基本行): 自己=自分のスキルのみ / 全体=前衛全員のスキル */
export const characterOd: Record<string, { pct: number; scope: 'self' | 'all' }> = Object.fromEntries(
  (styles as any[])
    .filter((s) => s.rarity === 'ー' && typeof s.element === 'number' && (s.orbType === '自己' || s.orbType === '全体'))
    .map((s) => [s.character, { pct: s.element as number, scope: s.orbType === '全体' ? 'all' : 'self' }]),
);

// ───────── アビリティ・スキル効果文(S_A一覧) ─────────
import saList from './sa_list.json';
import { buildEntries } from '../engine/abilities.ts';
import type { SaRow } from '../engine/abilities.ts';
import { buildAbilityBook } from '../engine/abilityBook.ts';

export const saEntries = buildEntries(saList as SaRow[]);
/** 資料にだけあるスタイルを styleList / characters / styleById に追加し、スタイル・キャラごとのアビリティ表を作る */
export const abilityBook = buildAbilityBook(styleList, saEntries);
for (const s of abilityBook.extraStyles) {
  styleList.push(s);
  if (!characters.includes(s.character)) characters.push(s.character);
  styleById.set(s.id, s);
}
export const styleEntries = abilityBook.styleEntries;
export const masterEntries = abilityBook.masterEntries;

import { attachSaTexts } from '../engine/catalog.ts';
attachSaTexts(catalog, saEntries);

/** キャラの部隊(31E など)。「○部隊の全能力+N」の対象判定に使う */
export const characterUnit: Record<string, string> = {};
for (const e of saEntries) if (e.row.unit && !characterUnit[e.row.character]) characterUnit[e.row.character] = e.row.unit;
