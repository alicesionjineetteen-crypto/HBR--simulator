/** 現在の編成で、最終ターンの与ダメージが大きい手順を探す(ビーム探索。最善の保証はない) */
import { activateOd, performNormalAttack, runRound, startTurn, useSkill } from './battle.ts';
import type { BattleState, Catalog } from './battle.ts';
import { scopeOf } from './targets.ts';

export interface Step { turn: number; od: string; who: string; action: string; damage: number }
export interface Options { turns: number; width: number; crit: boolean; od: boolean; skills: Record<string, string[]> }
export interface Plan { total: number; best: number; steps: Step[] }
interface Node { state: BattleState; steps: Step[]; total: number; best: number; score: number }

const IDLE = { attack: false, kind: 'all' as const, power: 1 };
const life = (s: BattleState) => s.enemy.dp + s.enemy.hp;
const attempt = <T>(fn: () => T): T | null => { try { return fn(); } catch { return null; } };
const actors = (s: BattleState) => {
  const extra = s.members.some((m) => m.extra && !m.acted);
  return s.members.filter((m, i) => i < 3 && !m.acted && !m.stun && m.hp > 0 && (!extra || m.extra)).map((m) => m.id);
};

export function* search(start: BattleState, cat: Catalog, o: Options): Generator<number, Plan> {
  const attacks = (id: string) => (o.skills[id] ?? []).filter((n) => cat.skills.get(n)?.hitWeights.length);
  /** 今の状態から攻撃役が出せる1回の最大ダメージ(バフの価値を測る) */
  const potential = (s: BattleState, ids: string[]) => {
    let max = 0;
    for (const id of ids) {
      const fresh = { ...s, members: s.members.map((m) => (m.id === id ? { ...m, acted: false } : m)) };
      for (const skill of attacks(id)) {
        const r = attempt(() => useSkill(fresh, { casterId: id, skill, crit: o.crit }, cat));
        if (r) max = Math.max(max, life(s) - life(r.state));
      }
    }
    return max;
  };
  const prune = (list: Node[]) => list.sort((a, b) => b.score - a.score).slice(0, o.width);

  let nodes: Node[] = [{ state: start.turnStarted || start.od.active ? start : startTurn(start), steps: [], total: 0, best: 0, score: 0 }];
  for (let t = 0; t < o.turns; t++) {
    const final = t === o.turns - 1;
    const turn = nodes[0].state.turn;
    if (o.od) {
      nodes = nodes.flatMap((n) => {
        const s = !n.state.od.active && n.state.od.gauge >= 100 ? attempt(() => activateOd(n.state, false, Math.min(3, Math.floor(n.state.od.gauge / 100)) as 1 | 2 | 3)) : null;
        return s ? [n, { ...n, state: s }] : [n];
      });
    }
    const done: Node[] = [];
    for (let phase = 0; phase < 8 && nodes.length; phase++) {
      for (let slot = 0; slot < 3; slot++) {
        const next: Node[] = [];
        for (const n of nodes) {
          const id = actors(n.state)[0];
          if (!id) { next.push(n); continue; }
          const m = n.state.members.find((x) => x.id === id)!;
          const options: { skill?: string; ally?: string }[] = [{}];
          for (const skill of o.skills[id] ?? []) {
            const single = cat.grants.get(skill)?.some((g) => g.side !== 'enemy' && ['single', 'selfSingle'].includes(scopeOf(skill, g.icon) ?? ''));
            if (single) n.state.members.slice(0, 3).forEach((a) => options.push({ skill, ally: a.id }));
            else options.push({ skill });
          }
          for (const c of options) {
            const s = attempt(() => (c.skill ? useSkill(n.state, { casterId: id, skill: c.skill, allyTargetId: c.ally, crit: o.crit }, cat).state : performNormalAttack(n.state, id)));
            if (!s) continue;
            const damage = life(n.state) - life(s);
            const total = final ? n.total + damage : 0;
            const ally = c.ally ? ` → ${s.members.find((x) => x.id === c.ally)?.name}` : '';
            const step = { turn: n.state.turn, od: n.state.od.active ? `OD${n.state.od.level}` : '', who: m.name, action: (c.skill ?? '通常攻撃') + ally, damage };
            const spare = s.members.reduce((a, x) => a + x.sp, 0) + s.od.gauge / 10;
            const score = total + potential(s, final ? actors(s) : s.members.slice(0, 3).map((x) => x.id)) + spare;
            next.push({ state: s, steps: [...n.steps, step], total, best: final ? Math.max(n.best, damage) : 0, score });
          }
          yield t;
        }
        nodes = prune(next);
      }
      const rest: Node[] = [];
      for (const n of nodes) {
        const r = attempt(() => runRound(n.state, [], IDLE, cat));
        if (!r) continue;
        let s = r.state;
        const over = s.turn !== turn || r.round.turnEnded;
        if (over && !final && !s.turnStarted && !s.od.active) s = startTurn(s);
        (over ? done : rest).push({ ...n, state: s });
      }
      nodes = rest;
    }
    nodes = prune(done);
  }
  const top = nodes.sort((a, b) => b.total - a.total)[0];
  return { total: top?.total ?? 0, best: top?.best ?? 0, steps: top?.steps ?? [] };
}
