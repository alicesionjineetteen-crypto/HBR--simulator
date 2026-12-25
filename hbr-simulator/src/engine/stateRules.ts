/** しもべ・やる気・吉兆・属性の印の付与と参照 */
import type { AbilityEffect } from './abilities.ts';
import { sealBonus } from './states.ts';

/** アビリティ文 → 効果。該当しなければ null */
export function parseStateText(text: string): AbilityEffect[] | null {
  const t = text.replace(/【Auto】|\((ターン永続|出撃|解除)[^)]*\)|。/g, '').trim();
  const fx = (o: object) => [{ trigger: 'firstBattle', cond: {}, ...o } as AbilityEffect];
  let m: RegExpExecArray | null;
  if (/^(初戦|バトル)開始時、味方全体に「?やる気」?状態を付与$/.test(t)) return fx({ kind: 'giveState', state: 'motivation' });
  if (/^(初戦|バトル)開始時、味方全体に吉兆状態を付与$/.test(t)) return fx({ kind: 'giveState', state: 'omen' });
  if (/^(初戦|バトル)開始時、自身を山脇様のしもべ状態にする$/.test(t)) return fx({ kind: 'giveState', state: 'shimobe' });
  if ((m = /^(?:初戦|バトル)開始時、(.)属性スタイルに.の印を付与する$/.exec(t))) return fx({ kind: 'giveState', state: 'seal', element: m[1] });
  if (/^ターン開始時、山脇様のしもべ状態の味方のSP\+1$/.test(t)) return fx({ trigger: 'turnStart', kind: 'stateSp', state: 'shimobe' });
  if (/^ターン開始時、やる気が絶好調の味方のSP\+1$/.test(t)) return fx({ trigger: 'turnStart', kind: 'stateSp', state: 'motivation' });
  if (/^ターン開始時に味方全体が山脇様のしもべ状態のとき、オーバードライブゲージ\+100%$/.test(t)) return fx({ trigger: 'turnStart', kind: 'od', amount: 100, cond: { allShimobe: true }, limit: 1 });
  if (/^ターン開始時、自身のやる気が好調以上のとき自身のSP\+1$/.test(t)) return fx({ trigger: 'turnStart', cond: { goodMood: true }, kind: 'sp', target: { t: 'self' }, amount: 1 });
  if (/^行動開始時、好調以上の味方の数に応じて味方のスキル攻撃力上昇/.test(t)) return fx({ trigger: 'passive', kind: 'moodAtk' });
  if (/^行動開始時、前衛にいると敵の防御力を10%下げる$/.test(t)) return fx({ trigger: 'passive', cond: { front: true }, kind: 'enemyDef', amount: 0.1 });
  if (/^消費SP8以下のスキル使用時、自身のスキル攻撃力\+100%$/.test(t)) return fx({ trigger: 'passive', kind: 'lowSpAtk', amount: 1 });
  if (/^(初戦|バトル)開始時、自身に桜花の矢を付与する$/.test(t)) return fx({ kind: 'giveState', state: 'ouka' });
  return null;
}

/** 印のレベル = 編成内のその属性のスタイル人数。本人の属性に付いている印の効果を合計する */
export function sealOf(members: { element?: string | null }[], seals: string[] | undefined, element: string | null | undefined) {
  const total = sealBonus(0);
  for (const e of seals ?? []) {
    if (!element?.includes(e)) continue;
    const b = sealBonus(members.filter((x) => x.element?.includes(e)).length);
    for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += b[k];
  }
  return total;
}
