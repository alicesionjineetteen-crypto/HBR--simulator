/** 使用回数で効果が変わるスキルを1つにまとめ、回数に応じた段階を自動で選ぶ */
import type { Catalog, SkillRec } from './battle.ts';

const TAG = /(?:\((初回|\d回目(?:以降|～|~)?)\)|\[(初回|\d回目(?:以降|～|~)?)\]|【(初回|\d回目(?:以降|～|~)?)】)/;

export function mergeStages({ skills, grants }: Catalog): void {
  const groups = new Map<string, { from: number; key: string }[]>();
  for (const name of skills.keys()) {
    const m = TAG.exec(name);
    if (!m) continue;
    const tag = m[1] ?? m[2] ?? m[3];
    // 「アクロマ…(初回)(+)」の (+) は進化版の表記なので外してまとめる
    const base = name.replace(TAG, '').replace('(+)', '+').trim();
    const list = groups.get(base) ?? [];
    list.push({ from: tag === '初回' ? 1 : Number(tag[0]), key: name });
    groups.set(base, list);
  }
  for (const [base, list] of groups) {
    const real = skills.get(base);
    list.sort((a, b) => a.from - b.from);
    // 「初回」だけの項目は、2回目以降を本体の効果にする。本体が無ければ分けたままにする
    if (list.length === 1 && !real) continue;
    if (list.length === 1) list.push({ from: 2, key: base });
    const main = real ?? skills.get(list[list.length - 1].key)!;
    const own = grants.get(base) ?? [];
    const stages = list.map(({ from, key }) => {
      const v = skills.get(key)!;
      const rec: SkillRec = real && !v.hitWeights.length ? real : v;
      const gs = grants.get(key) ?? [];
      const key2 = `${base}#${from}`;
      grants.set(key2, key === base ? own : [...gs, ...own.filter((o) => !gs.some((g) => g.icon === o.icon && g.element === o.element))]);
      return { from, key: key2, rec };
    });
    for (const { key } of list) if (key !== base) { skills.delete(key); grants.delete(key); }
    skills.set(base, { ...main, name: base, stages });
    grants.set(base, stages[stages.length - 1] ? grants.get(stages[stages.length - 1].key)! : own);
  }
}
