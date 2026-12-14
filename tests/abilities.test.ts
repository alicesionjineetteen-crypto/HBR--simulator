import assert from 'node:assert/strict';
import { activeEffects, buildEntries, coverage, parseEffectText, styleKey } from '../src/engine/abilities.ts';
import { cloneState, createBattle, createEnemy, createMember, startBattle, startTurn, useSkill, endTurn } from '../src/engine/battle.ts';
import type { BattleState, Member, SkillRec } from '../src/engine/battle.ts';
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

console.log('ability tests passed');
