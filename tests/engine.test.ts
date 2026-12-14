import assert from 'node:assert/strict';
import {
  threshold, skillEffectValue, attackRangeFromSp, applyDamageCap, skillBaseDamage, buildHits, simulateHits, affinityMultiplier, defenseDebuffFrame, topSum, takenDamage, piercingAttackBonus, piercingBlastBonus, RING_BONUS, odPerHit, comboHitWeights, orbBonus, effectiveEnemyStat, calcSkillDamage,
  EffectPool, addOdForAttack, activateOd, critChance, skillDestructionRate, statValue,
} from '../src/engine/engine.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

// 閾値
assert.equal(threshold('damage', 5), 120);
assert.equal(threshold('buff', 5), 200);
assert.equal(threshold('damage', 5, 3), 180);
assert.equal(threshold('heal', 5, 3), 380);

// 効果値の境界 (まとめ②)
const range = { min: 100, max: 200 };
const base = { kind: 'damage' as const, range, sp: 5, enemyStat: 100 };
assert.equal(skillEffectValue({ ...base, stat: 100 }), 100); // 同値 → 最低値
near(skillEffectValue({ ...base, stat: 160 }), 150); // 閾値120の半分
assert.equal(skillEffectValue({ ...base, stat: 220 }), 200); // ちょうど閾値 → 最大値
near(skillEffectValue({ ...base, stat: 320 }), 200 + 200 * 100 * 0.0025); // 超過ボーナス
near(skillEffectValue({ ...base, stat: -20 }), 1); // 下限1に張り付く
assert.equal(skillEffectValue({ ...base, kind: 'debuff', stat: 50 }), 100); // デバフは能力値≤敵 → 最低値
assert.equal(skillEffectValue({ kind: 'buff', range, sp: 5, stat: 0 }), 100); // バフ能力値0 → 最低値
assert.equal(skillEffectValue({ kind: 'buff', range, sp: 5, stat: 200 }), 200);

// スキルレベル: Lv1が基準。+1ごとに最大+2%/最低+5%
near(skillEffectValue({ ...base, stat: 100, skillLevel: 1 }), 100);
near(skillEffectValue({ ...base, stat: 100, skillLevel: 3 }), 110);
// HBR計算機の表(Lv10, SP4): min=(162+12×15)×1.45×2.5, max=810+60×15 を 1.18倍
near(skillEffectValue({ kind: 'damage', range: attackRangeFromSp(4, 'single'), sp: 4, stat: 100, enemyStat: 100, skillLevel: 10 }), 1239.75);
near(skillEffectValue({ kind: 'damage', range: attackRangeFromSp(4, 'single'), sp: 4, stat: 117 + 100, enemyStat: 100, skillLevel: 10 }), 2017.8);

// 宝珠: 強化0なら0、強化回数×2%
assert.equal(orbBonus({ ...base, stat: 100, enhance: 0 }), 0);
near(orbBonus({ ...base, stat: 100, enhance: 5 }), 100 * 0.1);

// 厄/ハッキング/クリは併用不可 → 大きい方
assert.equal(effectiveEnemyStat(300, { crit: true, jinx: true }), 250);
assert.equal(effectiveEnemyStat(300, { crit: true, hacking: true }), 200);

// ダメージ: ⑥「斬弱点(1.5倍)×光耐性(1/4)=0.375倍」
const r = calcSkillDamage({ skillPower: 1000, weaponAffinity: 0.5, elemAffinity: -0.75, destruction: 1 });
near(r.damage, 375);
// 破壊率は 100〜999% にクランプ
near(calcSkillDamage({ skillPower: 1, destruction: 20 }).frames.destruction, 9.99);
// クリティカルは基本1.5倍
near(calcSkillDamage({ skillPower: 100, crit: { isCrit: true }, destruction: 1 }).damage, 150);

// バフ重複: 同アイコン2回まで、3つ目は予約 → 枠が空いたら大きい順に昇格
const pool = new EffectPool();
pool.add({ id: 'a', icon: 'atk', value: 0.5, turns: 1 });
pool.add({ id: 'b', icon: 'atk', value: 0.5, turns: 3 });
pool.add({ id: 'c', icon: 'atk', value: 0.3, turns: 3 });
pool.add({ id: 'd', icon: 'atk', value: 0.4, turns: 3 });
near(pool.total('atk'), 1.0);
pool.tick();
near(pool.total('atk'), 0.5 + 0.4); // a失効 → 予約の大きい d(0.4) が昇格
// 上書き系(チャージ)は高い方だけ
pool.add({ id: 'x', icon: 'charge', value: 0.2, turns: 2 });
pool.add({ id: 'y', icon: 'charge', value: 0.3, turns: 2 });
pool.add({ id: 'z', icon: 'charge', value: 0.1, turns: 2 });
near(pool.total('charge'), 0.3);

// OD: 40hitで100%、通常攻撃は固定7.5%
let od = { gauge: 0 };
od = addOdForAttack(od, { type: 'skill', hits: 40, affinityOk: true });
near(od.gauge, 100);
od = addOdForAttack(od, { type: 'normal', hits: 3, affinityOk: true });
near(od.gauge, 107.5);
assert.equal(addOdForAttack(od, { type: 'skill', hits: 10, affinityOk: false }).gauge, 107.5);
assert.equal(activateOd({ gauge: 99 }), null);
assert.deepEqual(activateOd({ gauge: 250 })?.spGain, 12);
assert.equal(activateOd({ gauge: 300 })?.extraTurns, 3);
// 余剰は残る: 240%でレベル2 → 40%、300%からレベル1 → 200%、足りないレベルは使えない
near(activateOd({ gauge: 240 })!.next.gauge, 40);
near(activateOd({ gauge: 300 }, 1)!.next.gauge, 200);
assert.equal(activateOd({ gauge: 240 }, 3), null);

// 補助式
near(critChance(100, 300), 1.5); // 下限
near(critChance(1000, 0), 10); // 上限
near(skillDestructionRate(6, 1.5, 'single'), 6 * 0.25 * 1.5);
near(statValue(1000, 20, 50), 1250);

// ── HBR計算機(CSV)の実測値との照合 ──
// 宝珠分: SP12 単体, 力1008/器用782 → 能力値(力×2+器用)/3, 敵900(ハッキング-100後), 宝珠強化5 → AC4 = 533.139
near(
  orbBonus({ kind: 'damage', range: attackRangeFromSp(12, 'single'), sp: 12, stat: (1008 * 2 + 782) / 3, enemyStat: 900, enhance: 5 }),
  533.1390041,
  1e-6,
);
// 10億補正: 1e9で連続、20億に漸近
near(applyDamageCap(1e9), 1e9);
assert.equal(applyDamageCap(5e8), 5e8);
assert.ok(applyDamageCap(5e9) < 2e9 && applyDamageCap(5e9) > 1.9e9);

// ── ヒット単位シミュレーション ──
// 手計算: DP60, 配分0.5×3 → 2ヒット目でDPブレイク(破壊率 1→1.25)。3ヒット目はHP用×対HP+30%×破壊率1.25
{
  const r = simulateHits({
    hits: [{ weight: 0.5, destructionStep: 0.25 }, { weight: 0.5, destructionStep: 0.25 }, { weight: 0.5, destructionStep: 0.25 }],
    dpBase: 100, hpBase: 200, defDebuff: 0, hpSpecial: 0.3, remainingDp: 60,
  });
  near(r.perHit[0].damage, 50);
  assert.equal(r.perHit[1].broken, true);
  near(r.perHit[2].damage, 1.3 * 200 * 0.5 * 1.25); // 162.5
  near(r.total, 262.5);
}

// HBR計算機CSVの検証ケース: SP13(消費SP相当12)単体, Lv10, 宝珠5, 敵900(ハッキング-100後), DP55,000,000
{
  const range = attackRangeFromSp(12, 'single');
  const stat = (1008 * 2 + 782) / 3;
  const W = skillEffectValue({ kind: 'damage', range, sp: 12, stat, enemyStat: 900, skillLevel: 10 });
  const orb = orbBonus({ kind: 'damage', range, sp: 12, stat, enemyStat: 900, enhance: 5 });
  const base = skillBaseDamage({ skillPower: W, orb, affinity: 2.19, odMult: 3 });
  const atkFrame = 14.311; // 攻撃バフ枠の合計(BK266/BK262 の比)
  // 部品は丸め表示値(耐性/弱点 219% など)由来のため、シート値(54,682.87)と 0.2%以内
  assert.ok(Math.abs(base / 54682.87 - 1) < 0.002, `base ${base}`);

  // ヒット単位: シートの BK268 を直接使えば最終ダメージが一致する
  const hits = buildHits([0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.55], [0.25, 0.25, 0.25, 0.25, 0.25, 0.25], 1.044);
  const sim = simulateHits({ hits, dpBase: 782566.4625, hpBase: 782566.4625, defDebuff: 4.1528, hpSpecial: 0.3, remainingDp: 55_000_000, destruction0: 1, destructionCap: 15 });
  assert.ok(Math.abs(sim.capped - 10081021.17) < 15, `sim ${sim.capped}`); // 防御デバフ415.28%の丸め誤差ぶん
  assert.ok(Math.abs(sim.lower - 9072919) < 15 && Math.abs(sim.upper - 11089123) < 15);
  assert.equal(sim.perHit.every((h) => !h.broken), true);

  // 部品からの組み立て(丸め込みで 0.2% 以内)
  const sim2 = simulateHits({ hits, dpBase: base * atkFrame, hpBase: base * atkFrame, defDebuff: 4.1528, remainingDp: 55_000_000 });
  assert.ok(Math.abs(sim2.capped / 10081021.17 - 1) < 0.002, `assembled ${sim2.capped}`);
}

// ── 耐性/弱点・防御デバフ枠 ──
near(affinityMultiplier({ weapon: 1.5, element: 0.25 }), 0.375); // まとめ⑥: 斬弱点×光耐性
near(affinityMultiplier({ weapon: 1, element: 1, resistDown: [0.6, 0.59, 0.1] }), 2.19); // 上位2つだけ加算
near(affinityMultiplier({ weapon: 1, element: 0.5, nullifyResistance: true }), 1);
near(affinityMultiplier({ weapon: 1, element: 0.5, penetrationFloor: 4 }), 4);
near(topSum([0.1, 0.4, 0.3]), 0.7);
{
  // CSVの検証ケース: 防御デバフ264.80% + 脆弱150.48% = BI262 の 415.28%
  const f = defenseDebuffFrame(
    { defDown: [0.4785, 0.4785], elemDefDown: [0.3960, 0.3960, 0.1], elemDefDownPerm: [], weak: [0.7524, 0.7524], passive: 0 },
    true,
  );
  near(f.hp, 0.4785 * 2 + 0.396 * 2 + 0.7524 * 2);
  near(defenseDebuffFrame({ weak: [0.5] }, false).hp, 0); // 弱点でなければ通常脆弱は無効
  near(defenseDebuffFrame({ dpDefDown: [0.8, 0.5] }, false).dp, 1.3);
}

// ── データ表の閾値を直接使う(ホーリーエンハンス: 閾値208, 65〜80%, 知性450)──
near(skillEffectValue({ kind: 'buff', range: { min: 65, max: 80 }, sp: 6, threshold: 208, stat: 450 }), 80 + 80 * (450 - 208) * 0.0002);
near(skillEffectValue({ kind: 'buff', range: { min: 65, max: 80 }, sp: 6, threshold: 208, stat: 104 }), 72.5);

// ── 被ダメージ(AW9の式) ──
{
  const S = 700, T = 1000, R = 10;
  near(takenDamage(S, S, T, R).multiplier, 1); // 同値 → 1倍
  near(takenDamage(S - T, S, T, R).multiplier, R); // 敵-閾値 → 最大
  near(takenDamage(S - 2 * T, S, T, R).multiplier, R);
  near(takenDamage(S - T / 2, S, T, R).multiplier, 1 + (R - 1) / 2); // 中間は線形
  near(takenDamage(S + T / 2, S, T, R).multiplier, 0.5); // 上回ると1倍から減る
  assert.equal(takenDamage(S + T, S, T, R).fixedOne, true); // 敵+閾値 → 1固定
  assert.equal(takenDamage(S + T - 1, S, T, R).fixedOne, false);
}

// ── ピアス(まとめ④の表) ──
{
  const p2 = (x: number) => Math.round(x * 10000) / 100; // 小数 → % (小数第2位)
  // アタック/ブレイク: 1hitで最大、10hit以上で5%
  assert.deepEqual([15, 12, 10].map((r) => p2(piercingAttackBonus(r, 9))), [6.11, 5.78, 5.56]);
  assert.deepEqual([15, 12, 10].map((r) => p2(piercingAttackBonus(r, 5))), [10.56, 8.89, 7.78]);
  assert.deepEqual([15, 12, 10].map((r) => p2(piercingAttackBonus(r, 1))), [15, 12, 10]);
  assert.deepEqual([15, 12, 10].map((r) => p2(piercingAttackBonus(r, 10))), [5, 5, 5]);
  assert.equal(piercingAttackBonus(15, 13), 0.05);
  // ブラスト/ドライブ: 1hitで5%、10hit以上でrate%
  assert.deepEqual([15, 12, 10].map((r) => p2(piercingBlastBonus(r, 9))), [13.89, 11.22, 9.44]);
  assert.deepEqual([15, 12, 10].map((r) => p2(piercingBlastBonus(r, 5))), [9.44, 8.11, 7.22]);
  assert.deepEqual([15, 12, 10].map((r) => p2(piercingBlastBonus(r, 1))), [5, 5, 5]);
  assert.deepEqual([15, 12, 10].map((r) => p2(piercingBlastBonus(r, 10))), [15, 12, 10]);
  assert.equal(piercingAttackBonus(0, 5), 0);
  assert.deepEqual([...RING_BONUS], [0.04, 0.05, 0.06, 0.08, 0.1]);
}

// ── OD増加(1hit)と連撃のヒット数 ──
{
  near(odPerHit(), 2.5);
  near(odPerHit({ drive: 0.15 }), 2.87); // 2.875 → 小数第4位(0.01%)で切り捨て
  near(odPerHit({ allPct: 20 }), 3);
  near(odPerHit({ selfPct: 5, allPct: 20 }), 3.12); // 3.125 → 3.12
  // 連撃150%: 特大(50%/hit)=3hit、大(25%/hit)=6hit。HBR計算機の「OD増加量 32.5%」(13hit)と一致
  assert.equal(comboHitWeights({ comboXL: 1.5 }).length, 3);
  assert.equal(comboHitWeights({ comboL: 1.5 }).length, 6);
  assert.equal(comboHitWeights({ comboS: 0.6, comboM: 0.24 }).length, 10 + 2);
  near(comboHitWeights({ comboXL: 1.5, comboL: 0.5 }).reduce((a, b) => a + b, 0), 2);
}

console.log('all tests passed');
