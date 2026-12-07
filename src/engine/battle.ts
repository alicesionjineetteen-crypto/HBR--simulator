/**
 * HBR シミュレータ バトル状態層 v0
 * engine.ts(純粋関数)の上に、SP・OD・ターン進行・バフ/デバフの持続を載せる。
 * 状態は useSkill 等が複製して返す(元の状態は変更しない)。
 *
 * [要確認] が付いた箇所は、データ・ドキュメントに裏付けがない仮定。設定(BattleConfig)で変更できる。
 */
import {
  EffectPool,
  addOdForAttack,
  affinityMultiplier,
  attackRangeFromSp,
  buildHits,
  defenseDebuffFrame,
  effectiveEnemyStat,
  enhanceEffect,
  orbBonus,
  skillBaseDamage,
  skillDestructionRate,
  skillEffectValue,
  simulateHits,
  OD_DAMAGE_MULT,
  OD_LEVELS,
} from './engine.ts';
import type { DESTRUCTION_FACTOR, EffectKind, OdState } from './engine.ts';

// ───────────────────────── データ型 ─────────────────────────

export interface Stats {
  power: number; // 力
  dex: number; // 器用
  vit: number; // 体力
  spi: number; // 精神
  int: number; // 知性
  luck: number; // 運
}

export interface SkillRec {
  name: string;
  weapon: string | null; // 斬/突/打
  element: string | null; // 火/氷/雷/光/闇/無
  target: '単体' | '範囲' | null;
  hits: number;
  sp: number; // 消費SP
  spEquiv: number; // 消費SP相当値(閾値・基礎威力の計算に使う)
  note: string | null;
  hitWeights: number[];
  user?: string | null; // 使用者(スキル表の記載)
  /** true: スキル表に無く、付与効果の閾値から消費SPを逆算した値(付帯効果で多少ずれる) */
  spDerived?: boolean;
}

/** スキルが付与するバフ/デバフ。値は小数(65% → 0.65) */
export interface Grant {
  icon: string;
  side: 'self' | 'enemy';
  kind: 'buff' | 'debuff';
  min: number;
  max: number;
  threshold: number;
  orbMax: number;
  levelMax: number;
  preAttack: boolean;
  sp?: number; // デバフ表に載っているSP相当
  fixed?: boolean; // 能力値に依存しない固定値(クリティカル威力・属性フィールドなど)
  critBuff?: boolean; // クリティカル確率バフ(宝珠 4% → 2%)
}

export interface Catalog {
  skills: Map<string, SkillRec>;
  grants: Map<string, Grant[]>;
}

export interface Member {
  id: string;
  name: string;
  stats: Stats;
  /** アビリティ・アクセサリ等、バフ枠に直接加算する攻撃力(小数) */
  passiveAtk: number;
  /** 破壊率バフ(ピアス等)。skillDestruction に (1+値) で掛かる */
  destructionBonus: number;
  /** アビリティによるターン開始時のSP回復量の上乗せ(基本回復は config.spPerTurn) */
  spRegenBonus: number;
  pool: EffectPool;
}

export interface Enemy {
  name: string;
  stat: number;
  dp: number;
  hp: number;
  dr: number; // 敵の破壊率係数(%の数値。例: 6)
  destruction: number; // 現在の破壊率 (1.0 = 100%)
  destructionCap: number;
  affinity: Record<string, number>; // 斬/突/打/火/氷/雷/光/闇/無 → 倍率
  pool: EffectPool;
}

export interface BattleConfig {
  spPerTurn: number; // [要確認] ターン開始時のSP回復
  spCap: number; // [要確認] SP上限
  battleType: 'scoreAttackEx' | 'other';
  comboChunk: number; // 連撃を何%ずつのヒットに分けるか(DPブレイクのタイミングにだけ影響)
  defaultTurns: number; // [要確認] バフ/デバフの持続ターン(データ表に持続ターンがない)
}

export const DEFAULT_CONFIG: BattleConfig = {
  spPerTurn: 2,
  spCap: 99,
  battleType: 'other',
  comboChunk: 0.25,
  defaultTurns: 3,
};

export interface OdPhase {
  gauge: number; // % (OdState互換)
  active: boolean;
  level: number;
  actionsLeft: number; // OD中の残り行動ターン
  afterOd: 'enemyTurn' | 'playerTurn';
}

export interface BattleState {
  turn: number;
  sp: number;
  od: OdPhase;
  members: Member[];
  enemy: Enemy;
  config: BattleConfig;
  log: string[];
}

// ───────────────────────── 生成・複製 ─────────────────────────

export function createMember(m: Partial<Member> & { id: string; name: string; stats: Stats }): Member {
  return { passiveAtk: 0, destructionBonus: 0, spRegenBonus: 0, pool: new EffectPool(), ...m };
}

export function createEnemy(e: Partial<Enemy> & { name: string; stat: number; dp: number; hp: number }): Enemy {
  return {
    dr: 6,
    destruction: 1,
    destructionCap: 9.99,
    affinity: {},
    pool: new EffectPool(),
    ...e,
  };
}

export function createBattle(p: {
  members: Member[];
  enemy: Enemy;
  sp?: number;
  config?: Partial<BattleConfig>;
}): BattleState {
  return {
    turn: 1,
    sp: p.sp ?? 5,
    od: { gauge: 0, active: false, level: 0, actionsLeft: 0, afterOd: 'enemyTurn' },
    members: p.members,
    enemy: p.enemy,
    config: { ...DEFAULT_CONFIG, ...p.config },
    log: [],
  };
}

export function cloneState(s: BattleState): BattleState {
  return {
    ...s,
    od: { ...s.od },
    members: s.members.map((m) => ({ ...m, stats: { ...m.stats }, pool: m.pool.clone() })),
    enemy: { ...s.enemy, affinity: { ...s.enemy.affinity }, pool: s.enemy.pool.clone() },
    config: { ...s.config },
    log: [...s.log],
  };
}

// ───────────────────────── スキルが参照する能力値 (まとめ④) ─────────────────────────

const STAT_NAMES: Record<string, keyof Stats> = {
  力: 'power', 器用: 'dex', 体力: 'vit', 精神: 'spi', 知性: 'int', 運: 'luck',
};

/** 攻撃スキルの能力値。[対HP]=(力×2+器用)/3, [対DP]=(力+器用×2)/3, ○○依存=その能力値, それ以外=(力+器用)/2 */
export function attackStat(s: Stats, note: string | null): number {
  const n = note ?? '';
  const dep = /(力|器用|体力|精神|知性|運)依存/.exec(n);
  if (dep) return s[STAT_NAMES[dep[1]]];
  if (n.includes('対HP')) return (s.power * 2 + s.dex) / 3;
  if (n.includes('対DP')) return (s.power + s.dex * 2) / 3;
  return (s.power + s.dex) / 2;
}

/** デバフの能力値。脆弱=(知+運×2)/3, それ以外=(知×2+運)/3 */
export function debuffStat(s: Stats, icon: string): number {
  return icon === 'weak' || icon === 'weakPerm' ? (s.int + s.luck * 2) / 3 : (s.int * 2 + s.luck) / 3;
}

const ENHANCE_BUFF_ICONS = new Set(['skillAtk', 'elemAtk', 'charge']);
const DEBUFF_ICONS = new Set([
  'defDown', 'defDownPerm', 'elemDefDown', 'elemDefDownPerm', 'dpDefDown', 'weak', 'weakPerm', 'resistDown', 'resistDownShort',
]);

// ───────────────────────── 付与効果の計算 ─────────────────────────

export function grantValue(
  g: Grant,
  c: { casterStats: Stats; enemyStat: number; skillLevel: number; orbEnhance: number; enhance: number },
): number {
  if (g.fixed) return g.min;
  const level = Math.min(c.skillLevel, g.levelMax);
  const orb = Math.min(c.orbEnhance, g.orbMax);
  let v: number;
  if (g.kind === 'buff') {
    const stat = c.casterStats.int;
    const range = { min: g.min, max: g.max };
    v = skillEffectValue({ kind: 'buff', range, sp: 0, threshold: g.threshold, stat, skillLevel: level });
    v += orbBonus({ kind: 'buff', range, sp: 0, threshold: g.threshold, stat, enhance: orb, critBuff: g.critBuff });
  } else {
    const stat = debuffStat(c.casterStats, g.icon);
    const range = { min: g.min, max: g.max };
    v = skillEffectValue({ kind: 'debuff', range, sp: 0, threshold: g.threshold, stat, enemyStat: c.enemyStat, skillLevel: level });
    v += orbBonus({ kind: 'debuff', range, sp: 0, threshold: g.threshold, stat, enemyStat: c.enemyStat, enhance: orb });
  }
  const enhanceable = g.kind === 'debuff' ? DEBUFF_ICONS.has(g.icon) : ENHANCE_BUFF_ICONS.has(g.icon);
  return enhanceable ? enhanceEffect(v, c.enhance) : v;
}

// ───────────────────────── 行動 ─────────────────────────

export interface SkillAction {
  casterId: string;
  skill: string;
  skillLevel?: number; // 既定 1
  orbEnhance?: number; // 宝珠強化回数 既定 0
  /** バフを付与する対象(既定: 使用者のみ) */
  buffTargets?: string[];
  /** デバフを攻撃より先に処理する(「敵の防御力を下げ攻撃」型)。既定 true */
  debuffFirst?: boolean;
  /** 付与効果の持続ターン(既定 config.defaultTurns) */
  turns?: number;
  crit?: boolean;
}

export interface SkillResult {
  damage: number;
  dpDamage: number;
  hpDamage: number;
  odGain: number;
  broke: boolean;
  grants: { icon: string; value: number; side: 'self' | 'enemy' }[];
  affinity: number;
  /** ダメージの内訳(画面表示・シートとの照合用)。攻撃スキルのときのみ */
  breakdown?: {
    skillPower: number; // スキル効果値(宝珠を除く)
    orb: number; // 宝珠分
    baseDamage: number; // (効果値+宝珠)×耐性弱点×トークン×OD倍率
    odMult: number;
    atkFrame: number; // 攻撃バフ枠の倍率
    critMult: number;
    defDebuff: number; // 防御デバフ+脆弱(加算値)
    dpDefDebuff: number;
    combo: number;
    skillDestruction: number;
    hpSpecial: number;
    perHit: { damage: number; broken: boolean; destruction: number }[];
  };
}

const DESTRUCTION_KIND = (note: string | null, target: string | null): keyof typeof DESTRUCTION_FACTOR => {
  const n = note ?? '';
  const all = target === '範囲';
  if (n.includes('破壊率絶大')) return 'ultimateSingle';
  if (n.includes('破壊率超特大')) return all ? 'xxlAll' : 'xxlSingle';
  if (n.includes('破壊率特大')) return all ? 'xlAll' : 'xlSingle';
  if (n.includes('破壊率大')) return all ? 'largeAll' : 'largeSingle';
  return all ? 'all' : 'single';
};

function find<T extends { id?: string }>(xs: T[], id: string, what: string): T {
  const x = xs.find((m) => m.id === id);
  if (!x) throw new Error(`${what} not found: ${id}`);
  return x;
}

export function useSkill(prev: BattleState, a: SkillAction, cat: Catalog): { state: BattleState; result: SkillResult } {
  const s = cloneState(prev);
  const m = find(s.members, a.casterId, 'member');
  const rec = cat.skills.get(a.skill);
  if (!rec) throw new Error(`skill not found: ${a.skill}`);
  if (s.sp < rec.sp) throw new Error(`SP不足: ${s.sp} < ${rec.sp}`);

  s.sp -= rec.sp;
  const level = a.skillLevel ?? 1;
  const orb = a.orbEnhance ?? 0;
  const turns = a.turns ?? s.config.defaultTurns;
  const grants = cat.grants.get(a.skill) ?? [];
  const applied: SkillResult['grants'] = [];

  const enhanceBuff = m.pool.values('buffEnhance').reduce((x, y) => Math.max(x, y), 0);
  const enhanceDebuff = m.pool.values('debuffEnhance').reduce((x, y) => Math.max(x, y), 0);
  const enemyStatNow = () => effectiveEnemyStat(s.enemy.stat, {
    jinx: s.enemy.pool.total('jinx') > 0, hacking: s.enemy.pool.total('hacking') > 0,
  });

  const applyGrant = (g: Grant) => {
    const value = grantValue(g, {
      casterStats: m.stats, enemyStat: enemyStatNow(), skillLevel: level, orbEnhance: orb,
      enhance: g.kind === 'debuff' ? enhanceDebuff : enhanceBuff,
    });
    const e = { id: `${a.skill}:${g.icon}:${s.turn}`, icon: g.icon, value, turns, source: a.skill };
    if (g.side === 'enemy') s.enemy.pool.add(e);
    else for (const id of a.buffTargets ?? [m.id]) find(s.members, id, 'member').pool.add({ ...e });
    applied.push({ icon: g.icon, value, side: g.side });
  };

  const debuffFirst = a.debuffFirst ?? true;
  const pre = grants.filter((g) => (g.kind === 'debuff' ? debuffFirst : g.preAttack));
  const post = grants.filter((g) => !pre.includes(g));
  pre.forEach(applyGrant);

  // ── 攻撃部分 ──
  let damage = 0, dpDamage = 0, hpDamage = 0, odGain = 0, broke = false, affinity = 1;
  let breakdown: SkillResult['breakdown'];
  const isAttack = rec.hitWeights.length > 0 && rec.weapon !== null && rec.element !== null && rec.target !== null;
  if (isAttack) {
    const crit = !!a.crit;
    const enemyStat = effectiveEnemyStat(s.enemy.stat, {
      crit,
      jinx: s.enemy.pool.total('jinx') > 0,
      hacking: s.enemy.pool.total('hacking') > 0,
    });
    const stat = attackStat(m.stats, rec.note);
    const range = attackRangeFromSp(rec.spEquiv, rec.target === '単体' ? 'single' : 'all');
    const W = skillEffectValue({ kind: 'damage', range, sp: rec.spEquiv, stat, enemyStat, skillLevel: level });
    const orbPart = orbBonus({ kind: 'damage', range, sp: rec.spEquiv, stat, enemyStat, enhance: orb });

    affinity = affinityMultiplier({
      weapon: s.enemy.affinity[rec.weapon!] ?? 1,
      element: s.enemy.affinity[rec.element!] ?? 1,
      resistDown: s.enemy.pool.values('resistDown'),
      shortResistDown: s.enemy.pool.values('resistDownShort'),
    });
    const odMult = s.od.active ? OD_DAMAGE_MULT[s.config.battleType === 'scoreAttackEx' ? 'scoreAttackEx' : 'other'][s.od.level - 1] ?? 1 : 1;
    const base = skillBaseDamage({ skillPower: W + orbPart, affinity, token: m.pool.total('token'), odMult });

    // 攻撃バフ枠: スキル攻撃/属性スキル攻撃/チャージはバフ強化の対象。フィールド・心眼・パッシブは直接加算
    const critBonus = crit ? m.pool.total('critPower') + m.pool.total('elemCritPower') : 0;
    const atkFrame = 1
      + m.pool.total('skillAtk') + m.pool.total('elemAtk') + m.pool.total('charge')
      + m.pool.total('elemField') + m.pool.total('shingan') + m.passiveAtk;
    const critMult = crit ? 1.5 + critBonus : 1;
    const dpBase = base * atkFrame * critMult;

    const ep = s.enemy.pool;
    const def = defenseDebuffFrame({
      defDown: ep.values('defDown'), defDownPerm: ep.values('defDownPerm'),
      elemDefDown: ep.values('elemDefDown'), elemDefDownPerm: ep.values('elemDefDownPerm'),
      dpDefDown: [...ep.values('dpDefDown')], weak: ep.values('weak'), weakPerm: ep.values('weakPerm'),
    }, affinity > 1);

    const hpSpecial = Number(/対HPダメージ\+(\d+)%/.exec(rec.note ?? '')?.[1] ?? 0) / 100;
    const dpSpecial = Number(/対DPダメージ\+(\d+)%/.exec(rec.note ?? '')?.[1] ?? 0) / 100;
    const comboTotal = m.pool.total('combo');
    const chunks: number[] = [];
    for (let left = comboTotal; left > 1e-9; left -= s.config.comboChunk) chunks.push(Math.min(s.config.comboChunk, left));
    const skillDestruction =
      skillDestructionRate(rec.spEquiv, s.enemy.dr / 100, DESTRUCTION_KIND(rec.note, rec.target)) * (1 + m.destructionBonus);
    const hits = buildHits(rec.hitWeights, chunks, skillDestruction);

    const sim = simulateHits({
      hits, dpBase, hpBase: dpBase, defDebuff: def.hp, dpDefDebuff: def.dp, hpSpecial, dpSpecial,
      remainingDp: s.enemy.dp, destruction0: s.enemy.destruction, destructionCap: s.enemy.destructionCap,
    });
    breakdown = {
      skillPower: W, orb: orbPart, baseDamage: base, odMult, atkFrame, critMult, defDebuff: def.hp, dpDefDebuff: def.dp,
      combo: comboTotal, skillDestruction, hpSpecial, perHit: sim.perHit,
    };
    damage = sim.capped; // 平均値(ブレ幅1.0)
    dpDamage = Math.min(s.enemy.dp, damage);
    hpDamage = Math.max(0, damage - s.enemy.dp);
    broke = s.enemy.dp > 0 && damage >= s.enemy.dp;
    s.enemy.dp = Math.round(s.enemy.dp - dpDamage);
    s.enemy.hp = Math.max(0, Math.round(s.enemy.hp - hpDamage));
    s.enemy.destruction = sim.finalDestruction;

    // OD増加(相性等倍以上のみ)。OD中もゲージは溜まる
    const before = s.od.gauge;
    const next = addOdForAttack({ gauge: before }, { type: 'skill', hits: rec.hitWeights.length, affinityOk: affinity >= 1 });
    s.od.gauge = next.gauge;
    odGain = next.gauge - before;
  }

  post.forEach(applyGrant);
  s.log.push(`T${s.turn} ${m.name}: ${a.skill} SP-${rec.sp}` + (isAttack ? ` ダメージ${Math.round(damage).toLocaleString('ja-JP')}` : ''));
  return { state: s, result: { damage, dpDamage, hpDamage, odGain, broke, grants: applied, affinity, breakdown } };
}

/** 通常攻撃。ダメージ計算は未実装(威力データ未取り込み)で、OD増加のみ反映する */
export function normalAttack(prev: BattleState, affinityOk = true): BattleState {
  const s = cloneState(prev);
  s.od.gauge = addOdForAttack({ gauge: s.od.gauge }, { type: 'normal', hits: 3, affinityOk }).gauge;
  return s;
}

// ───────────────────────── ターン進行・OD ─────────────────────────

/** ターン開始。SP回復(OD中は回復しない) */
export function startTurn(prev: BattleState): BattleState {
  const s = cloneState(prev);
  if (!s.od.active) {
    const bonus = s.members.reduce((a, m) => a + m.spRegenBonus, 0);
    s.sp = Math.min(s.config.spCap, s.sp + s.config.spPerTurn + bonus);
  }
  return s;
}

/** 現在のゲージで使えるOD最大レベル(0〜3) */
export function maxOdLevel(gauge: number): 0 | 1 | 2 | 3 {
  return Math.min(3, Math.floor(gauge / 100)) as 0 | 1 | 2 | 3;
}

/**
 * OD発動。level を省略すると使える最大レベル。レベルLを使うとゲージは L×100% 減り、余剰は残る
 * (240%でレベル2 → 40%残る。300%からレベル1・2も選べる)。SPと追加行動を得る。
 * interrupt=true: 味方の行動中に割り込み発動(OD後は敵ターン)。false: 行動開始前(OD後に再度味方ターン)。
 * OD発動前に付与したバフ・デバフはOD中も継続する(ターンが進まない)。
 */
export function activateOd(prev: BattleState, interrupt: boolean, level?: 1 | 2 | 3): BattleState {
  const s = cloneState(prev);
  if (s.od.active) throw new Error('OD中は発動できない');
  const max = maxOdLevel(s.od.gauge);
  if (max === 0) throw new Error('ODゲージ不足');
  const lv = level ?? max;
  if (lv > max) throw new Error(`ODゲージ不足: レベル${lv}には${lv * 100}%必要`);
  const { extraTurns, sp } = OD_LEVELS[lv];
  s.od = { gauge: s.od.gauge - lv * 100, active: true, level: lv, actionsLeft: extraTurns, afterOd: interrupt ? 'enemyTurn' : 'playerTurn' };
  s.sp = Math.min(s.config.spCap, s.sp + sp);
  s.log.push(`T${s.turn} OD${lv}発動 SP+${sp} 追加行動${extraTurns}`);
  return s;
}

/** OD中の1行動ターンが終わった。ターンカウント(バフ持続)は進まない。残り0でOD終了 */
export function endOdAction(prev: BattleState): BattleState {
  const s = cloneState(prev);
  if (!s.od.active) return s;
  s.od.actionsLeft -= 1;
  if (s.od.actionsLeft <= 0) {
    s.od.active = false;
    s.od.level = 0;
    s.log.push(`T${s.turn} OD終了 → ${s.od.afterOd === 'enemyTurn' ? '敵ターン' : '味方ターン'}`);
  }
  return s;
}

/** ターン終了。バフ/デバフの残りターンを1減らす(OD中は何もしない) */
export function endTurn(prev: BattleState): BattleState {
  const s = cloneState(prev);
  if (s.od.active) return s;
  s.members.forEach((m) => m.pool.tick());
  s.enemy.pool.tick();
  s.turn += 1;
  return s;
}

export type { OdState, EffectKind };
