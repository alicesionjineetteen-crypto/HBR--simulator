import assert from 'node:assert/strict';
import { activeEffects, buildEntries, coverage, parseEffectText, styleKey } from '../src/engine/abilities.ts';
import { cloneState, createBattle, createEnemy, createMember, startBattle, startTurn, useSkill, endTurn, runRound, spCostReduction, activateOd, statBonus, setTactics, enemyAttack, activateMode } from '../src/engine/battle.ts';
import type { BattleState, EnemyPlan, Member, SkillRec } from '../src/engine/battle.ts';
import { loadAbilityBook, loadCatalog, loadSaEntries } from './helpers.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

// ── 文の解釈 ──
{
  const one = (t: string, d: 'passive' | 'cast' = 'passive') => parseEffectText(t, d);
  let p = one('ターン開始時、前衛にいると自身のSP+1');
  assert.deepEqual(p.unparsed, []);
  assert.equal(p.effects[0].kind, 'sp');
  assert.equal(p.effects[0].trigger, 'turnStart');
  assert.equal(p.effects[0].cond.front, true);

  p = one('バトル開始時、前衛にいるとオーバードライブゲージ+10%');
  assert.deepEqual([p.effects[0].kind, p.effects[0].trigger], ['od', 'battleStart']);
  assert.equal((p.effects[0] as any).amount, 10);

  p = one('オーバードライブ中、スキル攻撃力+20%');
  const od = p.effects[0] as any;
  assert.deepEqual([od.kind, od.who, od.amount, od.cond.od], ['skillAtk', 'self', 0.2, true]);

  p = one('味方全体の火属性スキル攻撃力を常時+5%');
  const all = p.effects[0] as any;
  assert.deepEqual([all.who, all.element, all.amount, all.trigger], ['all', '火', 0.05, 'passive']);

  p = one('SPの上限が30になる');
  assert.deepEqual([p.effects[0].kind, (p.effects[0] as any).amount], ['spCap', 30]);

  p = one('バトル開始時、前衛の闇属性スタイルのSP+2(出撃ごとに1回)');
  const el = p.effects[0] as any;
  assert.deepEqual([el.target.t, el.target.element, el.target.scope, el.amount, el.limit], ['element', '闇', 'front', 2, 1]);

  p = one('味方全体のSPを2上昇', 'cast');
  assert.deepEqual([p.effects[0].trigger, (p.effects[0] as any).target.t, (p.effects[0] as any).amount], ['cast', 'all', 2]);
  p = one('味方単体のSPを3上昇', 'cast');
  assert.equal((p.effects[0] as any).target.t, 'single');
  p = one('自身以外の味方単体のDPを回復し、SPを3上昇', 'cast');
  assert.equal((p.effects[0] as any).target.t, 'singleOther');
  p = one('オーバードライブゲージを50%上昇', 'cast');
  assert.deepEqual([p.effects[0].kind, (p.effects[0] as any).amount], ['od', 50]);
  p = one('確率でSP(+3)を回復', 'cast');
  assert.equal(p.effects[0].cond.chance, true);

  // 解釈できない文はそのまま残る
  p = one('ターン開始時、前衛にいると自身の防御力+10%');
  assert.equal(p.effects.length, 0);
  assert.equal(p.unparsed.length, 1);
  // 半角・全角の混在でも読める
  assert.equal((one('ターン開始時、前衛にいると自身のSP＋２').effects[0] as any).amount, 2);
}

// ── 実データでの解釈率 ──
{
  const es = loadSaEntries();
  const ab = es.filter((e) => e.isAbility);
  const c = coverage(ab);
  assert.ok(ab.length > 400);
  assert.ok((c.full + c.partial) / c.total > 0.48, `${JSON.stringify(c)}`);
  // 取りこぼしを見張る: SP・ODゲージに触れる文のうち、資料にある主な型は解釈できている
  const ok = ab.filter((e) => /ターン開始時.*前衛にいる.*自身のSP\+\d+/.test(e.row.text.normalize('NFKC').replace(/\s+/g, '')));
  assert.ok(ok.length >= 60, `${ok.length}`);
  for (const e of ok) assert.ok(e.parsed.effects.some((x) => x.kind === 'sp' && x.trigger === 'turnStart'), e.row.text);
  assert.equal(styleKey('SS Crying, or Tears'), styleKey('Crying, Tears'));
}

// ── 資料とスタイルの結びつけ ──
{
  const { styles, book, entries: es } = loadAbilityBook();
  const chars = new Set(es.map((e) => e.row.character));
  assert.ok(chars.size >= 60);
  // 資料のどのスタイル行も、既存スタイルか追加スタイルのどちらかに結びつく
  const known = new Set([...styles.map((s: any) => s.id), ...book.extraStyles.map((s) => s.id)]);
  for (const e of es) if (e.row.rarity !== 'マスター') assert.ok(known.has(book.styleIdOfRow.get(e)!), e.row.style);
  assert.ok(book.extraStyles.length < 80);
  // 基本衣装「-」は「基本(スタイルなし)」に結びつく
  const base = styles.find((s: any) => s.character === '大島一千子' && s.rarity === 'ー');
  assert.ok(book.styleEntries(base.id).length > 0);
  // マスタースキルはキャラ単位
  assert.ok(book.masterEntries('逢川めぐみ').length > 0);
}

// ── アビリティの実行 ──
const cat = loadCatalog(true);
const SKILL = 'フィンブル・ダンス(氷)';
cat.grants.delete(SKILL);

function party(abilityTexts: Record<string, string[]>, opts: { elements?: Record<string, string>; sp?: number } = {}): BattleState {
  const mk = (id: string, texts: string[]): Member => {
    const m = createMember({
      id, name: id, character: id, stats: { power: 1008, dex: 782, vit: 700, spi: 700, int: 685, luck: 685 },
      element: opts.elements?.[id] ?? null,
    });
    m.abilities = texts.flatMap((t, i) => parseEffectText(t).effects.map((fx) => ({ ...fx, id: `${id}#${i}`, source: `${id}の効果` })));
    return m;
  };
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const enemy = createEnemy({ name: 'e', stat: 600, dp: 50_000_000, hp: 1e9, affinity: { 斬: 1, 氷: 1 } });
  return createBattle({ members: ids.map((id) => mk(id, abilityTexts[id] ?? [])), enemy, sp: opts.sp ?? 10 });
}
const sps = (s: BattleState) => s.members.map((m) => m.sp);

// バトル開始時: 前衛にいるときだけ。1回だけ
{
  let s = party({ a: ['バトル開始時、前衛にいると自身のSP+3'], e: ['バトル開始時、前衛にいると自身のSP+3'], b: ['バトル開始時、味方全体のSP+1'] });
  s = startBattle(s);
  assert.deepEqual(sps(s), [13 + 1, 10 + 1, 10 + 1, 10 + 1, 10 + 1, 10 + 1]); // a(前衛)+3、e(後衛)は無効、bの全体+1
  assert.throws(() => startBattle(s), /適用済み/);
  // 上限(20)でとまる
  const full = party({ a: ['バトル開始時、前衛にいると自身のSP+30'] });
  assert.equal(startBattle(full).members[0].sp, 20);
}

// ターン開始時
{
  let s = party({ a: ['ターン開始時、前衛にいると自身のSP+1'], d: ['ターン開始時、前衛にいると自身のSP+1'] });
  s = startTurn(s);
  assert.deepEqual(sps(s).slice(0, 4), [10 + 2 + 1, 10 + 2, 10 + 2, 10 + 2]); // 後衛も毎ターン+2。前衛限定の+1はaだけ(後衛dには入らない)
}

// 属性スタイルのSP / 自身以外
{
  let s = party({ a: ['バトル開始時、前衛の氷属性スタイルのSP+2'] }, { elements: { a: '氷', b: '氷', c: '火', e: '氷' } });
  s = startBattle(s);
  assert.deepEqual(sps(s), [12, 12, 10, 10, 10, 10]); // 前衛の氷(a,b)だけ。後衛eは対象外
}

// ターン開始時のOD / ブレイク時 / 確率
{
  let s = party({ a: ['ターン開始時、前衛にいるとオーバードライブゲージ+10%'], b: ['ターン開始時、確率でSP+5'] });
  s.members[1].abilities = parseEffectText('ターン開始時、確率で自身のSP+5').effects;
  const never = startTurn(s);
  near(never.od.gauge, 10);
  assert.equal(never.members[1].sp, 12); // 確率効果は既定で発動しない
  const always = startTurn({ ...cloneState(s), config: { ...s.config, chanceMode: 'always' } });
  assert.equal(always.members[1].sp, 17);
}

// 攻撃バフ: OD中だけ / 味方全体の属性限定 / 破壊率
{
  const run = (s: BattleState, who = 'a', od = false) => {
    const t = cloneState(s);
    if (od) t.od = { gauge: 0, active: true, level: 1, actionsLeft: 1, afterOd: 'enemyTurn' };
    return useSkill(t, { casterId: who, skill: SKILL, skillLevel: 10, orbEnhance: 5 }, cat).result;
  };
  const base = party({}, { sp: 20 });
  const r0 = run(base);
  const withOd = party({ a: ['オーバードライブ中、スキル攻撃力+20%'] }, { sp: 20 });
  near(run(withOd).breakdown!.abilityAtk, 0); // OD中でなければ効かない
  near(run(withOd, 'a', true).breakdown!.abilityAtk, 0.2);
  // 味方全体の氷属性: bの効果が、aの氷スキルに乗る。火属性のものは乗らない
  const team = party({ b: ['味方全体の氷属性スキル攻撃力を常時+10%', '味方全体の火属性スキル攻撃力を常時+50%'] }, { sp: 20 });
  near(run(team).breakdown!.abilityAtk, 0.1);
  assert.ok(run(team).damage > r0.damage);
  // 破壊率バフ: DPが薄いときにダメージが増える
  const thin = (s: BattleState) => { const t = cloneState(s); t.enemy.dp = 5_000; return t; };
  const d0 = run(thin(base)).damage;
  const d1 = run(thin(party({ a: ['自身のスキル攻撃時の破壊率上昇量+30%'] }, { sp: 20 }))).damage;
  assert.ok(d1 > d0);
}

// ブレイク時のODゲージ・SP
{
  let s = party({ a: ['自身の攻撃で敵をブレイクしたとき、オーバードライブゲージ+10%'] }, { sp: 20 });
  s.enemy.dp = 5_000;
  const { result, state } = useSkill(s, { casterId: 'a', skill: SKILL, skillLevel: 10, orbEnhance: 5 }, cat);
  assert.equal(result.broke, true);
  near(state.od.gauge, result.odGain + 10);
  assert.ok(result.notes.some((n) => n.includes('ODゲージ+10%')));
}

// スキル本文の効果: SPを配る / 対象が必要 / 0以上で使用可能 / 使用回数
{
  const s = party({});
  const mkSkill = (name: string, over: Partial<SkillRec>): SkillRec => ({
    name, weapon: null, element: null, target: null, hits: 0, sp: 3, spEquiv: 3, note: null, hitWeights: [], ...over,
  });
  const c2 = loadCatalog(true);
  c2.skills.set('全体SP', mkSkill('全体SP', { effects: parseEffectText('味方全体のSPを2上昇', 'cast').effects }));
  c2.skills.set('単体SP', mkSkill('単体SP', { effects: parseEffectText('味方単体のSPを3上昇', 'cast').effects }));
  c2.skills.set('ゼロ以上', mkSkill('ゼロ以上', { sp: 17, spEquiv: 17, minSp: 0 }));
  c2.skills.set('一回だけ', mkSkill('一回だけ', { sp: 0, spEquiv: 0, usesMax: 1 }));

  const all = useSkill(s, { casterId: 'a', skill: '全体SP' }, c2);
  assert.deepEqual(sps(all.state), [10 - 3 + 2, 12, 12, 12, 12, 12]); // 使用者は消費3を引いてから+2
  assert.ok(all.result.notes[0].includes('SP+2'));

  assert.throws(() => useSkill(s, { casterId: 'a', skill: '単体SP' }, c2), /味方を選んで/);
  const one = useSkill(s, { casterId: 'a', skill: '単体SP', allyTargetId: 'e' }, c2); // 後衛にも渡せる
  assert.deepEqual(sps(one.state), [7, 10, 10, 10, 13, 10]);

  // SP0以上で使えるスキル: SPが足りなくても使え、SPはマイナスになる
  const low = cloneState(s); low.members[0].sp = 2;
  assert.throws(() => useSkill(low, { casterId: 'a', skill: '単体SP', allyTargetId: 'b' }, c2), /SP不足/);
  const neg = useSkill(low, { casterId: 'a', skill: 'ゼロ以上' }, c2);
  assert.equal(neg.state.members[0].sp, 2 - 17);
  const zero = cloneState(s); zero.members[0].sp = -1;
  assert.throws(() => useSkill(zero, { casterId: 'a', skill: 'ゼロ以上' }, c2), /SP不足/);

  // 使用回数の上限(別のキャラの行動ターンに分ける)
  const once = useSkill(s, { casterId: 'a', skill: '一回だけ' }, c2).state;
  assert.throws(() => useSkill(endTurn(once), { casterId: 'a', skill: '一回だけ' }, c2), /使用回数/);
}

// 資料の実スキル: カタログの同名スキルに本文の効果が結びつく
{
  const withText = [...cat.skills.values()].filter((r) => r.effects?.length);
  assert.ok(withText.length > 50, `${withText.length}`);
  assert.ok([...cat.skills.values()].some((r) => r.usesMax !== undefined));
}

// 開放した凸数までのアビリティだけが有効になる
{
  const es = buildEntries([
    { unit: 'x', character: 'テスト', rarity: 'SS', role: 'a', style: 's', kind: '初期アビリティ', name: '初期', sp: '-', text: 'ターン開始時、前衛にいると自身のSP+1' },
    { unit: 'x', character: 'テスト', rarity: 'SS', role: 'a', style: 's', kind: '3凸アビリティ', name: '三凸', sp: '-', text: 'SPの上限が30になる' },
    { unit: 'x', character: 'テスト', rarity: 'SS', role: 'a', style: 's', kind: '5凸アビリティ', name: '五凸', sp: '-', text: 'バトル開始時、味方全体のSP+1' },
  ]);
  assert.deepEqual(activeEffects(es, 0).map((e) => e.kind), ['sp']);
  assert.deepEqual(activeEffects(es, 3).map((e) => e.kind), ['sp', 'spCap']);
  assert.equal(activeEffects(es, 10).length, 3);
}

// ── 追加した効果の解釈 ──
{
  const one = (x: string, d: 'passive' | 'cast' = 'passive') => parseEffectText(x, d);
  const e0 = (x: string): any => one(x).effects[0];
  assert.deepEqual([e0('味方全体の消費SPを常時-1').kind, e0('味方全体の消費SPを常時-1').target.t, e0('味方全体の消費SPを常時-1').amount], ['spCost', 'all', 1]);
  assert.deepEqual([e0('味方全体の氷属性スタイルの消費SPが常時-1').target.element], ['氷']);
  // 部隊の全能力と、続く「消費SP-1」は同じ対象
  const unit = one('31Eの隊員の全能力が常時+10。消費SP-1').effects as any[];
  assert.deepEqual(unit.map((e) => [e.kind, e.target.t, e.target.unit, e.amount]), [['statAll', 'unit', '31E', 10], ['spCost', 'unit', '31E', 1]]);
  const names = e0('丸山 豊後 小笠原の全能力が常時+10');
  assert.deepEqual([names.kind, names.target.names.length], ['statAll', 3]);
  const cd = e0('味方全体の火属性スタイルのクリティカルダメージを常時+20%');
  assert.deepEqual([cd.kind, cd.who, cd.element, cd.amount], ['critDamage', 'all', '火', 0.2]);
  const front = e0('行動開始時に前衛にいると前衛の突属性のスキル攻撃力+10%');
  assert.deepEqual([front.kind, front.who, front.element, front.trigger], ['skillAtk', 'front', '突', 'actionStart']);
  assert.deepEqual([e0('自身の連撃数(中ダメージ)を常時+3').kind, e0('自身の連撃数(中ダメージ)を常時+3').size, e0('自身の連撃数(中ダメージ)を常時+3').hits], ['combo', 'comboM', 3]);
  const gb = e0('バトル開始時、前衛にいると自身の連撃数(大ダメージ)を2回上げる');
  assert.deepEqual([gb.kind, gb.icon, gb.amount, gb.turns], ['grantBuff', 'comboL', 0.5, null]);
  const fld = e0('バトル開始時、氷属性強化フィールド(弱)を展開(永続)');
  assert.deepEqual([fld.kind, fld.icon, fld.element, fld.amount, fld.turns, fld.target], ['grantBuff', 'elemField', '氷', 0.35, null, 'all']);
  assert.deepEqual([e0('味方全体のスキル使用回数上限+1').kind, e0('敵行動開始時、氷属性弱点の敵の攻撃ステータスを30下げる').amount], ['usesBonus', 30]);
  const mor = e0('スキル【ときめきスライダー】使用時、自身の士気レベルを2上昇');
  assert.deepEqual([mor.kind, mor.trigger, mor.skillName, mor.levels], ['morale', 'afterSkill', 'ときめきスライダー', 2]);
  assert.equal(e0('自身がEXスキル使用後、氷属性スタイルの士気レベルを1上昇(最大レベル5)').trigger, 'afterEx');
  const cnt = e0('バトル開始時、火属性スタイルが3体以上のとき、味方全体の火属性スキル攻撃力+30%');
  assert.deepEqual([cnt.cond.elementAtLeast.n, cnt.who, cnt.amount], [3, 'all', 0.3]);
  const cap = e0('バトル開始時、味方全体のSP+2(SP30まで上限突破可)');
  assert.deepEqual([cap.kind, cap.cap, cap.amount], ['sp', 30, 2]);
  // 実データ: 追撃・DP回復・防御力アップ以外の解釈できていない文は、残りの種類が限られている
  const left = loadSaEntries().filter((e) => e.isAbility).flatMap((e) => e.parsed.unparsed).filter((u) => !/追撃|DP|防御/.test(u));
  assert.ok(left.length < 130, `${left.length}`);
}

// ── 追加した効果の実行 ──
{
  const mkSkill = (name: string, over: Partial<SkillRec> = {}): SkillRec => ({
    name, weapon: null, element: null, target: null, hits: 0, sp: 4, spEquiv: 4, note: null, hitWeights: [], ...over,
  });
  const c3 = loadCatalog(true);
  c3.grants.delete(SKILL);
  const run = (s: BattleState, who = 'a', crit = false) => useSkill(cloneState(s), { casterId: who, skill: SKILL, skillLevel: 10, orbEnhance: 5, crit }, c3);

  // 消費SPの軽減(0より小さくならない)。対象が合わない人には効かない
  let s = party({ b: ['味方全体の消費SPを常時-3'] }, { sp: 20 });
  assert.equal(spCostReduction(s, s.members[0]), 3);
  assert.equal(run(s).state.members[0].sp, 20 - 10); // 消費13 → 10
  s = party({ b: ['味方全体の消費SPを常時-30'] }, { sp: 20 });
  assert.equal(run(s).state.members[0].sp, 20); // 0まで
  s = party({ b: ['味方全体の氷属性スタイルの消費SPが常時-2'] }, { sp: 20, elements: { a: '氷', c: '火' } });
  assert.equal(run(s, 'a').state.members[0].sp, 20 - 11);
  assert.equal(run(s, 'c').state.members[2].sp, 20 - 13);

  // 部隊の全能力: 能力値が上がり、スキル効果値が増える
  const base = party({}, { sp: 20 });
  const withUnit = party({ b: ['31Eの隊員の全能力が常時+50'] }, { sp: 20 });
  withUnit.members[0].unit = '31E';
  assert.ok(run(withUnit).result.breakdown!.skillPower > run(base).result.breakdown!.skillPower);
  withUnit.members[0].unit = '31A'; // 部隊が違えば効かない
  near(run(withUnit).result.breakdown!.skillPower, run(base).result.breakdown!.skillPower);

  // クリティカルダメージ: クリティカルのときだけ倍率に乗る。クリティカル率は表示用に出る
  const cdm = party({ b: ['味方全体の氷属性スキル攻撃力を常時+0%', 'クリティカルダメージ+0%'] }, { sp: 20 });
  const crit = party({ a: ['味方全体の火属性スタイルのクリティカルダメージを常時+30%'] }, { sp: 20 });
  near(run(crit, 'a', true).result.breakdown!.critMult, 1.5); // 氷スキルなので火限定は効かない
  const crit2 = party({ a: ['味方全体の氷属性スタイルのクリティカルダメージを常時+30%'] }, { sp: 20 });
  crit2.members.forEach((m) => { m.element = '氷'; });
  const r2 = run(party({ a: ['行動開始時前衛にいると、自身のクリティカルダメージ+30%'] }, { sp: 20 }), 'a', true).result;
  near(r2.breakdown!.critMult, 1.8);
  assert.ok(r2.breakdown!.critRate >= 1.5 && r2.breakdown!.critRate <= 10);
  void cdm;

  // 連撃数(常時): 追加ヒットが増え、OD増加もそのぶん増える(中=12%/hit)
  const noCombo = run(base).result;
  const cmb = run(party({ a: ['自身の連撃数(中ダメージ)を常時+3'] }, { sp: 20 })).result;
  assert.equal(cmb.breakdown!.totalHits - noCombo.breakdown!.totalHits, 3);
  near(cmb.odGain - noCombo.odGain, 3 * 2.5);

  // 属性限定のバフ付与: 氷のフィールドは氷スキルにだけ効く
  let fs = party({ a: ['バトル開始時、氷属性強化フィールド(弱)を展開(永続)'] }, { sp: 20 });
  fs = startBattle(fs);
  near(fs.members[3].pool.totalFor('elemField', '氷', '斬'), 0.35); // 全員に永続
  near(fs.members[3].pool.totalFor('elemField', '火', '斬'), 0);
  near(run(fs, 'b').result.breakdown!.atkFrame - run(party({}, { sp: 20 }), 'b').result.breakdown!.atkFrame, 0.35);

  // 士気: Lv2ごとに全能力+10
  const mo = party({ a: ['スキル【フィンブル・ダンス】使用時、自身の士気レベルを2上昇'] }, { sp: 20 });
  const afterFirst = run(mo).state;
  assert.equal(afterFirst.members[0].morale, 2);
  const nxt = endTurn(afterFirst);
  nxt.members[0].sp = 20;
  const r3 = useSkill(nxt, { casterId: 'a', skill: SKILL, skillLevel: 10, orbEnhance: 5 }, c3).result;
  assert.equal(statBonus(nxt, nxt.members[0]), 10); // 士気Lv2 = 全能力+10
  assert.ok(r3);
  const exSkill = new Map(c3.skills); // EXスキル使用後
  c3.skills.set(SKILL, { ...c3.skills.get(SKILL)!, isEx: true });
  const ex = party({ a: ['自身がEXスキル使用後、氷属性スタイルの士気レベルを1上昇(最大レベル5)'] }, { sp: 20, elements: { a: '氷', b: '氷', c: '火' } });
  const exAfter = run(ex).state;
  assert.deepEqual(exAfter.members.map((m) => m.morale), [1, 1, 0, 0, 0, 0]);
  c3.skills.set(SKILL, exSkill.get(SKILL)!);

  // 士気は最大Lv10(全能力+50)
  const hi = party({}, { sp: 20 }); hi.members[0].morale = 10;
  assert.equal(statBonus(hi, hi.members[0]), 50);

  // 前衛限定の攻撃バフ(武器種指定)と、編成の属性数の条件
  const fr = party({ b: ['行動開始時に前衛にいると前衛の斬属性のスキル攻撃力+10%'] }, { sp: 20 });
  near(run(fr, 'a').result.breakdown!.abilityAtk, 0.1); // 斬属性スキルを使う前衛
  const el3 = party({ a: ['バトル開始時、氷属性スタイルが3体以上のとき、味方全体の氷属性スキル攻撃力+30%'] }, { sp: 20, elements: { a: '氷', b: '氷' } });
  near(run(el3).result.breakdown!.abilityAtk, 0); // 2体では効かない
  el3.members[2].element = '氷';
  near(run(el3).result.breakdown!.abilityAtk, 0.3);

  // スキル使用回数の上限+1
  const ub = party({ a: ['味方全体のスキル使用回数上限+1'] }, { sp: 20 });
  const c4 = loadCatalog(true); c4.skills.set('限定', mkSkill('限定', { sp: 0, spEquiv: 0, usesMax: 1 }));
  const once = useSkill(ub, { casterId: 'b', skill: '限定' }, c4).state;
  const twice = useSkill(endTurn(once), { casterId: 'b', skill: '限定' }, c4).state; // 上限2回
  assert.throws(() => useSkill(endTurn(twice), { casterId: 'b', skill: '限定' }, c4), /使用回数/);

  // 敵行動開始時に、弱点の敵の攻撃ステータスを下げる
  const guard = (texts: string[]) => {
    const g = party({ a: texts }, { sp: 20 });
    g.turnStarted = true;
    g.enemy.affinity = { 氷: 2 };
    g.enemy.stat = 700; g.enemy.baseDamage = 1000;
    const plan: EnemyPlan = { attack: true, kind: 'single', targetId: 'a', power: 1 };
    return runRound(g, [], plan, c4).round.taken![0].damage;
  };
  assert.ok(guard(['敵行動開始時、氷属性弱点の敵の攻撃ステータスを200下げる']) < guard([]));
  assert.equal(guard(['敵行動開始時、光属性弱点の敵の攻撃ステータスを200下げる']), guard([])); // 弱点でなければ効かない

  // 自身のスキルのOD増加量+N%
  const od = run(party({ a: ['自身のODゲージ上昇量+20%'] }, { sp: 20 })).result;
  near(od.breakdown!.odPerHit, 3, 1e-9); // 2.5% × 1.2
}

console.log('ability tests passed');

// OD消費軽減: 発動条件は変わらず、支払いだけレベル×15%軽減
{
  const s = party({ a: ['オーバードライブ発動時のゲージの消費量が常時-15%'] });
  s.od.gauge = 300;
  near(activateOd(s, false, 3).od.gauge, 45);
  s.od.gauge = 85;
  assert.throws(() => activateOd(s, false, 1));
}

// 回数制の攻撃バフは攻撃スキルで消費し、予約が繰り上がる
{
  const s = party({});
  const pool = s.members[0].pool;
  for (const id of ['x', 'y', 'z']) pool.add({ id, icon: 'skillAtk', value: 0.5, turns: null, source: id, onUse: true });
  pool.tick();
  near(pool.total('skillAtk'), 1);
  pool.consume([]);
  near(pool.total('skillAtk'), 0.5);
}
console.log('answer tests passed');

const atk = (s: BattleState) => useSkill(cloneState(s), { casterId: 'a', skill: SKILL, skillLevel: 10, orbEnhance: 5 }, cat).result.breakdown!.atkFrame;
// タクティクス枠: 超越は氷6人で90%→3回で100%、OD+100は1回だけ
{
  let s = party({}, { elements: Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((i) => [i, '氷'])), sp: 20 });
  s = setTactics(s, { t: 'transcend', element: '氷' });
  assert.equal(s.gauge, 90);
  const before = atk(s);
  s.gauge = 100;
  near(atk(s) - before, 3);
}
// シンクロLv3は200%開始、対象部隊は消費SP-1
{
  const s0 = party({});
  s0.members[0].unit = '31A';
  const s = setTactics(s0, { t: 'sync', unit: '31A', level: 3 });
  assert.equal(s.gauge, 200);
  assert.equal(spCostReduction(s, s.members[0]), 1);
  assert.equal(spCostReduction(s, s.members[1]), 0);
}
console.log('tactics tests passed');

// 影分身: 敵の攻撃を無効化して回数を消費する
{
  const s = party({ a: ['バトル開始時、自身に影分身(2回)を付与する'] });
  const b = startBattle(s);
  assert.equal(b.members[0].shadow, 2);
  const r = enemyAttack(b, { kind: 'single', targetId: 'a', power: 1 });
  assert.equal(r.results[0].damage, 0);
  assert.equal(r.state.members[0].shadow, 1);
}
// 歌姫の加護: 通常のEXは回数を超えて使え、「限定」は超えられない
{
  const s = party({}, { sp: 20 });
  s.members[0].utahime = 1;
  s.members[0].uses[SKILL] = 99;
  const base = cat.skills.get(SKILL)!;
  const use = (usesLimited: boolean) => useSkill(cloneState(s), { casterId: 'a', skill: SKILL }, { ...cat, skills: new Map([[SKILL, { ...base, isEx: true, usesMax: 1, usesLimited }]]) });
  assert.ok(use(false).result);
  assert.throws(() => use(true));
}
console.log('shadow tests passed');

// 鬼神: 攻撃力+300%、3ターン後に1ターン行動不能
{
  const s = party({}, { sp: 20 });
  s.members[0].character = '手塚咲';
  let k = activateMode(s, 'a', 'kishin');
  assert.equal(k.od.gauge, s.od.gauge + 15);
  near(atk(k) - atk(s), 4.2); // 鬼道+300% と 心眼+120%(計算機の心眼表)
  k = endTurn(endTurn(endTurn(k)));
  assert.equal(k.members[0].mode, undefined);
  assert.equal(k.members[0].stun, 1);
}
// EP: バトル開始時+5、上限10
{
  const b = startBattle(party({ a: ['バトル開始時、自身のEP+5', 'ターン開始時、自身以外の味方全体のDPを3%減少させ、自身のEP+2'] }));
  assert.equal(b.members[0].ep, 7);
}
console.log('mode tests passed');

// サバイブストラテジー: SP20以上で自身-3、味方+1
{
  const s = party({ a: ['ターン開始時自身のSPが20以上のとき、自身のSP-3。自身を除く味方全体のSP+1(SP99まで上限突破可)'] }, { sp: 20 });
  const plain = startTurn(cloneState(party({}, { sp: 20 })));
  const t = startTurn(cloneState(s));
  assert.equal(t.members[1].sp, plain.members[1].sp + 1);
  assert.equal(t.members[0].sp, plain.members[0].sp - 3);
}
console.log('survive tests passed');

// 追加ターン: 自身に付与でき、追加ターン中は連鎖しない。神獣の鼓動は出撃中5回まで
{
  const s = party({ a: ['自身が追加ターン開始時、自身のSP+2、士気レベル+2、トークン+2(出撃中5回)'] }, { sp: 20 });
  const base = cat.skills.get(SKILL)!;
  const c = { ...cat, skills: new Map([[SKILL, { ...base, extraTurn: 'self' as const, extraNoChain: true }]]) };
  const r1 = useSkill(cloneState(s), { casterId: 'a', skill: SKILL }, c).state;
  assert.equal(r1.members[0].acted, false);
  assert.equal(r1.members[0].extra, true);
  assert.equal(r1.members[0].tokens, 2);
  r1.members[0].sp = 20;
  const r2 = useSkill(r1, { casterId: 'a', skill: SKILL }, c).state;
  assert.equal(r2.members[0].acted, true); // 追加ターン中は追加ターンが発生しない
}
// 気魄: トークン1つにつき+10%(トークン10で+100%)
{
  const s = party({ a: ['行動開始時、自身のトークン1つにつき自身のスキル攻撃時の破壊率上昇量&スキル攻撃力+10%'] }, { sp: 20 });
  const a0 = atk(s);
  s.members[0].tokens = 10;
  near(atk(s) - a0, 1);
}
console.log('extra turn tests passed');

// 味方単体への追加ターン: 未行動の相手には、その人の行動のあとに発生する
{
  const s = party({ b: ['自身が追加ターン開始時、自身のSP+2'] }, { sp: 20 });
  const base = cat.skills.get(SKILL)!;
  const c = { ...cat, skills: new Map([[SKILL, { ...base, extraTurn: 'ally' as const }]]) };
  const r1 = useSkill(cloneState(s), { casterId: 'a', skill: SKILL, allyTargetId: 'b' }, c).state;
  assert.equal(r1.members[1].extraQ, 1);
  assert.equal(r1.members[1].extra, undefined);
  const r2 = useSkill(r1, { casterId: 'b', skill: SKILL }, c).state; // bの通常の行動
  assert.equal(r2.members[1].extra, true);
  assert.equal(r2.members[1].acted, false);
}
// 手塚咲の飛翔、佐月マリのアフターサービスの文を解釈できる
{
  const e = (t: string) => parseEffectText(t).effects[0];
  assert.equal(e('自身が追加ターン開始時、自身のSP+2').kind, 'extraStart');
  assert.equal(e('自身が追加ターン開始時、自身以外の味方のSP+2').kind, 'extraSpOthers');
}
console.log('extra ally tests passed');
