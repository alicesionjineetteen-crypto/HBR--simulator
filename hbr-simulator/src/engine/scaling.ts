/** 状況で性能が変わるEXスキル(燃やせ青春！マリンボール！ / メガデストロイヤー)。出典: ユーザー提供の仕様書 */
import type { Catalog, Grant, SkillRec } from './battle.ts';

export const MOODS = ['絶不調', '不調', '普通', '好調', '絶好調'];
const MARINE = '燃やせ青春！マリンボール！';
const MEGA = 'メガデストロイヤー';

export function addScalingSkills({ skills, grants }: Catalog): void {
  const def = grants.get(`${MARINE}(防御)`)?.[0];
  const elem = grants.get(`${MARINE}(属性)`)?.[0];
  const marine = skills.get(MARINE);
  if (marine && def && elem) {
    marine.usesMax = 6;
    marine.scaling = 'marine';
    grants.set(MARINE, [
      { icon: 'skillAtk', side: 'self', kind: 'buff', min: 1.5, max: 1.8, threshold: 288, orbMax: 0, levelMax: 1, preAttack: true, turns: 3, keep: true },
      { ...def, turns: 1 }, { ...elem, element: '光', turns: 1 },
    ]);
  }
  const mega = skills.get(`${MEGA}(しもべ1)`);
  if (mega) skills.set(MEGA, { ...mega, name: MEGA, sp: 16, scaling: 'mega' });
  for (const k of [...skills.keys()]) if (k.startsWith(`${MARINE}(`) || k.startsWith(`${MEGA}(`)) { skills.delete(k); grants.delete(k); }
}

/** やる気の段階(状態が無ければ普通) */
export const moodLevel = (v?: string) => MOODS.indexOf(v ?? '普通');

export function scale(rec: SkillRec, p: { mood?: string; turnMood?: string; shimobe: number }, gs: Grant[]) {
  if (rec.scaling === 'mega') {
    const n = Math.min(6, p.shimobe);
    return { sp: n >= 3 ? 8 : 16, floor: n >= 4 ? 4 : n >= 2 ? 3.5 : 3, comboL: n >= 6 ? 1.5 : n >= 5 ? 0.75 : 0, grants: gs };
  }
  if (rec.scaling === 'marine') {
    const lv = moodLevel(p.mood);
    const debuffs = gs.filter((g) => (g.icon === 'defDown' && lv >= 1) || (g.icon === 'elemDefDown' && lv >= 2));
    return { sp: p.turnMood === '絶好調' ? 8 : 16, floor: 0, comboL: 0, grants: [...gs.filter((g) => g.side === 'self'), ...debuffs, ...(lv >= 3 ? debuffs : [])] };
  }
  return { sp: rec.sp, floor: 0, comboL: 0, grants: gs };
}
