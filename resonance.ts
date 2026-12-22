/** 共鳴アビリティ(data/resonance.json)を効果に変換する。数値は凸ごとの文から読む。
 * 未対応: バトル勝利時の回数回復、DP回復、防御力アップ(しもべ状態を含む)。 */
import data from '../data/resonance.json' with { type: 'json' };
import type { AbilityEffect, Cond } from './abilities.ts';

export interface Resonance { name: string; level: number } // level: 凸数 0〜4
export const resonanceList = data as { scope: string; name: string; levels: string[] }[];

const textOf = (r?: Resonance) => (r ? resonanceList.find((x) => x.name === r.name)?.levels[r.level] ?? '' : '');
const nums = (t: string) => [...t.matchAll(/(?:\+|を)(\d+)/g)].map((m) => Number(m[1]));

/** 戦闘処理の側で扱う2種の値 */
export const spToOd = (r?: Resonance) => (r?.name === 'Q.E.D' ? nums(textOf(r))[0] : 0);
export const attackUsesBonus = (r?: Resonance) => (r?.name === 'Failure Is Not an Option' ? nums(textOf(r))[0] : 0);

export function resonanceEffects(r?: Resonance): AbilityEffect[] {
  const t = textOf(r);
  if (!t || /バトル勝利時|DPを|防御力を常時|自身の防御力\+|モクテル/.test(t) || spToOd(r) || attackUsesBonus(r)) return [];
  const [v, v2] = nums(t);
  const source = `共鳴:${r!.name}`;
  const cond: Cond = {
    ...(t.includes('OD中') ? { od: true } : {}),
    ...(t.includes('DPが50%以上') ? { dpHalf: true } : {}),
    ...(t.includes('前衛') ? { front: true } : {}),
  };
  const base = { cond, source };
  if (t.includes('士気レベル')) return [{ ...base, trigger: 'firstBattle', kind: 'morale', target: { t: 'self' }, levels: v }];
  if (t.includes('ブレイクしたとき')) return [{ ...base, trigger: 'onBreak', kind: 'od', amount: v }];
  if (t.includes('オーバードライブゲージ')) return [{ ...base, trigger: 'turnStart', kind: 'od', amount: v }];
  if (t.includes('ODゲージ上昇量')) return [{ ...base, trigger: 'passive', kind: 'odGainBonus', amount: v }];
  if (t.includes('効果量')) {
    const icons = t.includes('防御力ダウン') ? ['defDown', 'defDownPerm', 'elemDefDown', 'elemDefDownPerm', 'dpDefDown'] : ['skillAtk', 'elemAtk'];
    return icons.map((icon) => ({ ...base, trigger: 'passive', kind: 'effectBonus', icon, amount: v / 100 }));
  }
  const atk: AbilityEffect = { ...base, trigger: 'passive', kind: 'skillAtk', who: 'self', amount: (v2 ?? v) / 100 };
  return t.includes('破壊率') ? [{ ...base, trigger: 'passive', kind: 'destruction', who: 'self', amount: v / 100 }, atk] : [atk];
}
