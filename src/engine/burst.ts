/** 編成で付けられる最大のバフ・デバフを入れた1発の火力。SP・手順・ターンは考えない */
import { startBattle, useSkill } from './battle.ts';
import type { BattleState, Catalog, Member } from './battle.ts';
import { EffectPool } from './engine.ts';
import type { Effect } from './engine.ts';
import { isConditional, skillsFor } from './linking.ts';

export interface Picked { side: '味方' | '敵'; icon: string; element?: string; value: number; from: string }
export interface Burst { memberId: string; name: string; skill: string; damage: number; picked: Picked[] }
export interface BurstOptions { crit: boolean; broken: number | null; orbs: boolean } // broken: ブレイク後の破壊率(倍)。null=DPあり

type Candidate = { side: '味方' | '敵'; e: Effect; from: string; copies: number };
const HUGE = 1e12;
const ONE_SLOT = ['charge', 'elemField'];
const reset = (m: Member): Member => ({ ...m, pool: new EffectPool(), acted: false, extra: false, stun: 0, sp: 20, ep: 10, tokens: 10, uses: {}, hp: Math.max(1, m.hp) });

export function burst(start: BattleState, cat: Catalog, o: BurstOptions): Burst[] {
  const begun = start.log.some((l) => l.startsWith('バトル開始')) ? start : startBattle(start);
  /** 使う人を前に並べた、何も付いていない状態 */
  const arrange = (ids: string[]): BattleState => {
    const members = [...new Set(ids)].map((id) => begun.members.find((m) => m.id === id)!);
    members.push(...begun.members.filter((m) => !members.includes(m)));
    const enemy = { ...begun.enemy, pool: new EffectPool(), dp: o.broken === null ? HUGE : 0, hp: HUGE, destruction: o.broken ?? 1 };
    return { ...begun, members: members.map(reset), enemy, turnStarted: true, od: { ...begun.od, gauge: 0, active: false }, records: [] };
  };
  const attempt = (s: BattleState, casterId: string, skill: string, allyTargetId: string) => {
    const rec = cat.skills.get(skill)!;
    const caster = s.members.find((m) => m.id === casterId)!;
    const last = rec.stages?.at(-1); // 段階のあるスキルは一番強い回
    if (last) caster.uses[skill] = last.from - 1;
    try { return useSkill(s, { casterId, skill, allyTargetId, crit: o.crit }, cat).state; } catch { return null; }
  };
  const usable = (m: Member) => skillsFor(m, cat, o.orbs).filter((n) => !isConditional(n));

  const results: Burst[] = [];
  for (const attacker of begun.members) {
    // 1. 付けられるバフ・デバフを集める
    const found: Candidate[] = [];
    const add = (side: '味方' | '敵', list: Effect[], from: string, copies: number) => list.forEach((e) => found.push({ side, e, from, copies }));
    add('味方', attacker.pool.list().active, '開始時の効果', 1);
    for (const caster of begun.members) {
      for (const skill of usable(caster)) {
        const after = attempt(arrange([attacker.id, caster.id]), caster.id, skill, attacker.id);
        if (!after) continue;
        const copies = Math.min(2, cat.skills.get(skill)!.usesMax ?? 2);
        const from = `${caster.name}: ${skill}`;
        const mine = after.members.find((m) => m.id === attacker.id)!.pool.list();
        add('味方', [...mine.active, ...mine.reserved], from, copies);
        const foe = after.enemy.pool.list();
        add('敵', [...foe.active, ...foe.reserved], from, copies);
      }
    }
    // 2. 攻撃スキルごとに、種類ごとの最大の組み合わせを入れて撃つ
    let best: Burst | null = null;
    for (const skill of usable(attacker)) {
      const rec = cat.skills.get(skill)!;
      if (!rec.hitWeights.length) continue;
      const groups = new Map<string, Candidate[]>();
      for (const c of found) {
        if (c.e.element && c.e.element !== rec.element && c.e.element !== rec.weapon) continue;
        const k = `${c.side}/${c.e.icon.startsWith('combo') ? 'combo' : c.e.icon}`;
        groups.set(k, [...(groups.get(k) ?? []), c]);
      }
      const chosen: Candidate[] = [];
      for (const list of groups.values()) {
        const sorted = [...list].sort((a, b) => b.e.value - a.e.value);
        const slots = ONE_SLOT.includes(sorted[0].e.icon) ? 1 : 2;
        const normal: Candidate[] = [];
        for (const c of sorted.filter((x) => !x.e.solo)) {
          for (let i = 0; i < c.copies && normal.filter((x) => x.e.icon === c.e.icon).length < slots && !normal.some((x) => x.from === c.from && x.e.icon === c.e.icon && i === 0); i++) normal.push(c);
        }
        const solo = sorted.find((x) => x.e.solo);
        // 単独発動は他と足さないので、高いほうを採る
        chosen.push(...(solo && solo.e.value >= normal.reduce((a, c) => a + c.e.value, 0) ? [solo] : normal));
      }
      const state = arrange([attacker.id]);
      chosen.forEach((c, i) => {
        const pool = c.side === '敵' ? state.enemy.pool : state.members[0].pool;
        pool.add({ ...c.e, id: `burst${i}`, turns: null });
      });
      const after = attempt(state, attacker.id, skill, attacker.id);
      if (!after) continue;
      const damage = state.enemy.dp + state.enemy.hp - after.enemy.dp - after.enemy.hp;
      if (damage > (best?.damage ?? 0)) {
        best = { memberId: attacker.id, name: attacker.name, skill, damage, picked: chosen.map((c) => ({ side: c.side, icon: c.e.icon, element: c.e.element, value: c.e.value, from: c.from })) };
      }
    }
    if (best) results.push(best);
  }
  return results.sort((a, b) => b.damage - a.damage);
}
