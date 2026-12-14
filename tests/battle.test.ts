import assert from 'node:assert/strict';
import { loadCatalog } from './helpers.ts';
import {
  createBattle, createEnemy, createMember, useSkill, startTurn, activateOd, endOdAction, endTurn, normalAttack, swapMembers, enemyAttack, cloneState, moveMember, orderPlans, runRound,
} from '../src/engine/battle.ts';
import type { BattleState, Catalog, EnemyPlan, Plan, SkillRec } from '../src/engine/battle.ts';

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
  kanon.pool.add({ id: 'e', icon: 'comboXL', value: 1.5, turns: T }); // 追加3hit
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
  assert.equal(a.state.members[0].sp, 20 - 13); // 消費SP13(キャラごとのSPから引かれる)
  near(a.result.odGain, 32.5); // (10hit + 連撃3hit) × 2.5%
  near(a.state.od.gauge, 32.5);
  assert.equal(base.members[0].sp, 20); // 元の状態は変わらない
  const lowSp = cloneState(a.state); lowSp.members[0].sp = 3;
  assert.throws(() => useSkill(lowSp, { casterId: 'kanon', skill: SKILL }, cat), /SP不足/);
  const rich = cloneState(a.state); rich.members[0].sp = 50;
  assert.throws(() => useSkill(rich, { casterId: 'kanon', skill: SKILL }, cat), /行動済み/); // 同じターンに2回は不可
  assert.equal(endTurn(a.state).members[0].acted, false); // ターンが変わると行動できる
  assert.throws(() => activateOd(a.state, true), /ゲージ不足/);
  assert.equal(startTurn(a.state).members[0].sp, 7 + 2);
  assert.equal(normalAttack(a.state).od.gauge, 32.5 + 7.5);
}

// ── OD発動: SP獲得、ターン進行の停止、バフの持続 ──
{
  let s = csvCase();
  s.od = { gauge: 250, active: false, level: 0, actionsLeft: 0, afterOd: 'enemyTurn' };
  s.members[0].pool.add({ id: 'short', icon: 'charge', value: 0.3, turns: 1 });
  s.members[0].sp = 5;
  s = activateOd(s, true); // OD2: 追加行動2, SP+12(全員)。余剰50%は残る
  assert.equal(s.od.level, 2);
  near(s.od.gauge, 50);
  assert.equal(s.members[0].sp, 17); // ODのSPは全員に入る
  assert.equal(s.members[0].spCap, 20);
  assert.equal(s.od.actionsLeft, 2);
  s = endTurn(s); // OD中はターンが進まず、バフも減らない
  assert.equal(s.turn, 1);
  assert.equal(s.members[0].pool.total('charge'), 0.3);
  assert.equal(startTurn(s).members[0].sp, 17); // OD中はSP回復しない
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
  near(gained.result.odGain, 32.5);
  near(gained.state.od.gauge, 232.5);
  // アビリティによるSP回復量の上乗せ
  const m = csvCase();
  m.od = { gauge: 0, active: false, level: 0, actionsLeft: 0, afterOd: 'enemyTurn' };
  m.members[0].sp = 10;
  m.members[0].spRegenBonus = 1;
  assert.equal(startTurn(m).members[0].sp, 10 + 2 + 1);
  m.members[0].sp = 19;
  assert.equal(startTurn(m).members[0].sp, 20); // 上限(20)まで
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
  assert.equal(state.members[0].sp, 20 - rec.sp);
  const v = state.members[0].pool.total('elemAtk');
  // 知性450 は閾値208を超過: 最大値 + 超過ボーナス(0.0002)
  near(v, 0.8 + 0.8 * (450 - 208) * 0.0002, 1e-9);
  assert.equal(result.grants.some((x) => x.icon === 'elemAtk'), true);
}

// ── 前衛・後衛と行動 ──
{
  const mk = (id: string) => createMember({ id, name: id, stats: { power: 800, dex: 800, vit: 900, spi: 700, int: 600, luck: 600 } });
  const enemy = createEnemy({ name: 'e', stat: 800, dp: 1e9, hp: 1e9, threshold: 1000, ratio: 10, baseDamage: 1000 });
  let s = createBattle({ members: ['a', 'b', 'c', 'd', 'e', 'f'].map(mk), enemy, sp: 50 });
  // 後衛(4番目以降)は行動できない
  assert.throws(() => useSkill(s, { casterId: 'd', skill: SKILL }, cat), /後衛/);
  // 前衛の入れ替え: dを前衛へ、aを後衛へ
  s = swapMembers(s, 'a', 'd');
  assert.deepEqual(s.members.map((m) => m.id), ['d', 'b', 'c', 'a', 'e', 'f']);
  assert.throws(() => useSkill(s, { casterId: 'a', skill: SKILL }, cat), /後衛/);
  // 前衛3人が1ターンに1回ずつ行動できる
  for (const id of ['d', 'b', 'c']) s = useSkill(s, { casterId: id, skill: SKILL }, cat).state;
  assert.equal(s.members.slice(0, 3).every((m) => m.acted), true);
  assert.equal(s.members.slice(3).every((m) => !m.acted), true);
  // OD中は前衛が改めて行動でき、割り込み発動なら終了後に味方の行動は終わる
  s.od.gauge = 100;
  s = activateOd(s, true, 1);
  assert.equal(s.members.every((m) => !m.acted), true);
  s = useSkill(s, { casterId: 'd', skill: SKILL }, cat).state;
  s = endOdAction(s);
  assert.equal(s.od.active, false);
  assert.equal(s.members.every((m) => m.acted), true);
  s = endTurn(s);
  assert.equal(s.members.every((m) => !m.acted), true);
}

// ── 敵の攻撃: 被弾するのは前衛のみ。DP→HPの順に減る ──
{
  const mk = (id: string, vit: number, spi: number) => createMember({ id, name: id, stats: { power: 0, dex: 0, vit, spi, int: 0, luck: 0 }, dp: 1500, maxDp: 1500, hp: 3000, maxHp: 3000 });
  const enemy = createEnemy({ name: 'e', stat: 800, dp: 1, hp: 1, threshold: 1000, ratio: 10, baseDamage: 1000 });
  const s = createBattle({ members: [mk('a', 800, 800), mk('b', 800, 800), mk('c', 1900, 1900), mk('back', 100, 100)], enemy });
  // 単体: 防御 (800×2+800)/3=800 = 敵能力値 → 倍率1 → 1000 × 攻撃倍率1.5 = 1500(DPだけで受ける)
  const one = enemyAttack(s, { kind: 'single', targetId: 'a', power: 1.5 });
  assert.equal(one.results.length, 1);
  assert.equal(one.results[0].damage, 1500);
  assert.equal(one.state.members[0].dp, 0);
  assert.equal(one.state.members[0].hp, 3000);
  assert.equal(s.members[0].dp, 1500); // 元の状態は変わらない
  // もう一度受けるとDPが0なのでHPが減る
  const two = enemyAttack(one.state, { kind: 'single', targetId: 'a', power: 1 });
  assert.equal(two.state.members[0].hp, 2000);
  // 全体: 前衛3人だけ(後衛は受けない)。能力値が敵+閾値以上(1900 ≥ 800+1000)のcは1ダメージ固定
  const all = enemyAttack(s, { kind: 'all', power: 1 });
  assert.deepEqual(all.results.map((r) => r.id), ['a', 'b', 'c']);
  assert.equal(all.results[2].damage, 1);
  assert.equal(all.state.members[3].dp, 1500); // 後衛は無傷
  // 厄で敵能力値が下がると被ダメが減る
  const jinxed = cloneState(s);
  jinxed.enemy.pool.add({ id: 'j', icon: 'jinx', value: 20, turns: 3 });
  assert.ok(enemyAttack(jinxed, { kind: 'single', targetId: 'a', power: 1 }).results[0].damage < 1000);
  assert.throws(() => enemyAttack(s, { kind: 'single', targetId: 'back', power: 1 }), /対象/);
}

// ── 装備: 属性リング・その他アクセサリ・ピアス ──
{
  const run = (mutate: (s: BattleState) => void, dp = 55_000_000) => {
    const s = csvCase(dp);
    mutate(s);
    return useSkill(s, { casterId: 'kanon', skill: SKILL, skillLevel: 10, orbEnhance: 5 }, cat).result;
  };
  const base = run(() => {});
  const atkFrame = base.breakdown!.atkFrame; // 14.311
  // 属性リング+4(10%)とその他アクセサリ(5%)は攻撃バフ枠に加算される
  const ring = run((s) => { s.members[0].equipment = { ringPct: 0.1, otherAtk: 0.05, destructionBuff: 0, piercing: { type: 'none', rate: 0 } }; });
  near(ring.breakdown!.equipAtk, 0.15);
  near(ring.damage / base.damage, (atkFrame + 0.15) / atkFrame, 1e-9);
  // ブレイクピアス15%: 10hitなので+5%。DPブレイク前のヒットに効く(今回はDPが厚いので全ヒット)
  const brk = run((s) => { s.members[0].equipment = { ringPct: 0, otherAtk: 0, destructionBuff: 0, piercing: { type: 'break', rate: 15 } }; });
  near(brk.damage / base.damage, (atkFrame + 0.05) / atkFrame, 1e-9);
  // アタックピアスはDPブレイク後のヒットだけ。DPが厚くて破壊されない場合は効果なし
  const atk = run((s) => { s.members[0].equipment = { ringPct: 0, otherAtk: 0, destructionBuff: 0, piercing: { type: 'attack', rate: 15 } }; });
  near(atk.damage, base.damage, 1e-6);
  // ブラストピアスは破壊率バフ: DPブレイク後のダメージが増える
  const thin = run(() => {}, 1_000_000);
  const blast = run((s) => { s.members[0].equipment = { ringPct: 0, otherAtk: 0, destructionBuff: 0, piercing: { type: 'blast', rate: 15 } }; }, 1_000_000);
  near(blast.breakdown!.blast, 0.15);
  assert.ok(blast.damage > thin.damage);
  // ドライブピアス: スキル攻撃1hitのOD増加が (1+ドライブ) 倍。10hit・15%なら 2.5%×1.15=2.87%(小数第4位で切り捨て) × 13hit
  const odBase = run((s) => { s.od = { gauge: 0, active: false, level: 0, actionsLeft: 0, afterOd: 'enemyTurn' }; });
  const drv = run((s) => { s.od = { gauge: 0, active: false, level: 0, actionsLeft: 0, afterOd: 'enemyTurn' }; s.members[0].equipment = { ringPct: 0, otherAtk: 0, destructionBuff: 0, piercing: { type: 'drive', rate: 15 } }; });
  near(odBase.odGain, 32.5);
  near(drv.breakdown!.odPerHit, 2.87, 1e-9);
  near(drv.odGain, 13 * 2.87, 1e-9);
  assert.equal(drv.breakdown!.totalHits, 13);
  // OD増加パッシブ: 自己(瑞原あいな+5%)と前衛全体(室伏理沙+20%)。全体は同じキャラを2回数えない
  const pas = run((s) => {
    s.od = { gauge: 0, active: false, level: 0, actionsLeft: 0, afterOd: 'enemyTurn' };
    s.members[0].odSelfPct = 5;
    const risa = createMember({ id: 'risa', name: '室伏理沙', character: '室伏理沙', stats: s.members[0].stats, odAllPct: 20 });
    const risa2 = createMember({ id: 'risa2', name: '室伏理沙', character: '室伏理沙', stats: s.members[0].stats, odAllPct: 20 });
    s.members.push(risa, risa2);
  });
  near(pas.breakdown!.odPerHit, 3.12, 1e-9); // 2.5% × (1 + 0.05 + 0.20) = 3.125 → 3.12
  // チェーン等の破壊率バフ: DPブレイク後のダメージが増える
  const chain = run((s) => { s.members[0].equipment = { ringPct: 0, otherAtk: 0, destructionBuff: 0.1, piercing: { type: 'none', rate: 0 } }; }, 1_000_000);
  assert.ok(chain.damage > thin.damage);
  near(chain.breakdown!.chain, 0.1);
  // 種別2(総攻撃など)には破壊率バフ・ブラスト/ドライブ・チェーンが効かない
  const sp2 = cat.skills.get(SKILL)!;
  cat.skills.set('特殊種別2', { ...sp2, name: '特殊種別2', kind: 2 });
  const sp = useSkill(
    (() => { const s = csvCase(1_000_000); s.members[0].equipment = { ringPct: 0, otherAtk: 0, destructionBuff: 0.1, piercing: { type: 'blast', rate: 15 } }; return s; })(),
    { casterId: 'kanon', skill: '特殊種別2', skillLevel: 10, orbEnhance: 5 }, cat,
  ).result;
  near(sp.breakdown!.blast, 0);
  near(sp.breakdown!.chain, 0);
}

// ── 1ターンの進行: 行動の予定 → 行動開始 ──
{
  const mkS = (name: string, over: Partial<SkillRec>): SkillRec => ({ name, weapon: null, element: null, target: null, hits: 0, sp: 2, spEquiv: 2, note: null, hitWeights: [], ...over });
  const c2 = loadCatalog(true);
  c2.grants.delete(SKILL);
  c2.skills.set('支援', mkS('支援', { effects: [{ trigger: 'cast', cond: {}, kind: 'sp', target: { t: 'all' }, amount: 3 }] }));
  c2.skills.set('追撃専用', mkS('追撃専用', { allowBack: true }));
  const mk = (id: string, sp = 20) => createMember({ id, name: id, stats: { power: 900, dex: 800, vit: 800, spi: 800, int: 600, luck: 600 }, sp });
  const base = (): BattleState => createBattle({ members: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => mk(id)), enemy: createEnemy({ name: 'e', stat: 600, dp: 1e9, hp: 1e9, affinity: { 斬: 1, 氷: 1 } }) });
  const atk = (id: string): Plan => ({ casterId: id, kind: 'skill', skill: SKILL, skillLevel: 1 });
  const none: EnemyPlan = { attack: false, kind: 'all', power: 1 };

  // 並び順の入れ替え(左右の移動で前衛・後衛をまたぐ)
  let s = base();
  assert.deepEqual(moveMember(s, 'c', -1).members.map((m) => m.id), ['a', 'c', 'b', 'd', 'e', 'f']);
  assert.deepEqual(moveMember(s, 'c', 1).members.map((m) => m.id), ['a', 'b', 'd', 'c', 'e', 'f']); // cが後衛1番目へ
  assert.equal(moveMember(s, 'a', -1), s); // 端はそのまま

  // 実行順: 攻撃を伴わないスキルが先、それぞれ左から
  const plans: Plan[] = [atk('a'), { casterId: 'b', kind: 'skill', skill: '支援' }, atk('c')];
  assert.deepEqual(orderPlans(s, plans, c2).map((p) => p.casterId), ['b', 'a', 'c']);
  s = moveMember(moveMember(s, 'c', -1), 'c', -1); // c, a, b の順に
  assert.deepEqual(orderPlans(s, plans, c2).map((p) => p.casterId), ['b', 'c', 'a']);
  assert.deepEqual(orderPlans(s, [{ casterId: 'a', kind: 'pass' }, atk('b')], c2).map((p) => p.casterId), ['b']); // 何もしない予定は除く

  // 先にターン開始が必要
  s = base();
  assert.throws(() => runRound(s, [atk('a')], none, c2), /ターン開始/);
  s = startTurn(s);
  assert.throws(() => startTurn(s), /すでに開始/);

  // 行動開始: 味方の行動 → 敵の行動 → ターン終了 → 次のターン開始
  const enemyHit: EnemyPlan = { attack: true, kind: 'all', power: 1 };
  const r = runRound(s, [atk('a'), { casterId: 'b', kind: 'skill', skill: '支援' }, { casterId: 'c', kind: 'normal' }], enemyHit, c2);
  assert.deepEqual(r.round.entries.map((e) => e.memberId), ['b', 'a', 'c']); // 支援が最初
  assert.equal(r.round.turnEnded, true);
  assert.equal(r.state.turn, 2);
  assert.equal(r.state.turnStarted, true); // 次のターンはもう開始済み(SP回復済み)
  assert.ok(r.round.taken && r.round.taken.length === 3); // 敵の攻撃は前衛3人
  assert.ok(r.state.members.slice(0, 3).every((m) => !m.acted));
  // SP(上限20): 支援が先に発動するので、aは 20(+3は上限で切られる)→ SKILL(13)で7 → 次ターン開始で+2 = 9
  assert.equal(r.state.members[0].sp, 9);
  assert.equal(r.state.members[1].sp, 20); // b: 20-2=18 → 全員+3で20(上限) → +2も上限
  assert.equal(r.state.members[3].sp, 20); // 後衛も毎ターン+2(上限20)
  near(r.state.od.gauge, 10 * 2.5 + 7.5);
  assert.equal(s.turn, 1); // 元の状態は変わらない

  // 実行できない行動が1つでもあれば、全体が実行されない
  const poor = cloneState(s); poor.members[2].sp = 1;
  assert.throws(() => runRound(poor, [atk('a'), atk('b'), atk('c')], none, c2), /SP不足/);
  assert.equal(poor.members[0].sp, 20);

  // 後衛は行動できない。追撃でしか発動しないスキルだけは後衛でも使える
  assert.throws(() => runRound(s, [atk('d')], none, c2), /後衛/);
  const back = runRound(s, [{ casterId: 'd', kind: 'skill', skill: '追撃専用' }], none, c2);
  assert.equal(back.round.entries[0].memberId, 'd');

  // OD(行動前に発動): OD中の行動ターンは敵が行動せず、ターンも進まない。終わると通常の行動選択に戻る
  let od = cloneState(s); od.od.gauge = 100;
  od = activateOd(od, false, 1); // 追加行動1
  const odRound = runRound(od, [atk('a')], enemyHit, c2);
  assert.equal(odRound.round.turnEnded, false);
  assert.equal(odRound.round.taken, null);
  assert.equal(odRound.state.od.active, false);
  assert.equal(odRound.state.turn, 1);
  assert.equal(odRound.state.members[0].acted, false); // 発動前の状況(未行動)に戻る
  const afterOd = runRound(odRound.state, [atk('b')], enemyHit, c2); // 通常の行動選択に戻っている
  assert.equal(afterOd.round.turnEnded, true);

  // OD(割り込み): その行動のあとにOD。残りの味方の行動は行われず、OD後に敵の行動 → ターン終了
  let it = cloneState(s); it.od.gauge = 100;
  const cut = runRound(it, [{ ...atk('a'), odAfter: 1 }, atk('b'), atk('c')], enemyHit, c2);
  assert.deepEqual(cut.round.entries.map((e) => e.memberId), ['a']); // b, c は行動しない
  assert.equal(cut.state.od.active, true);
  assert.equal(cut.round.turnEnded, false);
  const odTurn = runRound(cut.state, [atk('b')], enemyHit, c2); // OD1の追加行動
  assert.equal(odTurn.round.turnEnded, true); // OD後は敵の行動 → ターン終了
  assert.ok(odTurn.round.taken);
  assert.equal(odTurn.state.turn, 2);
}

console.log('battle tests passed');
