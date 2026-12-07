import assert from 'node:assert/strict';
import { loadCatalog } from './helpers.ts';
import {
  createBattle, createEnemy, createMember, useSkill, startTurn, activateOd, endOdAction, endTurn, normalAttack,
} from '../src/engine/battle.ts';
import type { BattleState, Catalog } from '../src/engine/battle.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);
const SKILL = 'フィンブル・ダンス(氷)';

const cat: Catalog = loadCatalog();
cat.grants.delete(SKILL); // 検証ケースでは付与効果を個別に与えるため、スキル由来の付与は外す

// ── カタログ ──
{
  const rec = cat.skills.get(SKILL)!;
  assert.equal(rec.sp, 13);
  assert.equal(rec.spEquiv, 12);
  assert.equal(rec.hitWeights.length, 10);
  assert.ok(cat.skills.size > 600);
  const wiz = loadCatalog().grants.get('ウィザードショット')!.find((g) => g.icon === 'defDown')!;
  near(wiz.min, 0.3); near(wiz.max, 0.45); assert.equal(wiz.threshold, 117);
}

// ── HBR計算機CSVの検証ケース (平均ダメージ 10,081,021) ──
function csvCase(dp = 55_000_000): BattleState {
  const kanon = createMember({
    id: 'kanon', name: '朝倉可憐',
    stats: { power: 1008, dex: 782, vit: 685, spi: 685, int: 685, luck: 685 },
    passiveAtk: 4.3, destructionBonus: 0.45,
  });
  const T = 3;
  kanon.pool.add({ id: 'a', icon: 'skillAtk', value: 3.5712, turns: T });
  kanon.pool.add({ id: 'b', icon: 'elemAtk', value: 3.3127, turns: T });
  kanon.pool.add({ id: 'c', icon: 'elemField', value: 0.8, turns: T });
  kanon.pool.add({ id: 'd', icon: 'shingan', value: 1.3271, turns: T });
  kanon.pool.add({ id: 'e', icon: 'combo', value: 1.5, turns: T });
  const enemy = createEnemy({
    name: '検証敵', stat: 1000, dp, hp: 1e9, dr: 6, destructionCap: 15, affinity: { 斬: 1, 氷: 1 },
  });
  enemy.pool.add({ id: 'h', icon: 'hacking', value: 100, turns: null });
  enemy.pool.add({ id: 'd1', icon: 'defDown', value: 1.324, turns: T });
  enemy.pool.add({ id: 'd2', icon: 'defDown', value: 1.324, turns: T });
  enemy.pool.add({ id: 'w1', icon: 'weak', value: 0.7524, turns: T });
  enemy.pool.add({ id: 'w2', icon: 'weak', value: 0.7524, turns: T });
  enemy.pool.add({ id: 'r1', icon: 'resistDown', value: 0.6, turns: T });
  enemy.pool.add({ id: 'r2', icon: 'resistDown', value: 0.59, turns: T });
  const s = createBattle({ members: [kanon], enemy, sp: 20, config: { battleType: 'scoreAttackEx' } });
  s.od = { gauge: 0, active: true, level: 3, actionsLeft: 3, afterOd: 'enemyTurn' };
  return s;
}
{
  const { result } = useSkill(csvCase(), { casterId: 'kanon', skill: SKILL, skillLevel: 10, orbEnhance: 5 }, cat);
  // 耐性/弱点などCSVの丸め表示値を使っているため 0.3% 以内で一致
  assert.ok(Math.abs(result.damage / 10_081_021.17 - 1) < 0.003, `damage ${result.damage}`);
  near(result.affinity, 2.19, 1e-9);
  assert.equal(result.broke, false);
}

// ── SP・OD・ターン進行 ──
{
  const base = csvCase();
  base.od = { gauge: 0, active: false, level: 0, actionsLeft: 0, afterOd: 'enemyTurn' };
  const a = useSkill(base, { casterId: 'kanon', skill: SKILL, skillLevel: 10, orbEnhance: 5 }, cat);
  assert.equal(a.state.sp, 20 - 13); // 消費SP13
  near(a.result.odGain, 25); // 10hit × 2.5%
  near(a.state.od.gauge, 25);
  assert.equal(base.sp, 20); // 元の状態は変わらない
  assert.throws(() => useSkill({ ...a.state, sp: 3 }, { casterId: 'kanon', skill: SKILL }, cat), /SP不足/);
  assert.throws(() => activateOd(a.state, true), /ゲージ不足/);
  assert.equal(startTurn(a.state).sp, 7 + 2);
  assert.equal(normalAttack(a.state).od.gauge, 25 + 7.5);
}

// ── OD発動: SP獲得、ターン進行の停止、バフの持続 ──
{
  let s = csvCase();
  s.od = { gauge: 250, active: false, level: 0, actionsLeft: 0, afterOd: 'enemyTurn' };
  s.members[0].pool.add({ id: 'short', icon: 'charge', value: 0.3, turns: 1 });
  s = activateOd(s, true); // OD2: 追加行動2, SP+12。余剰50%は残る
  assert.equal(s.od.level, 2);
  near(s.od.gauge, 50);
  assert.equal(s.sp, 32);
  assert.equal(s.od.actionsLeft, 2);
  s = endTurn(s); // OD中はターンが進まず、バフも減らない
  assert.equal(s.turn, 1);
  assert.equal(s.members[0].pool.total('charge'), 0.3);
  assert.equal(startTurn(s).sp, 32); // OD中はSP回復しない
  s = endOdAction(s);
  assert.equal(s.od.active, true);
  s = endOdAction(s);
  assert.equal(s.od.active, false);
  assert.equal(s.od.afterOd, 'enemyTurn');
  s = endTurn(s); // OD終了後は通常どおり減る → 持続1ターンのチャージは消える
  assert.equal(s.turn, 2);
  assert.equal(s.members[0].pool.total('charge'), 0);
  assert.ok(s.members[0].pool.total('skillAtk') > 0); // 3ターンのバフは残る
}

// ── OD: レベル選択・余剰・OD中のゲージ増加・アビリティによるSP回復 ──
{
  const s0 = csvCase();
  s0.od = { gauge: 300, active: false, level: 0, actionsLeft: 0, afterOd: 'enemyTurn' };
  const lv1 = activateOd(s0, false, 1);
  assert.equal(lv1.od.level, 1);
  near(lv1.od.gauge, 200); // 300%からレベル1 → 200%残る
  assert.equal(lv1.od.afterOd, 'playerTurn');
  assert.throws(() => activateOd({ ...s0, od: { ...s0.od, gauge: 240 } }, true, 3), /ゲージ不足/);
  // OD中もゲージが溜まる
  const gained = useSkill(lv1, { casterId: 'kanon', skill: SKILL, skillLevel: 10, orbEnhance: 5 }, cat);
  near(gained.result.odGain, 25);
  near(gained.state.od.gauge, 225);
  // アビリティによるSP回復量の上乗せ
  const m = csvCase();
  m.od = { gauge: 0, active: false, level: 0, actionsLeft: 0, afterOd: 'enemyTurn' };
  m.members[0].spRegenBonus = 1;
  assert.equal(startTurn(m).sp, 20 + 2 + 1);
}

// ── DPブレイク: DPが減り、超過分がHPに入り、破壊率が上がる ──
{
  const s = csvCase(1_000_000);
  const { state, result } = useSkill(s, { casterId: 'kanon', skill: SKILL, skillLevel: 10, orbEnhance: 5 }, cat);
  assert.equal(result.broke, true);
  assert.equal(state.enemy.dp, 0);
  assert.ok(result.hpDamage > 0 && state.enemy.hp < 1e9);
  assert.ok(state.enemy.destruction > 1);
  // ブレイク後のヒットは破壊率が掛かるので、DPが厚い場合より合計ダメージが大きい
  const thick = useSkill(csvCase(), { casterId: 'kanon', skill: SKILL, skillLevel: 10, orbEnhance: 5 }, cat).result;
  assert.ok(result.damage > thick.damage * 0.9, `${result.damage} vs ${thick.damage}`);
}

// ── バフ付与(カタログ由来): ホーリーエンハンス = 属性攻撃バフ(閾値208, 65〜80%) ──
{
  const full = loadCatalog();
  const g = full.grants.get('ホーリーエンハンス')!.find((x) => x.icon === 'elemAtk')!;
  near(g.min, 0.65); near(g.max, 0.8); assert.equal(g.threshold, 208); assert.equal(g.orbMax, 5);
  const m = createMember({ id: 'tsukasa', name: '東城つかさ', stats: { power: 0, dex: 0, vit: 0, spi: 0, int: 450, luck: 0 } });
  const s0 = createBattle({ members: [m], enemy: createEnemy({ name: 'e', stat: 400, dp: 1e6, hp: 1e6 }), sp: 20 });
  const rec = full.skills.get('ホーリーエンハンス')!;
  const { state, result } = useSkill(s0, { casterId: 'tsukasa', skill: 'ホーリーエンハンス', skillLevel: 1, orbEnhance: 0 }, full);
  assert.equal(state.sp, 20 - rec.sp);
  const v = state.members[0].pool.total('elemAtk');
  // 知性450 は閾値208を超過: 最大値 + 超過ボーナス(0.0002)
  near(v, 0.8 + 0.8 * (450 - 208) * 0.0002, 1e-9);
  assert.equal(result.grants.some((x) => x.icon === 'elemAtk'), true);
}

console.log('battle tests passed');
