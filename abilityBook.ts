/**
 * 「S_A一覧」の行を、スタイル・キャラに結びつける(純粋関数)。
 * 既存のスタイル(styles.json)に無いスタイルは extraStyles として返す。
 */
import { styleKey } from './abilities.ts';
import type { AbilityEntry } from './abilities.ts';

export interface StyleRec {
  id: string; // styles.json の name(設定の保存キー)
  character: string;
  display: string; // 例: 「SS 閃光のサーキットバースト」
  rarity: string;
  element: string | null;
  ability: string | null; // 無凸のアビリティ
  ability3: string | null; // 3凸のアビリティ
}

export interface AbilityBook {
  styleEntries: (styleId: string | null) => AbilityEntry[];
  masterEntries: (character: string | null) => AbilityEntry[];
  extraStyles: StyleRec[];
  /** 資料の行 → スタイルID */
  styleIdOfRow: Map<AbilityEntry, string>;
}

export function buildAbilityBook(styles: StyleRec[], entries: AbilityEntry[]): AbilityBook {
  const baseStyleOf = new Map<string, string>(styles.filter((s) => s.rarity === 'ー').map((s) => [s.character, s.id]));
  const keyIndex = new Map<string, StyleRec[]>();
  for (const s of styles) {
    const k = `${s.character}|${styleKey(s.display)}`;
    if (!keyIndex.has(k)) keyIndex.set(k, []);
    keyIndex.get(k)!.push(s);
  }
  const matchStyle = (character: string, style: string): string | null => {
    if (style === '-' || style === character) return baseStyleOf.get(character) ?? null;
    const k = styleKey(style);
    const exact = keyIndex.get(`${character}|${k}`);
    if (exact?.length) return exact[0].id;
    if (k.length > 3) for (const s of styles) if (s.character === character) { const sk = styleKey(s.display); if (sk.includes(k) || k.includes(sk)) return s.id; }
    return null;
  };

  const extra = new Map<string, StyleRec>();
  const styleIdOfRow = new Map<AbilityEntry, string>();
  const byStyle = new Map<string, AbilityEntry[]>();
  const masterByChar = new Map<string, AbilityEntry[]>();
  for (const e of entries) {
    const r = e.row;
    if (r.rarity === 'マスター') {
      if (!masterByChar.has(r.character)) masterByChar.set(r.character, []);
      masterByChar.get(r.character)!.push(e);
      continue;
    }
    let id = matchStyle(r.character, r.style);
    if (!id) {
      id = `sa:${r.character}|${r.style}`;
      if (!extra.has(id)) extra.set(id, { id, character: r.character, display: `${r.rarity} ${r.style}`, rarity: r.rarity, element: null, ability: null, ability3: null });
    }
    styleIdOfRow.set(e, id);
    if (!byStyle.has(id)) byStyle.set(id, []);
    byStyle.get(id)!.push(e);
  }
  return {
    styleEntries: (id) => (id ? byStyle.get(id) ?? [] : []),
    masterEntries: (ch) => (ch ? masterByChar.get(ch) ?? [] : []),
    extraStyles: [...extra.values()],
    styleIdOfRow,
  };
}
