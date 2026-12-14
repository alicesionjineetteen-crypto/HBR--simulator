import { createBattle, createEnemy, createMember } from './engine/battle.ts';
import type { BattleState } from './engine/battle.ts';

/** HBR計算機(Ver.4.36.13)の検証ケース。平均ダメージ 10,081,021 になる */
export const CSV_CASE = {
  skill: 'フィンブル・ダンス(氷)',
  skillLevel: 10,
  orbEnhance: 5,
  expectedAverage: 10_081_021,
};

export function csvCase(): BattleState {
  const kanon = createMember({
    id: 'm1',
    name: '朝倉可憐',
    character: '朝倉可憐',
    stats: { power: 1008, dex: 782, vit: 685, spi: 685, int: 685, luck: 685 },
    passiveAtk: 4.3,
    destructionBonus: 0.45,
  });
  const T = 3;
  kanon.pool.add({ id: 'p1', icon: 'skillAtk', value: 3.5712, turns: T });
  kanon.pool.add({ id: 'p2', icon: 'elemAtk', value: 3.3127, turns: T });
  kanon.pool.add({ id: 'p3', icon: 'elemField', value: 0.8, turns: T });
  kanon.pool.add({ id: 'p4', icon: 'shingan', value: 1.3271, turns: T });
  kanon.pool.add({ id: 'p5', icon: 'comboXL', value: 1.5, turns: T }); // 連撃(特大) 150% = 追加3hit(OD増加量32.5%と一致)
  const enemy = createEnemy({
    name: '検証用の敵', stat: 1000, dp: 55_000_000, hp: 1_000_000_000, dr: 6, destructionCap: 15,
    affinity: { 斬: 1, 突: 1, 打: 1, 火: 1, 氷: 1, 雷: 1, 光: 1, 闇: 1, 無: 1 },
  });
  enemy.pool.add({ id: 'e0', icon: 'hacking', value: 100, turns: null });
  enemy.pool.add({ id: 'e1', icon: 'defDown', value: 1.324, turns: T });
  enemy.pool.add({ id: 'e2', icon: 'defDown', value: 1.324, turns: T });
  enemy.pool.add({ id: 'e3', icon: 'weak', value: 0.7524, turns: T });
  enemy.pool.add({ id: 'e4', icon: 'weak', value: 0.7524, turns: T });
  enemy.pool.add({ id: 'e5', icon: 'resistDown', value: 0.6, turns: T });
  enemy.pool.add({ id: 'e6', icon: 'resistDown', value: 0.59, turns: T });
  const s = createBattle({ members: [kanon], enemy, sp: 20, config: { battleType: 'scoreAttackEx' } });
  s.od = { gauge: 0, active: true, level: 3, actionsLeft: 3, afterOd: 'enemyTurn' };
  return s;
}

export function emptyBattle(): BattleState {
  // 前衛3人 + 後衛3人。キャラとスタイルは画面で選ぶ
  const members = [1, 2, 3, 4, 5, 6].map((n) => createMember({
    id: `m${n}`,
    name: `キャラ${n}`,
    stats: { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 },
  }));
  const enemy = createEnemy({
    name: '仮想敵', stat: 500, dp: 50_000_000, hp: 1_000_000_000, dr: 6, destructionCap: 9.99,
    affinity: { 斬: 1, 突: 1, 打: 1, 火: 1, 氷: 1, 雷: 1, 光: 1, 闇: 1, 無: 1 },
  });
  return createBattle({ members, enemy, sp: 5 });
}
