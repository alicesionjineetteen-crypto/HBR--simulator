/** 行動の記録。手順を再現するために、行動ごとの直後の状況を残す */
import type { BattleState } from './battle.ts';

export interface ActionRecord {
  turn: number;
  od: string; // OD中なら 'OD1' など
  actorId: string | null;
  text: string;
  odBefore: number;
  odAfter: number;
  damage: number; // 敵のDP+HPの減少量
  members: { id: string; name: string; sp: number; dp: number }[];
}

export function record(prev: BattleState, next: BattleState, actorId: string | null, text: string): void {
  const actor = next.members.find((m) => m.id === actorId);
  (next.records ??= []).push({
    turn: prev.turn,
    od: prev.od.active ? `OD${prev.od.level}` : '',
    actorId,
    text: actor ? `${actor.name}: ${text}` : text,
    odBefore: prev.od.gauge,
    odAfter: next.od.gauge,
    damage: Math.max(0, prev.enemy.dp + prev.enemy.hp - next.enemy.dp - next.enemy.hp),
    members: next.members.map((m) => ({ id: m.id, name: m.name, sp: m.sp, dp: m.dp })),
  });
}
