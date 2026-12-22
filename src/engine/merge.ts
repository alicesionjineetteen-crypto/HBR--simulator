/** 効果表の「[単独発動]X」「X(宝珠なし)」などの行を、本体のスキル X にまとめる */
import data from '../data/sa_list.json' with { type: 'json' };
import type { Catalog, Grant } from './battle.ts';

const norm = (s: string) => s.normalize('NFKC').replace(/[\s・]/g, '');
const official = new Map((data as { name: string }[]).map((r) => [norm(r.name), r.name]));
const PREFIX = /^\[(単独発動|同時発動|バフ)\]/;
const ORB = /\(宝珠(あり|なし|強化なし)\)$/;

/** 1回の使用で同じ種類のバフが何重にも付かないよう、最も高いものだけ残す */
function dedupe(gs: Grant[]): Grant[] {
  const best = new Map<string, Grant>();
  gs.forEach((g, i) => {
    const k = g.side === 'enemy' ? `e${i}` : `${g.icon}/${g.element ?? ''}`;
    const prev = best.get(k);
    if (!prev || g.max > prev.max) best.set(k, { ...g, solo: g.solo || prev?.solo });
    else if (g.solo) best.set(k, { ...prev, solo: true });
  });
  return [...best.values()];
}

export function mergeAliases({ skills, grants }: Catalog): void {
  const names = new Map([...skills.keys()].map((n) => [norm(n), n]));
  // 宝珠違いは後に処理し、本体があれば捨てる(宝珠はキャラの育成で、別のスキルではない)
  const aliases = [...skills.values()].filter((r) => PREFIX.test(r.name) || (ORB.test(r.name) && !r.hitWeights.length))
    .sort((a, b) => Number(ORB.test(a.name)) - Number(ORB.test(b.name)));
  for (const rec of aliases) {
    const solo = rec.name.startsWith('[単独発動]');
    const base = rec.name.replace(PREFIX, '').replace(ORB, '');
    const own = (grants.get(rec.name) ?? []).map((g) => (solo && g.side !== 'enemy' ? { ...g, solo: true } : g));
    const target = names.get(norm(base)) ?? official.get(norm(base)) ?? base;
    const real = skills.get(target);
    if (!real) {
      skills.set(target, { ...rec, name: target });
      names.set(norm(target), target);
    }
    const have = grants.get(target) ?? [];
    // 本体に宝珠ありの値があるときは、宝珠違いの値は足さない
    const all = ORB.test(rec.name) && have.length ? have : dedupe([...have, ...own]);
    if (all.length) grants.set(target, all);
    skills.delete(rec.name);
    grants.delete(rec.name);
  }
}
