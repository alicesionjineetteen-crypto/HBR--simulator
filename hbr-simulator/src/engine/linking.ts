/** スキルを持ち主に紐づける。EX・汎用などはキャラ共通、「専用」はそのスタイルだけ */
import data from '../data/sa_list.json' with { type: 'json' };
import type { Catalog, Member } from './battle.ts';

const norm = (s: string) => s.normalize('NFKC').replace(/[\s・]/g, '');
type Row = { character: string; style: string; kind: string; name: string };
const rows = (data as Row[]).filter((r) => r.kind.includes('スキル') && !r.kind.startsWith('パッシブ'));
const byName = new Map<string, Row[]>();
for (const r of rows) byName.set(norm(r.name), [...(byName.get(norm(r.name)) ?? []), r]);

// styles.json 側の表記ゆれ
const SPELLING: Record<string, string> = { GloriousBlades: 'GloriusBlades', TAKEYOURHEART: 'TAKEYOURHART' };
const sameStyle = (styleId: string | null | undefined, style: string) => !!styleId && norm(styleId).includes(SPELLING[norm(style)] ?? norm(style));
const listedRows = (name: string, character: string) =>
  (byName.get(norm(name)) ?? byName.get(norm(name.replace(/\([^()]*\)$/, ''))))?.filter((r) => r.character === character);

/** そのキャラの別スタイルの専用スキル(ジェネライズしていなければ使えない) */
export function isLocked(name: string, m: Pick<Member, 'character' | 'styleId'>): boolean {
  if (!m.character) return false;
  const own = listedRows(name, m.character);
  return !!own?.length && own.every((r) => r.kind.startsWith('専用') && !sameStyle(m.styleId, r.style));
}

/** ジェネライズ済みかはデータに無いので、locked を指定したときは別スタイルの専用だけを返す */
export function skillsFor(m: Pick<Member, 'character' | 'styleId'>, cat: Catalog, orbs = false, locked = false): string[] {
  const out: string[] = [];
  for (const rec of cat.skills.values()) {
    if (rec.orb) { if (orbs && !locked) out.push(rec.name); continue; }
    if (!m.character) continue;
    const own = listedRows(rec.name, m.character);
    const known = byName.has(norm(rec.name)) || byName.has(norm(rec.name.replace(/\([^()]*\)$/, '')));
    const mine = known ? !!own?.length : rec.user === m.character;
    if (mine && isLocked(rec.name, m) === locked) out.push(rec.name);
  }
  return out;
}

/** 「(超ダウン中)」のように条件が付いた項目。条件を判定できないので、初めは候補から外す */
export const isConditional = (name: string) => /[(\[【（]/.test(name.replace(/\(\+\)/g, ''));
