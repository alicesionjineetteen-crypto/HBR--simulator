/**
 * HBR シミュレータ バトル状態層 v0
 * engine.ts(純粋関数)の上に、SP・OD・ターン進行・バフ/デバフの持続を載せる。
 * 状態は useSkill 等が複製して返す(元の状態は変更しない)。
 *
 * [要確認] が付いた箇所は、データ・ドキュメントに裏付けがない仮定。設定(BattleConfig)で変更できる。
 */
import { TRANSCEND_BONUS, destructionCap, syncDamaged, syncGain, syncInit, syncStatAll, teamStatBonus, transcendGain, transcendInit } from './states.ts';
import type { Tactics } from './states.ts';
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
  COMBO_HIT_WEIGHT,
  comboHitWeights,
  critChance,
  odPerHit,
  piercingAttackBonus,
  piercingBlastBonus,
  NO_EQUIPMENT,
  skillBaseDamage,
  skillDestructionRate,
  skillEffectValue,
  takenDamage,
  simulateHits,
  OD_DAMAGE_MULT,
  OD_LEVELS,
} from './engine.ts';
import type { DESTRUCTION_FACTOR, EffectKind, Equipment, OdState } from './engine.ts';
import { baseSkillName } from './abilities.ts';
import { sealOf } from './stateRules.ts';
import { moodLevel, scale } from './scaling.ts';
import { scopeOf } from './targets.ts';
import type { Scope } from './targets.ts';
import { durationOf, isSolo } from './solo.ts';
import { record } from './record.ts';
import type { ActionRecord } from './record.ts';
import { MOTIVATION, SHIMOBE_WEAK_BONUS } from './states.ts';
import { attackUsesBonus, resonanceEffects, spToOd } from './resonance.ts';
import type { Resonance } from './resonance.ts';
import type { OrbEffect } from './orbs.ts';
import type { AbilityEffect, Cond, SpTarget } from './abilities.ts';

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
  orb?: OrbEffect; // オーブスキル
  scaling?: 'marine' | 'mega'; // 状況で性能が変わる
  stages?: { from: number; key: string; rec: SkillRec; sp?: number; od?: number; comboL?: number; stun?: number }[]; // 使用回数ごとの効果
  allyPick?: boolean; // 味方単体を選ぶ
  epCost?: number;
  epGain?: number;
  extraTurn?: 'self' | 'front' | 'ally';
  tokenCost?: number;
  extraFreeUse?: boolean; // 追加ターン中は使用回数を消費しない
  extraHpSpecial?: number; // 追加ターン中の対HP特効
  extraNoChain?: boolean; // 追加ターン中を除く
  extraHalfSp?: boolean;
  shadow?: number; // 使うと自身に影分身(回数)
  utahimeTurns?: number; // 使うと味方全体に歌姫の加護
  shadowHalfSp?: boolean; // 影分身中は消費SP半減
  usesLimited?: boolean; // 「N回限定」: 歌姫の加護でも超えられない
  textTurns?: number; // 効果文に書かれた持続ターン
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
  /** スキル表の種別。2 は総攻撃・猛毒など特殊で、破壊率バフ・ブラスト/ドライブピアスが効かない */
  kind?: number | null;
  /** スキル本文の効果(SP上昇・ODゲージ上昇など)。資料の効果文から構造化したもの */
  effects?: AbilityEffect[];
  /** 使うのに必要なSP(「SP0以上で使用可能」なら0)。省略時は消費SP */
  minSp?: number;
  /** 出撃中に使える回数の上限(マスターのアクティブなど) */
  usesMax?: number;
  /** EXスキルか(「EXスキル使用後」のアビリティの判定に使う) */
  isEx?: boolean;
  /** 後衛でも行動できる(「追撃でのみ発動可能」なスキル。追撃は実装しないので、使うかどうかは利用者が決める) */
  allowBack?: boolean;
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
  element?: string; // 属性限定のバフ(その属性のスキルにだけ効く)
  fixed?: boolean; // 能力値に依存しない固定値(クリティカル威力・属性フィールドなど)
  onUse?: boolean; // 攻撃で消費する1回バフ
  solo?: boolean; // 単独発動
  permanent?: boolean; // ターン永続
  keep?: boolean; // 攻撃しても消費せずターンで切れる
  turns?: number; // 持続ターン固定
  critBuff?: boolean; // クリティカル確率バフ(宝珠 4% → 2%)
}

export interface Catalog {
  skills: Map<string, SkillRec>;
  grants: Map<string, Grant[]>;
}

/** 効果文の対象を編成に当てはめる。単体で味方の指定が無ければ本人 */
function targetsOf(s: BattleState, m: Member, scope: Scope | undefined, allyId?: string): string[] {
  const i = (x: Member) => s.members.indexOf(x);
  const pick: Record<Scope, (x: Member) => boolean> = {
    self: (x) => x === m, all: () => true, others: (x) => x !== m, front: (x) => i(x) < FRONT_SIZE, back: (x) => i(x) >= FRONT_SIZE,
    selfFront: (x) => x === m || i(x) < FRONT_SIZE, selfSingle: (x) => x === m || x.id === allyId, single: (x) => x.id === (allyId ?? m.id),
  };
  return s.members.filter(pick[scope ?? 'self']).map((x) => x.id);
}

/** 本体のアビリティ+サポート枠の共鳴アビリティ */
const abilitiesOf = (m: Member): AbilityEffect[] => (m.resonance ? [...m.abilities, ...resonanceEffects(m.resonance)] : m.abilities);

export const isShimobe = (m: Member) => !!m.shimobe || m.resonance?.name === '忠義';

/** 前衛の人数。members の先頭からこの人数が前衛(1ターンに各1行動し、被弾する)、残りが後衛 */
export const FRONT_SIZE = 3;

export interface Member {
  id: string;
  name: string;
  character: string | null; // キャラ名(スタイル設定との対応用)
  styleId: string | null; // スタイル名(styles.json の name)
  stats: Stats;
  hp: number;
  maxHp: number;
  dp: number;
  maxDp: number;
  /** このターン(またはOD中の行動ターン)に行動済みか */
  acted: boolean;
  /** アビリティ・アクセサリ等、バフ枠に直接加算する攻撃力(小数) */
  passiveAtk: number;
  /** 破壊率バフ(ピアス等)。skillDestruction に (1+値) で掛かる */
  destructionBonus: number;
  /** アビリティによるターン開始時のSP回復量の上乗せ(基本回復は config.spPerTurn) */
  spRegenBonus: number;
  /** 装備(属性リング・ピアス・その他アクセサリ)。能力値・HP/DPの装備補正は stats/maxHp/maxDp に反映済み */
  equipment: Equipment;
  /** OD増加パッシブ(%): 自己=自分のスキルのみ / 全体=前衛全員のスキル。同じキャラの全体は1回だけ数える */
  odSelfPct: number;
  odAllPct: number;
  /** キャラごとのSP(パーティ共通ではない)。スキルの消費SPはこの値から引かれる */
  sp: number;
  spCap: number;
  /** スタイルの属性(火/氷/雷/光/闇/無)。「氷属性スタイルのSP+1」などの対象判定に使う */
  element: string | null;
  /** 有効なアビリティ効果(スタイル・開放した凸数・マスタースキルから party.ts が設定する) */
  abilities: AbilityEffect[];
  /** 士気レベル(0〜10)。1レベルごとにスキル攻撃力+5%(最大+50%) */
  morale: number;
  mode?: { t: 'kishin' | 'botsunyu' | 'kamui'; turns?: number; element?: string };
  kishinUses?: number;
  stun?: number; // 行動不能の残りターン
  ep?: number;
  extraQ?: number; // まだ行動していない間に付与された追加ターン(行動後に発生)
  extra?: boolean; // 追加ターン中
  extraUses?: number; // 神獣の鼓動の発動回数
  tokens?: number; // トークンは手入力
  resonance?: Resonance; // サポート枠の共鳴アビリティ
  ogya?: number; // オギャり状態の残りターン
  ouka?: boolean; // 桜花の矢(1回): 攻撃力+50%、デバフ効果+20%。重複しない
  shimobe?: boolean;
  motivation?: keyof typeof MOTIVATION;
  turnMotivation?: keyof typeof MOTIVATION; // ターン開始時のやる気
  omen?: 'normal' | 'strong';
  orb?: { defBoost?: boolean; limiter?: boolean }; // パッシブのオーブスキル
  shadow?: number; // 影分身の残り回数(重複しない)
  utahime?: number; // 歌姫の加護の残りターン
  /** 部隊(31E など)。「○部隊の全能力+N」などの対象判定に使う */
  unit: string | null;
  /** 「出撃ごとにN回」の発動済み回数 / スキルの使用済み回数 */
  used: Record<string, number>;
  uses: Record<string, number>;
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
  strongBreak?: boolean;
  superDown?: boolean;
  affinity: Record<string, number>; // 斬/突/打/火/氷/雷/光/闇/無 → 倍率
  /** 敵の攻撃(被ダメージ)用: 閾値、最大/最低の倍率、最低ダメージ(1倍)の基準値 */
  threshold: number;
  ratio: number;
  baseDamage: number;
  pool: EffectPool;
}

export interface BattleConfig {
  spPerTurn: number; // ターン開始時のSP回復(前衛)
  spPerTurnBack: number; // ターン開始時の後衛のSP回復(前衛と同じく2)
  /** 確率で発動する効果の扱い。never=発動しない / always=必ず発動する */
  chanceMode: 'never' | 'always';
  battleType: 'scoreAttackEx' | 'other';
  comboChunk: number; // 連撃を何%ずつのヒットに分けるか(DPブレイクのタイミングにだけ影響)
  defaultTurns: number; // [要確認] バフ/デバフの持続ターン(データ表に持続ターンがない)
}

export const DEFAULT_CONFIG: BattleConfig = {
  spPerTurn: 2,
  spPerTurnBack: 2,
  chanceMode: 'never',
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
  /** OD発動前の行動済み状況(OD後に味方ターンへ戻るときに復元する) */
  actedBefore?: Record<string, boolean>;
}

/** SP上限の基本値。アビリティで30などに上がる */
export const BASE_SP_CAP = 20;

export interface BattleState {
  tactics?: Tactics;
  gauge?: number; // 超越ゲージ or シンクロ率(%)
  tacticsOdDone?: boolean;
  syncBackOk?: boolean; // シンクロ1000%による後衛行動
  turn: number;
  /** 「バトル開始時」の効果を適用済みか */
  started: boolean;
  /** 今のターンを開始済みか(SP回復・ターン開始時のアビリティを適用したか)。ターンの行動は開始済みでないと行えない */
  turnStarted: boolean;
  od: OdPhase;
  members: Member[];
  enemy: Enemy;
  config: BattleConfig;
  log: string[];
  records?: ActionRecord[];
  seals?: string[]; // 付与されている属性の印
}

// ───────────────────────── 生成・複製 ─────────────────────────

export function createMember(m: Partial<Member> & { id: string; name: string; stats: Stats }): Member {
  return {
    character: null, styleId: null,
    hp: 10000, maxHp: 10000, dp: 10000, maxDp: 10000, acted: false,
    passiveAtk: 0, destructionBonus: 0, spRegenBonus: 0, equipment: NO_EQUIPMENT, odSelfPct: 0, odAllPct: 0,
    sp: 1, spCap: BASE_SP_CAP, element: null, morale: 0, unit: null, abilities: [], used: {}, uses: {}, pool: new EffectPool(), ...m,
  };
}

export function createEnemy(e: Partial<Enemy> & { name: string; stat: number; dp: number; hp: number }): Enemy {
  return {
    dr: 6,
    destruction: 1,
    destructionCap: 9.99,
    affinity: {},
    threshold: 1000,
    ratio: 10,
    baseDamage: 1000,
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
  if (p.sp !== undefined) for (const m of p.members) m.sp = p.sp;
  return {
    turn: 1,
    started: false,
    turnStarted: false,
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
    members: s.members.map((m) => ({ ...m, stats: { ...m.stats }, used: { ...m.used }, uses: { ...m.uses }, pool: m.pool.clone() })),
    enemy: { ...s.enemy, affinity: { ...s.enemy.affinity }, pool: s.enemy.pool.clone() },
    config: { ...s.config },
    log: [...s.log],
    records: [...(s.records ?? [])],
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
  'defDown', 'defDownPerm', 'elemDefDown', 'elemDefDownPerm', 'dpDefDown', 'weak', 'weakPerm', 'resistDown', 'resistDownShort', 'atkDown',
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
  /** スキル本文に「味方単体のSPを上昇」などがあるときの対象 */
  allyTargetId?: string;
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
  /** アビリティ・スキル本文の効果で起きたこと(SP上昇、ODゲージ上昇など) */
  notes: string[];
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
    abilityAtk: number; // アビリティによるスキル攻撃力の上乗せ(攻撃バフ枠に含まれる)
    abilityDestruction: number;
    critRate: number; // クリティカル率(%)。表示用で、クリティカルになるかは「クリティカル」の指定で決める
    spCost: number; // 実際に引いた消費SP(消費SP軽減のアビリティ後)
    equipAtk: number; // リング+その他アクセサリ(攻撃バフ枠に含まれる)
    pierceDp: number; // ブレイクピアス(DPブレイク前のヒットに効く)
    pierceHp: number; // アタックピアス(DPブレイク後のヒットに効く)
    blast: number; // ブラストピアス(破壊率バフ)
    chain: number; // チェーン等の破壊率バフ
    drive: number; // ドライブピアス(OD増加)
    totalHits: number; // スキルのヒット数 + 連撃の追加ヒット(下限ダメージ・OD増加の数え方)
    odPerHit: number; // 1hitあたりのOD増加(%)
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

// ───────────────────────── アビリティの実行 ─────────────────────────

function condOk(s: BattleState, m: Member, c: Cond, spNow: number = m.sp): boolean {
  const idx = s.members.indexOf(m);
  if (c.front && idx >= FRONT_SIZE) return false;
  if (c.back && idx < FRONT_SIZE) return false;
  if (c.od && !s.od.active) return false;
  if (c.goodMood && moodLevel(m.motivation) < 3) return false;
  if (c.allShimobe && s.members.filter(isShimobe).length < 6) return false; // しもべ6人
  if (c.dpHalf && m.dp < m.maxDp * 0.5) return false;
  if (c.chance && s.config.chanceMode === 'never') return false;
  if (c.spAtLeast !== undefined && spNow < c.spAtLeast) return false;
  if (c.utahime && !m.utahime) return false;
  if (c.epAtLeast !== undefined && (m.ep ?? 0) < c.epAtLeast) return false;
  if (c.moraleAtLeast !== undefined && m.morale < c.moraleAtLeast) return false;
  if (c.odBelow !== undefined && s.od.gauge >= c.odBelow) return false;
  if (c.elementAtLeast && s.members.filter((x) => x.element === c.elementAtLeast!.element).length < c.elementAtLeast.n) return false;
  return true;
}

/** SPを増やす。上限(spCap)までで、すでに上限を超えているぶんは減らさない。減らす場合は下限なし(EXスキルでマイナスになる) */
export function giveSp(m: Member, amount: number, cap: number = m.spCap): void {
  m.sp = amount > 0 ? Math.max(m.sp, Math.min(Math.max(cap, m.spCap), m.sp + amount)) : m.sp + amount;
}

function spTargets(s: BattleState, owner: Member, t: SpTarget, allyId?: string): Member[] {
  const front = s.members.slice(0, FRONT_SIZE);
  const others = s.members.filter((x) => x !== owner);
  switch (t.t) {
    case 'self': return [owner];
    case 'all': return s.members;
    case 'others': return others;
    case 'front': return front;
    case 'back': return s.members.slice(FRONT_SIZE);
    case 'single': return s.members.filter((x) => x.id === allyId);
    case 'singleOther': return others.filter((x) => x.id === allyId);
    case 'element': return (t.scope === 'front' ? front : t.scope === 'others' ? others : s.members).filter((x) => x.element === t.element);
    case 'unit': return s.members.filter((x) => x.unit !== null && x.unit === t.unit);
    case 'characters': return s.members.filter((x) => x.character && t.names.some((n) => x.character!.includes(n) || n.includes(x.character!)));
  }
}

/** 効果の対象になる味方を求める(バフ付与用) */
function buffTargets(s: BattleState, owner: Member, t: 'self' | 'all' | 'front'): Member[] {
  return t === 'self' ? [owner] : t === 'front' ? s.members.slice(0, FRONT_SIZE) : s.members;
}

/** owner の効果のうち、指定のきっかけ(trigger)で発動するものを実行する。実行した内容を文で返す */
function fire(
  s: BattleState, owner: Member, effects: AbilityEffect[], trigger: AbilityEffect['trigger'],
  ctx: { allyId?: string; spNow?: number; skill?: string } = {},
): string[] {
  const notes: string[] = [];
  for (const fx of effects) {
    if (fx.trigger !== trigger) continue;
    if (fx.skillName && baseSkillName(fx.skillName) !== ctx.skill) continue;
    if (!condOk(s, owner, fx.cond, ctx.spNow)) continue;
    if (fx.limit !== undefined && fx.id) {
      if ((owner.used[fx.id] ?? 0) >= fx.limit) continue;
      owner.used[fx.id] = (owner.used[fx.id] ?? 0) + 1;
    }
    const who = fx.source ?? owner.name;
    if (fx.kind === 'giveState') {
      if (fx.state === 'ouka') owner.ouka = true;
      else if (fx.state === 'shimobe') owner.shimobe = true;
      else if (fx.state === 'seal') s.seals = [...new Set([...(s.seals ?? []), fx.element!])];
      // やる気の初期値は抽選。普通にしておき、画面で変更する
      else s.members.forEach((x) => { if (fx.state === 'motivation') x.motivation ??= '普通'; else x.omen ??= 'normal'; });
      notes.push(`${who}: ${fx.state === 'seal' ? `${fx.element}の印` : { shimobe: 'しもべ状態', motivation: 'やる気', omen: '吉兆', ouka: '桜花の矢' }[fx.state]}を付与`);
      continue;
    }
    if (fx.kind === 'stateSp') {
      const ts = s.members.filter((x) => (fx.state === 'shimobe' ? isShimobe(x) : x.motivation === '絶好調'));
      ts.forEach((t) => giveSp(t, 1));
      if (ts.length) notes.push(`${who}: SP+1 → ${ts.map((t) => t.name).join('・')}`);
      continue;
    }
    if (fx.kind === 'sp' || fx.kind === 'spRegen') {
      const ts = spTargets(s, owner, fx.target, ctx.allyId);
      const cap = fx.kind === 'sp' ? fx.cap : undefined;
      ts.forEach((t) => giveSp(t, fx.amount, cap));
      if (ts.length) notes.push(`${who}: SP+${fx.amount} → ${ts.map((t) => t.name).join('・')}`);
    } else if (fx.kind === 'od') {
      s.od.gauge = Math.min(300, s.od.gauge + fx.amount);
      notes.push(`${who}: ODゲージ+${fx.amount}%`);
    } else if (fx.kind === 'skillAtk' && fx.turns) {
      owner.pool.add({ id: `${fx.id ?? fx.source}:${s.turn}`, icon: 'skillAtk', value: fx.amount, turns: fx.turns, source: fx.source, solo: isSolo(fx.source, 'skillAtk') });
      notes.push(`${who}: スキル攻撃力+${Math.round(fx.amount * 100)}%(${fx.turns}ターン)`);
    } else if (fx.kind === 'grantBuff') {
      const ts = buffTargets(s, owner, fx.target);
      ts.forEach((t) => t.pool.add({ id: `${fx.id ?? fx.source}:${s.turn}`, icon: fx.icon, value: fx.amount, turns: fx.turns, source: fx.source, element: fx.element, solo: isSolo(fx.source, fx.icon) }));
      notes.push(`${who}: ${fx.element ?? ''}${fx.icon}+${+(fx.amount * 100).toFixed(1)}%${fx.turns ? `(${fx.turns}ターン)` : '(永続)'}`);
    } else if (fx.kind === 'ep') {
      addEp(s, owner, fx.amount);
      notes.push(`${who}: EP+${fx.amount}(${owner.ep})`);
    } else if (fx.kind === 'extraSpOthers') {
      s.members.forEach((x) => { if (x !== owner) x.sp = Math.min(99, x.sp + fx.amount); });
      notes.push(`${who}: 追加ターン開始 味方のSP+${fx.amount}`);
    } else if (fx.kind === 'extraStart') {
      if ((owner.extraUses ?? 0) < fx.limit) {
        owner.extraUses = (owner.extraUses ?? 0) + 1;
        owner.sp = Math.min(99, owner.sp + fx.sp);
        owner.morale = Math.min(10, owner.morale + fx.morale);
        owner.tokens = Math.min(10, (owner.tokens ?? 0) + fx.tokens);
        notes.push(`${who}: 追加ターン開始 SP+${fx.sp} 士気+${fx.morale} トークン+${fx.tokens}`);
      }
    } else if (fx.kind === 'survive') {
      if (owner.sp >= 20) {
        owner.sp -= 3;
        s.members.forEach((x) => { if (x !== owner) x.sp = Math.min(99, x.sp + 1); }); // 上限突破: SP99まで
        notes.push(`${who}: サバイブストラテジー SP-3 / 味方SP+1`);
      }
    } else if (fx.kind === 'gear') {
      s.members.forEach((x) => { if (x !== owner) x.dp = Math.max(0, x.dp - Math.round(x.maxDp * 0.03)); });
      addEp(s, owner, 2);
      notes.push(`${who}: ギアスロット EP+2(${owner.ep})`);
    } else if (fx.kind === 'shadow') {
      owner.shadow = fx.count;
      notes.push(`${who}: 影分身(${fx.count}回)`);
    } else if (fx.kind === 'morale') {
      const ts = spTargets(s, owner, fx.target, ctx.allyId);
      ts.forEach((t) => { t.morale = Math.min(fx.max ?? 10, t.morale + fx.levels); });
      if (ts.length) notes.push(`${who}: 士気レベル+${fx.levels} → ${ts.map((t) => `${t.name}(Lv${t.morale})`).join('・')}`);
    } else if (fx.kind === 'usesRecover') {
      for (const k of Object.keys(owner.uses)) owner.uses[k] = Math.max(0, owner.uses[k] - fx.amount);
      notes.push(`${who}: スキル使用回数+${fx.amount}回復`);
    }
  }
  return notes;
}

/** ownerのスキル・武器種が、効果の限定(属性・武器種)に合うか */
const matchesKind = (rec: SkillRec, key?: string) => !key || rec.element === key || rec.weapon === key;

/** 常時・行動開始時などにかかる上乗せ(攻撃バフ・クリティカル・破壊率・効果量・連撃・OD増加)を集計する */
function abilityBonuses(s: BattleState, caster: Member, rec: SkillRec, spNow: number) {
  let skillAtk = 0;
  let destruction = 0;
  let critDamage = 0;
  let critRate = 0;
  let odGainBonus = 0;
  let debuffTurns = 0;
  const combo: Record<string, number> = {};
  const effectBonus: Record<string, number> = {};
  const casterIdx = s.members.indexOf(caster);
  for (const owner of s.members) {
    for (const fx of abilitiesOf(owner)) {
      if (fx.trigger !== 'passive' && fx.trigger !== 'actionStart' && fx.trigger !== 'odStart') continue;
      if (!condOk(s, owner, fx.cond, owner === caster ? spNow : owner.sp)) continue;
      const mine = owner === caster;
      // 効果を受けられるか: 自分 / 味方全体 / 前衛(使用者が前衛にいるとき)
      const reach = (who: 'self' | 'all' | 'front') => (who === 'self' ? mine : who === 'front' ? casterIdx < FRONT_SIZE : true);
      if (fx.kind === 'skillAtk' && !fx.turns) {
        if (reach(fx.who) && matchesKind(rec, fx.element)) skillAtk += fx.amount;
      } else if (fx.kind === 'critDamage') {
        if (reach(fx.who) && matchesKind(rec, fx.element)) critDamage += fx.amount;
      } else if (fx.kind === 'critRate') {
        if (reach(fx.who) && matchesKind(rec, fx.element)) critRate += fx.amount;
      } else if (fx.kind === 'destruction') {
        if (fx.who === 'all' || mine) destruction += fx.amount;
      } else if (mine && fx.kind === 'effectBonus') effectBonus[fx.icon] = (effectBonus[fx.icon] ?? 0) + fx.amount;
      else if (mine && fx.kind === 'combo') combo[fx.size] = (combo[fx.size] ?? 0) + fx.hits * COMBO_HIT_WEIGHT[fx.size];
      else if (mine && fx.kind === 'odGainBonus') odGainBonus += fx.amount;
      else if (mine && fx.kind === 'debuffTurns') debuffTurns += fx.amount;
    }
  }
  return { skillAtk, destruction, critDamage, critRate, odGainBonus, debuffTurns, combo, effectBonus };
}

/** 消費SPの軽減(全員ぶんの常時効果のうち、使用者が対象になるもの)。スキルの消費は0より小さくならない */
const synced = (s: BattleState, m: Member) => s.tactics?.t === 'sync' && m.unit === s.tactics.unit;
const bursting = (s: BattleState, m: Member) =>
  (s.tactics?.t === 'transcend' && m.element === s.tactics.element && s.gauge === 100) || (synced(s, m) && s.gauge === 1000);
const transcended = (s: BattleState, m: Member) => s.tactics?.t === 'transcend' && bursting(s, m);

/** タクティクス枠の設定(バトル中の切り替えはゲージが初期化される) */
export function setTactics(prev: BattleState, tactics: Tactics): BattleState {
  const s = cloneState(prev);
  s.tactics = tactics;
  s.tacticsOdDone = false;
  s.gauge = tactics.t === 'sync' ? syncInit(tactics.level)
    : tactics.t === 'transcend' ? transcendInit(s.members.filter((m) => m.element === tactics.element).length) : 0;
  s.syncBackOk = tactics.t === 'sync' && s.gauge === 1000;
  reachTactics(s);
  return s;
}

function reachTactics(s: BattleState) {
  const max = s.tactics?.t === 'sync' ? 1000 : s.tactics?.t === 'transcend' ? 100 : Infinity;
  if ((s.gauge ?? 0) < max || s.tacticsOdDone) return;
  s.tacticsOdDone = true;
  s.od.gauge = Math.min(300, s.od.gauge + 100);
}

function gainTactics(s: BattleState, m: Member, action: { normal?: boolean; hits?: number }) {
  if (s.tactics?.t === 'transcend' && m.element === s.tactics.element) s.gauge = transcendGain(s.gauge ?? 0);
  else if (synced(s, m)) s.gauge = syncGain(s.gauge ?? 0, action);
  reachTactics(s);
}

function addEp(s: BattleState, m: Member, n: number) {
  const cap = s.od.active ? Math.max(10, ...abilitiesOf(m).map((f) => (f.kind === 'epCapOd' ? f.amount : 0))) : 10;
  m.ep = Math.max(m.ep ?? 0, Math.min(cap, (m.ep ?? 0) + n));
}

export const MODE_OWNER = { kishin: '手塚咲', botsunyu: '成瀬ヒカリ', kamui: '月城最中' } as const;

export function deactivateMode(prev: BattleState, memberId: string): BattleState {
  const s = deactivateModeCore(prev, memberId);
  record(prev, s, memberId, '状態を解除');
  return s;
}

/** 鬼神化・没入・神威化(前衛のみ) */
function deactivateModeCore(prev: BattleState, memberId: string): BattleState {
  const s = cloneState(prev);
  find(s.members, memberId, 'member').mode = undefined;
  return s;
}

export function activateMode(prev: BattleState, memberId: string, t: keyof typeof MODE_OWNER, element?: string): BattleState {
  const s = activateModeCore(prev, memberId, t, element);
  record(prev, s, memberId, { kishin: '鬼神化', botsunyu: `没入(${element})`, kamui: '神威化' }[t]);
  return s;
}

function activateModeCore(prev: BattleState, memberId: string, t: keyof typeof MODE_OWNER, element?: string): BattleState {
  const s = cloneState(prev);
  const i = s.members.findIndex((x) => x.id === memberId);
  const m = s.members[i];
  if (!m || m.character !== MODE_OWNER[t]) throw new Error('このキャラは使えません');
  if (i >= FRONT_SIZE || m.acted || m.stun) throw new Error('今は行動できません');
  if (m.mode) throw new Error('すでに状態中です');
  if (t === 'kishin') {
    if ((m.kishinUses ?? 0) >= 3) throw new Error('鬼神化は3回まで');
    m.kishinUses = (m.kishinUses ?? 0) + 1;
    s.od.gauge = Math.min(300, s.od.gauge + 15);
    m.dp = m.maxDp;
    m.mode = { t, turns: 3 };
  } else if (t === 'botsunyu') {
    if (!element || !['雷', '光', '闇'].includes(element)) throw new Error('属性を選んでください');
    m.mode = { t, element };
    m.acted = true; // 発動は行動を消費し、次の行動選択から有効
  } else {
    if ((m.tokens ?? 0) < 10) throw new Error('トークンが10必要です');
    m.mode = { t };
  }
  s.log.push(`T${s.turn} ${m.name}: ${{ kishin: '鬼神化', botsunyu: '没入', kamui: '神威化' }[t]}`);
  return s;
}

export function spCostReduction(s: BattleState, caster: Member): number {
  let red = 0;
  for (const owner of s.members) {
    for (const fx of abilitiesOf(owner)) {
      if (fx.kind !== 'spCost' || fx.trigger !== 'passive' || !condOk(s, owner, fx.cond)) continue;
      if (spTargets(s, owner, fx.target).includes(caster)) red += fx.amount;
    }
  }
  return (synced(s, caster) ? 1 : 0) + red;
}

/** 「○部隊の全能力+N」など、能力値への常時の加算 */
export function statBonus(s: BattleState, m: Member): number {
  let add = 0;
  for (const owner of s.members) {
    for (const fx of abilitiesOf(owner)) {
      if (fx.kind !== 'statAll' || !condOk(s, owner, fx.cond)) continue;
      if (spTargets(s, owner, fx.target).includes(m)) add += fx.amount;
    }
  }
  const omenTokens = s.members.find((x) => x.character === '桜庭星羅')?.tokens ?? 0;
  return add + teamStatBonus({ morale: m.morale, motivation: m.motivation, omen: m.omen && { tokens: omenTokens, enhanced: m.omen === 'strong' } }) + (synced(s, m) ? syncStatAll(s.gauge ?? 0) : 0);
}

/** 味方全体のスキル使用回数上限の加算 */
function usesBonusOf(s: BattleState): number {
  let n = 0;
  for (const owner of s.members) for (const fx of abilitiesOf(owner)) if (fx.kind === 'usesBonus' && condOk(s, owner, fx.cond)) n += fx.amount;
  return n;
}

export function startBattle(prev: BattleState): BattleState {
  const s = startBattleCore(prev);
  record(prev, s, null, 'バトル開始');
  return s;
}

/** 「バトル開始時」「初戦開始時」の効果を適用する(SP・ODゲージ・期間つきバフ)。1回だけ */
function startBattleCore(prev: BattleState): BattleState {
  if (prev.started) throw new Error('バトル開始時の効果は適用済みです');
  const s = cloneState(prev);
  s.started = true;
  const notes: string[] = [];
  for (const m of s.members) {
    notes.push(...fire(s, m, abilitiesOf(m), 'battleStart'), ...fire(s, m, abilitiesOf(m), 'firstBattle'));
  }
  if (s.members.slice(0, FRONT_SIZE).some((m) => m.character === '蔵里見')) {
    for (const m of s.members) m.pool.add({ id: '稲穂フィールド', icon: 'elemField', value: 0.55, turns: null, source: '稲穂フィールド' });
    notes.push('稲穂フィールド展開');
  }
  s.log.push(`バトル開始${notes.length ? ': ' + notes.join(' / ') : '(発動するアビリティなし)'}`);
  return s;
}

export function useSkill(prev: BattleState, a: SkillAction, cat: Catalog): { state: BattleState; result: SkillResult } {
  const r = useSkillCore(prev, a, cat);
  record(prev, r.state, a.casterId, a.skill + (a.allyTargetId ? ` → ${r.state.members.find((x) => x.id === a.allyTargetId)?.name}` : ''));
  return r;
}

function useSkillCore(prev: BattleState, a: SkillAction, cat: Catalog): { state: BattleState; result: SkillResult } {
  const s = cloneState(prev);
  const m = find(s.members, a.casterId, 'member');
  const listed = cat.skills.get(a.skill);
  // 段階のあるスキルは、今回が何回目かで中身を選ぶ
  const stage = listed?.stages && [...listed.stages].reverse().find((x) => x.from <= (m.uses[listed.name] ?? 0) + 1);
  const baseRec = stage ? { ...stage.rec, name: listed!.name, sp: stage.sp ?? listed!.sp, usesMax: listed!.usesMax, stages: listed!.stages } : listed;
  const mode = s.members.find((x) => x.id === a.casterId)?.mode;
  const rec = baseRec && mode?.t === 'botsunyu' && baseRec.hitWeights.length ? { ...baseRec, element: mode.element! } : baseRec;
  if (!rec) throw new Error(`skill not found: ${a.skill}`);
  const sc = scale(rec, { mood: m.motivation, turnMood: m.turnMotivation, shimobe: s.members.filter(isShimobe).length }, cat.grants.get(stage ? stage.key : rec.name) ?? []);
  const baseSp = rec.scaling ? sc.sp : (rec.shadowHalfSp && m.shadow) || (rec.extraHalfSp && m.extra) ? Math.ceil(rec.sp / 2) : rec.sp;
  const free = !!m.mode && !rec.epCost && !rec.tokenCost && !(m.mode.t === 'kishin' && rec.name.includes('トリニティ・ブレイジング'));
  const cost = free || rec.epCost || rec.tokenCost ? 0 : Math.max(0, baseSp - spCostReduction(s, m));
  if (m.stun) throw new Error(`${m.name}は行動不能です`);
  if (m.mode?.t === 'kamui' && !rec.hitWeights.length) throw new Error('神威中は攻撃スキルのみ使えます');
  if (rec.tokenCost && (m.tokens ?? 0) < rec.tokenCost) throw new Error(`${m.name}のトークン不足: ${m.tokens ?? 0} < ${rec.tokenCost}`);
  if (rec.epCost && (m.ep ?? 0) < rec.epCost) throw new Error(`${m.name}のEP不足: ${m.ep ?? 0} < ${rec.epCost}`); // 「消費SP-N」のアビリティ
  const needSp = free || rec.epCost || rec.tokenCost ? cost : rec.minSp ?? cost;
  if (m.sp < needSp) throw new Error(`${m.name}のSP不足: ${m.sp} < ${needSp}`);
  const usesMax = rec.usesMax === undefined ? undefined : rec.usesMax + usesBonusOf(s) + (rec.hitWeights.length && !rec.usesLimited ? attackUsesBonus(m.resonance) : 0);
  if (usesMax !== undefined && !(m.utahime && rec.isEx && !rec.usesLimited) && (m.uses[rec.name] ?? 0) >= usesMax) throw new Error(`${a.skill}は使用回数の上限(${usesMax}回)に達しています`);
  const castFx = rec.effects ?? [];
  if (castFx.some((e) => e.kind === 'sp' && (e.target.t === 'single' || e.target.t === 'singleOther'))) {
    const ally = s.members.find((x) => x.id === a.allyTargetId);
    if (!ally || (castFx.some((e) => e.kind === 'sp' && e.target.t === 'singleOther') && ally === m)) throw new Error('SPを上げる味方を選んでください');
  }
  if (s.members.indexOf(m) >= FRONT_SIZE && !rec.allowBack && !(s.syncBackOk && synced(s, m))) throw new Error(`${m.name}は後衛のため行動できません`);
  if (m.acted) throw new Error(`${m.name}は今回の行動ターンに行動済みです`);
  if (rec.orb?.ally && !s.members.some((x) => x.id === a.allyTargetId)) throw new Error('対象の味方を選んでください');
  if (rec.name.includes('ギガビッグバン') && s.members.filter(isShimobe).length < 6) throw new Error('しもべ状態の味方が6人必要です');
  m.acted = true;
  const tokenAtk = Math.min(10, m.tokens ?? 0) * Math.max(0, ...abilitiesOf(m).map((f) => (f.kind === 'tokenPer' ? f.amount : 0))); // 気魄(小/強化)は高い方のみ
  if (rec.epCost) m.ep = (m.ep ?? 0) - rec.epCost;
  if (rec.tokenCost) m.tokens = (m.tokens ?? 0) - rec.tokenCost;
  if (rec.epGain) addEp(s, m, rec.epGain);
  if (m.mode?.t === 'botsunyu' && rec.isEx) m.mode = undefined;
  const wasExtra = !!m.extra;
  m.extra = false;
  const noExtra = mode?.t === 'botsunyu' && rec.name.includes('虚心');
  if (noExtra) s.enemy.pool.add({ id: '蝕', icon: 'hacking', value: 1, turns: 2, source: rec.name }); // 全能力-100(2ターン)
  if (rec.extraTurn && !noExtra && !(rec.extraNoChain && wasExtra)) {
    const ts = rec.extraTurn === 'self' ? [m] : rec.extraTurn === 'ally' ? s.members.filter((x) => x.id === a.allyTargetId) : s.members.slice(0, FRONT_SIZE);
    for (const t of ts) {
      if (t.extra) continue; // すでに追加ターン待ち: 重複しない
      if (!t.acted) { t.extraQ = 1; continue; } // まだ行動していなければ、その行動のあとに発生
      t.acted = false;
      t.extra = true;
      s.log.push(...fire(s, t, abilitiesOf(t), 'extraStart').map((x) => `T${s.turn} ${x}`));
    }
    s.log.push(`T${s.turn} ${m.name}: 追加ターン(${ts.map((t) => t.name).join('・')})`);
  }
  startQueuedExtra(s, m); // 未行動のときに付与された追加ターンは、いまの行動の後に発生する
  if (rec.shadow) m.shadow = rec.shadow;
  const isOgya = rec.name === 'バウンシー・ブルーミー';
  if (rec.utahimeTurns) s.members.forEach((x) => { x.utahime = rec.utahimeTurns; });
  const gaugeAction = { hits: rec.hitWeights.length };

  const spBefore = m.sp;
  m.sp -= cost;
  // 「○部隊の全能力+N」などの常時の加算を含めた、今の能力値
  const bonus = statBonus(s, m);
  const st = { power: m.stats.power + bonus, dex: m.stats.dex + bonus, vit: m.stats.vit + bonus, spi: m.stats.spi + bonus, int: m.stats.int + bonus, luck: m.stats.luck + bonus };
  if (!(rec.extraFreeUse && m.extra)) m.uses[rec.name] = (m.uses[rec.name] ?? 0) + 1;
  const notes: string[] = [];
  const level = a.skillLevel ?? 1;
  const orb = a.orbEnhance ?? 0;
  const turns = a.turns ?? s.config.defaultTurns;
  const ON_USE = ['skillAtk', 'elemAtk', 'charge'];
  const CRIT = ['critRate', 'critPower', 'elemCritPower', 'shingan']; // 表記が無ければ1回で消費
  const grants = sc.grants;
  const applied: SkillResult['grants'] = [];

  const ab = abilityBonuses(s, m, rec, spBefore);
  const enhanceBuff = m.pool.values('buffEnhance').reduce((x, y) => Math.max(x, y), 0);
  const enhanceDebuff = m.pool.values('debuffEnhance').reduce((x, y) => Math.max(x, y), 0);
  const enemyStatNow = () => effectiveEnemyStat(s.enemy.stat, {
    jinx: s.enemy.pool.total('jinx') > 0, hacking: s.enemy.pool.total('hacking') > 0,
  });

  const applyGrant = (g: Grant) => {
    const value = grantValue(g, {
      casterStats: st, enemyStat: enemyStatNow(), skillLevel: level, orbEnhance: orb,
      enhance: (g.kind === 'debuff' ? enhanceDebuff : enhanceBuff) + (g.icon === 'elemField' ? 0 : ab.effectBonus[g.icon] ?? 0)
        // 超越・ハイブーストの効果量+20%
        + ((transcended(s, m) || synced(s, m)) && (g.kind === 'debuff' || g.icon === 'skillAtk') ? 0.2 : synced(s, m) && g.icon === 'elemAtk' ? 0.2 : 0) + (m.ouka && g.kind === 'debuff' ? 0.2 : 0),
    }) + (g.icon === 'elemField' ? ab.effectBonus.elemField ?? 0 : 0); // フィールドの強化は効果値に直接加算する
    const e = {
      id: `${a.skill}:${g.icon}:${s.turn}`, icon: g.icon, value, source: a.skill, element: g.element,
      turns: g.side === 'enemy' ? (a.turns === null ? null : (a.turns ?? rec.textTurns ?? 1) + ab.debuffTurns) : !g.keep && (g.onUse || ON_USE.includes(g.icon)) && a.turns === undefined ? null : g.turns ?? turns,
      onUse: !g.keep && g.side !== 'enemy' && (g.onUse || ON_USE.includes(g.icon)) && a.turns === undefined,
    };
    if (g.side !== 'enemy') {
      if (g.solo || isSolo(rec.name, g.icon)) Object.assign(e, { solo: true });
      // 効果文の持続を優先する。表記が無い攻撃・クリティカルのバフは、次の攻撃で消費する回数制
      const d = a.turns === undefined && !g.keep && !g.onUse && g.turns === undefined ? durationOf(rec.name, g.icon) : false;
      if (d !== false) {
        if (d !== undefined) Object.assign(e, { turns: d, onUse: false });
        else if (CRIT.includes(g.icon)) Object.assign(e, { turns: null, onUse: true });
      }
    }
    if (g.permanent) Object.assign(e, { turns: null, onUse: false });
    if (g.side === 'enemy') s.enemy.pool.add(e);
    else for (const id of a.buffTargets ?? (rec.orb ? [rec.orb.ally && a.allyTargetId ? a.allyTargetId : m.id] : targetsOf(s, m, scopeOf(rec.name, g.icon), a.allyTargetId))) find(s.members, id, 'member').pool.add({ ...e });
    applied.push({ icon: g.icon, value, side: g.side });
  };

  const debuffFirst = a.debuffFirst ?? true;
  const pre = grants.filter((g) => (g.kind === 'debuff' ? debuffFirst : g.preAttack));
  const post = grants.filter((g) => !pre.includes(g));
  pre.forEach(applyGrant);

  // ── 攻撃部分 ──
  let damage = 0, dpDamage = 0, hpDamage = 0, odGain = 0, broke = false, affinity = 1;
  let breakdown: SkillResult['breakdown'];
  let killed = false;
  const isAttack = rec.hitWeights.length > 0 && rec.weapon !== null && rec.element !== null && rec.target !== null;
  if (isAttack) {
    const crit = !!a.crit || sc.floor > 0; // 貫通クリティカル
    const enemyStat = effectiveEnemyStat(s.enemy.stat, {
      crit,
      jinx: s.enemy.pool.total('jinx') > 0,
      hacking: s.enemy.pool.total('hacking') > 0,
    });
    const stat = attackStat(st, rec.note);
    const range = attackRangeFromSp(rec.spEquiv, rec.target === '単体' ? 'single' : 'all');
    const W = skillEffectValue({ kind: 'damage', range, sp: rec.spEquiv, stat, enemyStat, skillLevel: level });
    const orbPart = orbBonus({ kind: 'damage', range, sp: rec.spEquiv, stat, enemyStat, enhance: orb });

    affinity = affinityMultiplier({
      weapon: s.enemy.affinity[rec.weapon!] ?? 1,
      element: s.enemy.affinity[rec.element!] ?? 1,
      penetrationFloor: sc.floor || undefined,
      resistDown: s.enemy.pool.values('resistDown'),
      shortResistDown: s.enemy.pool.values('resistDownShort'),
    });
    const odMult = s.od.active ? OD_DAMAGE_MULT[s.config.battleType === 'scoreAttackEx' ? 'scoreAttackEx' : 'other'][s.od.level - 1] ?? 1 : 1;
    const base = skillBaseDamage({ skillPower: W + orbPart, affinity, token: m.pool.total('token'), odMult });

    // 攻撃バフ枠: スキル攻撃/属性スキル攻撃/チャージはバフ強化の対象。フィールド・心眼・パッシブは直接加算
    // 装備: 属性リング・その他アクセサリは無属性スキルと通常攻撃/追撃には効かない。
    //       アタックピアスはDPブレイク後、ブレイクピアスはDPブレイク前のヒットに効く
    const seal = sealOf(s.members, s.seals, m.element);
    const critBonus = crit ? m.pool.total('critPower') + m.pool.total('elemCritPower') + ab.critDamage + seal.critDamage : 0;
    const eq = m.equipment;
    const plain = rec.name.includes('通常攻撃') || rec.name.includes('追撃');
    const equipAtk = rec.element === '無' || plain ? 0 : eq.ringPct + eq.otherAtk;
    const nHits = rec.hitWeights.length;
    const pierceAtk = plain ? 0 : piercingAttackBonus(eq.piercing.rate, nHits);
    const pierceDp = eq.piercing.type === 'break' ? pierceAtk : 0;
    const pierceHp = eq.piercing.type === 'attack' ? pierceAtk : 0;
    const special = rec.kind === 2; // 総攻撃など: 破壊率バフ・ブラスト/ドライブは効かない
    const blast = !plain && !special && eq.piercing.type === 'blast' ? piercingBlastBonus(eq.piercing.rate, nHits) : 0;
    const drive = !plain && !special && eq.piercing.type === 'drive' ? piercingBlastBonus(eq.piercing.rate, nHits) : 0;
    // 特殊攻撃は味方バフを受けない(以下の加算は special でないときだけ)
    const atkFrame = special ? 1 : 1
      + m.pool.total('skillAtk') + m.pool.totalFor('elemAtk', rec.element, rec.weapon) + m.pool.total('charge')
      + m.pool.totalFor('elemField', rec.element, rec.weapon) + (m.mode?.t === 'kishin' ? Math.max(1.2, m.pool.total('shingan')) : m.pool.total('shingan')) /* 鬼神の心眼は単独発動 */ + tokenAtk + m.passiveAtk + equipAtk + ab.skillAtk
      + (transcended(s, m) ? TRANSCEND_BONUS.skillAtk : 0) + (m.mode?.t === 'kishin' ? 3 : 0) + (synced(s, m) ? 1.8 : 0) // ハイブースト+180%
      + (s.members.some((o) => abilitiesOf(o).some((f) => f.kind === 'moodAtk')) ? Math.min(0.3, s.members.filter((x) => moodLevel(x.motivation) >= 3 && x.motivation).length * 0.1) : 0)
      + (cost <= 8 ? abilitiesOf(m).reduce((n, f) => n + (f.kind === 'lowSpAtk' ? f.amount : 0), 0) : 0)
      + seal.skillDamage // 印Lv1(攻撃バフ枠への加算は仮定)
      + (m.ouka ? 0.5 : 0) // 桜花の矢
      + (m.ogya ? 0.3 : 0) // オギャり(攻撃バフ枠への加算は仮定)
      // しもべ(共鳴:忠義): 弱点を突くとダメージ+40%、心眼と加算
      + (isShimobe(m) && (s.enemy.affinity[rec.weapon!] ?? 1) * (s.enemy.affinity[rec.element!] ?? 1) > 1 ? SHIMOBE_WEAK_BONUS : 0);
    const burst = !special && bursting(s, m);
    const critMult = burst ? 1.5 + Math.max(critBonus, 1) : crit ? 1.5 + critBonus : 1; // バーストは単独発動
    const dpBase = base * (atkFrame + pierceDp) * critMult;
    const hpBase = base * (atkFrame + pierceHp) * critMult;

    const ep = s.enemy.pool;
    const def = defenseDebuffFrame({
      defDown: [...ep.values('defDown'), ...s.members.flatMap((o) => abilitiesOf(o).flatMap((f) => (f.kind === 'enemyDef' && condOk(s, o, f.cond) ? [f.amount] : [])))], defDownPerm: ep.values('defDownPerm'),
      elemDefDown: ep.valuesFor('elemDefDown', rec.element), elemDefDownPerm: ep.valuesFor('elemDefDownPerm', rec.element),
      dpDefDown: [...ep.values('dpDefDown')], weak: ep.values('weak'), weakPerm: ep.values('weakPerm'),
    }, affinity > 1);

    const hpSpecial = Number(/対HPダメージ\+(\d+)%/.exec(rec.note ?? '')?.[1] ?? 0) / 100 + (mode?.t === 'kamui' ? 0.2 : 0) + (rec.extraHpSpecial && m.extra ? rec.extraHpSpecial : 0);
    const kyoshin = mode?.t === 'botsunyu' && rec.name.includes('虚心');
    const dpSpecial = Number(/対DPダメージ\+(\d+)%/.exec(rec.note ?? '')?.[1] ?? 0) / 100 + (kyoshin ? 1 : 0);
    // 連撃: 種類(特大50%/大25%/中12%/小6%)ごとに追加ヒット数が決まる。種類不明の 'combo' は config.comboChunk で割る
    const combos = m.pool.combos();
    const comboByType = {
      comboXL: combos.comboXL + (ab.combo.comboXL ?? 0), comboL: combos.comboL + (ab.combo.comboL ?? 0) + sc.comboL + (stage?.comboL ?? 0),
      comboM: combos.comboM + (ab.combo.comboM ?? 0), comboS: combos.comboS + (ab.combo.comboS ?? 0),
    };
    const chunks = comboHitWeights(comboByType);
    for (let left = m.pool.total('combo'); left > 1e-9; left -= s.config.comboChunk) chunks.push(Math.min(s.config.comboChunk, left));
    const comboRaw = Object.values(comboByType).reduce((x, y) => x + y, 0) + m.pool.total('combo');
    const comboTotal = mode?.t === 'kishin' ? Math.max(comboRaw, 0.75) : comboRaw; // 連撃(大)×3 単独発動
    const skillDestruction =
      skillDestructionRate(rec.spEquiv, s.enemy.dr / 100, DESTRUCTION_KIND(rec.note, rec.target)) * (special ? 1 : 1 + m.destructionBonus + ab.destruction + eq.destructionBuff + blast + seal.destruction);
    const hits = buildHits(rec.hitWeights, chunks, skillDestruction);

    if (!plain && !special) m.pool.consume([rec.element, rec.weapon]);
    if (s.enemy.dp <= 0 && /強ブレイク状態/.test(rec.note ?? '')) s.enemy.strongBreak = true;
    const sim = simulateHits({
      hits, dpBase, hpBase, defDebuff: def.hp, dpDefDebuff: def.dp, hpSpecial, dpSpecial,
      remainingDp: s.enemy.dp, destruction0: s.enemy.destruction, destructionCap: Math.max(s.enemy.destruction, destructionCap(s.enemy.destructionCap * 100, { strongBreak: s.enemy.strongBreak, superDown: s.enemy.superDown, burst }) / 100),
    });
    breakdown = {
      skillPower: W, orb: orbPart, baseDamage: base, odMult, atkFrame, critMult, defDebuff: def.hp, dpDefDebuff: def.dp,
      combo: comboTotal, skillDestruction, hpSpecial, abilityAtk: ab.skillAtk, abilityDestruction: ab.destruction + tokenAtk + (transcended(s, m) ? TRANSCEND_BONUS.destruction : 0), critRate: 0, spCost: cost, equipAtk, pierceDp, pierceHp, blast, chain: 0, drive: 0, totalHits: 0, odPerHit: 2.5, perHit: sim.perHit,
    };
    damage = m.orb?.limiter ? 1 : sim.capped; // 平均値(ブレ幅1.0)。ダメージリミッターON中は1
    dpDamage = Math.min(s.enemy.dp, damage);
    hpDamage = Math.max(0, damage - s.enemy.dp);
    broke = s.enemy.dp > 0 && damage >= s.enemy.dp;
    const hpBeforeAttack = s.enemy.hp;
    s.enemy.dp = Math.round(s.enemy.dp - dpDamage);
    s.enemy.hp = Math.max(0, Math.round(s.enemy.hp - hpDamage));
    killed = hpBeforeAttack > 0 && s.enemy.hp === 0;
    s.enemy.destruction = sim.finalDestruction;

    // OD増加(相性等倍以上のみ)。OD中もゲージは溜まる。ヒット数は連撃の追加ヒットを含む
    const totalHits = hits.length;
    const allPct = new Map<string, number>();
    for (const f of s.members.slice(0, FRONT_SIZE)) if (f.odAllPct) allPct.set(f.character ?? f.id, f.odAllPct);
    const perHit = odPerHit({ drive, allPct: [...allPct.values()].reduce((x, y) => x + y, 0), selfPct: m.odSelfPct + ab.odGainBonus + (m.ogya ? 20 : 0) });
    const before = s.od.gauge;
    const next = addOdForAttack({ gauge: before }, { type: 'skill', hits: totalHits, affinityOk: affinity >= 1, perHit });
    s.od.gauge = next.gauge;
    odGain = next.gauge - before;
    breakdown.chain = special ? 0 : eq.destructionBuff;
    breakdown.drive = drive;
    breakdown.totalHits = totalHits;
    breakdown.odPerHit = perHit;
    // クリティカル率(表示用)= 基礎(1.5%+(運-敵能力値)×0.04%、1.5〜10%)+ バフ・アビリティ
    breakdown.critRate = critChance(st.luck, effectiveEnemyStat(s.enemy.stat, { jinx: s.enemy.pool.total('jinx') > 0, hacking: s.enemy.pool.total('hacking') > 0 }))
      + (m.pool.total('critRate') + ab.critRate) * 100;
  }

  post.forEach(applyGrant);
  const orbFx = rec.orb;
  if (orbFx?.heal) {
    const v = Math.round(skillEffectValue({ kind: 'heal', range: orbFx.heal, sp: rec.sp, stat: st.int, skillLevel: 1 }) * (synced(s, m) ? 1.5 : 1));
    const before = m.dp;
    m.dp = Math.min(m.maxDp, m.dp + v);
    notes.push(`DP+${m.dp - before}`);
  }
  if (orbFx?.od) { s.od.gauge = Math.min(300, s.od.gauge + orbFx.od); odGain += orbFx.od; notes.push(`ODゲージ+${orbFx.od}%`); }
  if (orbFx?.selfSp) { giveSp(m, Math.max(0, Math.min(orbFx.selfSp, 20 - m.sp)), 20); notes.push(`SP→${m.sp}`); }
  if (orbFx?.morale) { m.morale = Math.min(10, m.morale + orbFx.morale); notes.push(`士気Lv${m.morale}`); }
  if (orbFx?.hpRatio && (s.enemy.affinity[rec.element!] ?? 1) > 1) {
    hpDamage = Math.min(500_000, Math.floor(s.enemy.hp * 0.1));
    damage = hpDamage;
    s.enemy.hp -= hpDamage;
    notes.push(`HP割合ダメージ ${hpDamage.toLocaleString('ja-JP')}`);
  }
  // きっかけで発動する効果: ブレイク時・撃破時(アビリティ)、スキル本文の効果(SP上昇・ODゲージ上昇)
  if (broke) notes.push(...fire(s, m, abilitiesOf(m), 'onBreak'));
  if (killed) notes.push(...fire(s, m, abilitiesOf(m), 'onKill'));
  if (/ごきげんダンス|魔王の御前/.test(rec.name)) { const t = s.members.find((x) => x.id === a.allyTargetId); if (t) { t.shimobe = true; notes.push(`${t.name}をしもべ状態に`); } }
  if (rec.name.includes('なかまをふやすおどり')) s.members.slice(FRONT_SIZE).forEach((x) => { x.shimobe = true; });
  if (rec.name.includes('オリゾン・スタートレイル')) s.members.forEach((x) => { if (x.element?.includes('火')) x.omen = 'strong'; });
  if (rec.name.includes('グランドスラム')) s.members.forEach((x) => { if (x.motivation) x.motivation = '絶好調'; });
  // 味方のSP+5はスキルの効果として処理済み。自身の+5だけ足す
  if (rec.name === '恍惚のヴァージンロード' && a.allyTargetId !== m.id) giveSp(m, 5);
  if (rec.hitWeights.length || sc.grants.some((g) => g.kind === 'debuff')) m.ouka = false; // 桜花の矢を消費
  if (rec.name === 'ひらり落桜') m.ouka = true;
  if (stage?.od) { s.od.gauge = Math.min(300, s.od.gauge + stage.od); odGain += stage.od; notes.push(`ODゲージ+${stage.od}%`); }
  if (stage?.stun) { m.stun = stage.stun + 1; notes.push(`行動不能(${stage.stun}ターン)`); } // 今のターン終了で1減る
  const spOthers = s.members.map((x) => x.sp);
  notes.push(...fire(s, m, castFx, 'cast', { allyId: a.allyTargetId, spNow: spBefore }));
  s.members.forEach((x, i) => { // 共鳴 Q.E.D: 他の味方のスキルでSPが上がった
    const od = x !== m && x.sp > spOthers[i] ? spToOd(x.resonance) : 0;
    if (od) { s.od.gauge = Math.min(300, s.od.gauge + od); notes.push(`共鳴:Q.E.D ODゲージ+${od}%`); }
  });
  if (isOgya) { s.members.forEach((x) => { if (x !== m) x.ogya = 3; }); notes.push('味方にオギャり状態(3ターン)'); } // 重複せず3に戻る
  if (rec.isEx) notes.push(...fire(s, m, abilitiesOf(m), 'afterEx', { spNow: m.sp }));
  notes.push(...fire(s, m, abilitiesOf(m), 'afterSkill', { skill: baseSkillName(rec.name), spNow: m.sp }));
  s.log.push(`T${s.turn} ${m.name}: ${a.skill} SP-${cost}` + (isAttack ? ` ダメージ${Math.round(damage).toLocaleString('ja-JP')}` : '') + (notes.length ? ` [${notes.join(' / ')}]` : ''));
  gainTactics(s, m, gaugeAction); // この行動の効果は行動後のゲージに反映
  return { state: s, result: { damage, dpDamage, hpDamage, odGain, broke, grants: applied, affinity, notes, breakdown } };
}

function startQueuedExtra(s: BattleState, m: Member) {
  if (!m.extraQ) return;
  m.extraQ = 0;
  if (m.extra) return;
  m.acted = false;
  m.extra = true;
  s.log.push(...fire(s, m, abilitiesOf(m), 'extraStart').map((x) => `T${s.turn} ${x}`));
}

export function performNormalAttack(prev: BattleState, memberId: string): BattleState {
  const s = performNormalAttackCore(prev, memberId);
  record(prev, s, memberId, '通常攻撃');
  return s;
}

/** 前衛のキャラが通常攻撃を行う(行動済みにして、ODゲージ+7.5%)。ダメージ計算は未実装 */
function performNormalAttackCore(prev: BattleState, memberId: string): BattleState {
  const s = cloneState(prev);
  const i = s.members.findIndex((m) => m.id === memberId);
  if (i < 0) throw new Error('キャラが見つかりません');
  const m = s.members[i];
  if (i >= FRONT_SIZE) throw new Error(`${m.name}は後衛のため行動できません`);
  if (m.acted) throw new Error(`${m.name}は今回の行動ターンに行動済みです`);
  if (m.stun) throw new Error(`${m.name}は行動不能です`);
  m.acted = true;
  m.extra = false;
  m.pool.consume([], 'critRate'); // クリティカル率の回数制バフは通常攻撃でも消費
  startQueuedExtra(s, m);
  s.od.gauge = addOdForAttack({ gauge: s.od.gauge }, { type: 'normal', hits: 3, affinityOk: true }).gauge;
  s.log.push(`T${s.turn} ${m.name}: 通常攻撃 OD+7.5%`);
  gainTactics(s, m, { normal: true });
  return s;
}

/** 通常攻撃。ダメージ計算は未実装(威力データ未取り込み)で、OD増加のみ反映する */
export function normalAttack(prev: BattleState, affinityOk = true): BattleState {
  const s = cloneState(prev);
  s.od.gauge = addOdForAttack({ gauge: s.od.gauge }, { type: 'normal', hits: 3, affinityOk }).gauge;
  return s;
}

// ───────────────────────── ターン進行・OD ─────────────────────────

/**
 * ターン開始。SPはキャラごとに回復する(前衛は config.spPerTurn、後衛は config.spPerTurnBack。OD中は回復しない)。
 * そのあと「ターン開始時」のアビリティ効果が発動する。
 */
export function startTurn(prev: BattleState): BattleState {
  if (prev.turnStarted) throw new Error('このターンはすでに開始しています');
  const s = cloneState(prev);
  s.turnStarted = true;
  s.members.forEach((m) => { m.turnMotivation = m.motivation; });
  if (!s.od.active) {
    s.members.forEach((m, i) => giveSp(m, i < FRONT_SIZE ? s.config.spPerTurn + m.spRegenBonus + sealOf(s.members, s.seals, m.element).frontSpPerTurn : s.config.spPerTurnBack));
    const notes: string[] = [];
    s.syncBackOk = s.tactics?.t === 'sync' && s.gauge === 1000;
    for (const m of s.members) notes.push(...fire(s, m, abilitiesOf(m), 'turnStart'));
    if (notes.length) s.log.push(`T${s.turn} ターン開始: ${notes.join(' / ')}`);
  }
  return s;
}

/** 現在のゲージで使えるOD最大レベル(0〜3) */
export function maxOdLevel(gauge: number): 0 | 1 | 2 | 3 {
  return Math.min(3, Math.floor(gauge / 100)) as 0 | 1 | 2 | 3;
}

export function activateOd(prev: BattleState, interrupt: boolean, level?: 1 | 2 | 3): BattleState {
  const s = activateOdCore(prev, interrupt, level);
  record(prev, s, null, `OD${s.od.level}発動${interrupt ? '(割り込み)' : ''}`);
  return s;
}

/**
 * OD発動。level を省略すると使える最大レベル。レベルLを使うとゲージは L×100% 減り、余剰は残る
 * (240%でレベル2 → 40%残る。300%からレベル1・2も選べる)。SPと追加行動を得る。
 * interrupt=true: 味方の行動中に割り込み発動(OD後は敵ターン)。false: 行動開始前(OD後に再度味方ターン)。
 * OD発動前に付与したバフ・デバフはOD中も継続する(ターンが進まない)。
 */
function activateOdCore(prev: BattleState, interrupt: boolean, level?: 1 | 2 | 3): BattleState {
  const s = cloneState(prev);
  if (s.od.active) throw new Error('OD中は発動できない');
  const max = maxOdLevel(s.od.gauge);
  if (max === 0) throw new Error('ODゲージ不足');
  const lv = level ?? max;
  if (lv > max) throw new Error(`ODゲージ不足: レベル${lv}には${lv * 100}%必要`);
  const { extraTurns, sp } = OD_LEVELS[lv];
  const actedBefore = Object.fromEntries(s.members.map((m) => [m.id, m.acted]));
  s.members.forEach((m) => { m.acted = false; }); // OD中は前衛が改めて1人1行動できる
  // 発動に必要なゲージは変わらず、支払いだけを軽減する(重複はしない扱い)
  const discount = Math.max(0, ...s.members.flatMap((m) => abilitiesOf(m).map((f) => (f.kind === 'odCost' ? f.amount : 0))));
  s.od = { gauge: s.od.gauge - lv * (100 - discount), active: true, level: lv, actionsLeft: extraTurns, afterOd: interrupt ? 'enemyTurn' : 'playerTurn', actedBefore };
  s.members.forEach((m) => giveSp(m, sp)); // ODのSPは全員に入る
  for (const m of s.members) fire(s, m, abilitiesOf(m), 'odStart');
  s.log.push(`T${s.turn} OD${lv}発動 全員SP+${sp} 追加行動${extraTurns}`);
  return s;
}

/**
 * OD中の1行動ターン(前衛3人ぶん)が終わった。ターンカウント(バフ持続)は進まない。
 * 残りがあれば前衛は再び行動できる。残り0でOD終了: 行動前発動なら発動前の行動状況に戻り、割り込み発動なら味方の行動は終わり。
 */
export function endOdAction(prev: BattleState): BattleState {
  const s = cloneState(prev);
  if (!s.od.active) return s;
  s.od.actionsLeft -= 1;
  if (s.od.actionsLeft > 0) {
    s.members.forEach((m) => { m.acted = false; });
  } else {
    const back = s.od.afterOd === 'playerTurn';
    s.members.forEach((m) => { m.acted = back ? (s.od.actedBefore?.[m.id] ?? false) : true; });
    s.od.active = false;
    s.od.level = 0;
    s.log.push(`T${s.turn} OD終了 → ${back ? '味方ターン' : '敵ターン'}`);
  }
  return s;
}

/** ターン終了。バフ/デバフの残りターンを1減らす(OD中は何もしない) */
export function endTurn(prev: BattleState): BattleState {
  const s = cloneState(prev);
  s.members.forEach((m) => {
    if (m.utahime) m.utahime -= 1;
    if (m.ogya) m.ogya -= 1;
    if (m.stun) m.stun -= 1;
    if (m.mode?.t === 'kishin') {
      const turns = m.mode.turns! - 1;
      m.mode = turns > 0 ? { ...m.mode, turns } : undefined;
      if (!turns) m.stun = 1;
    }
  });
  if (s.od.active) return s;
  s.members.forEach((m) => { m.pool.tick(); m.acted = false; });
  s.enemy.pool.tick();
  s.turn += 1;
  s.turnStarted = false;
  return s;
}

export function swapMembers(prev: BattleState, aId: string, bId: string): BattleState {
  const s = swapMembersCore(prev, aId, bId);
  record(prev, s, null, `入れ替え: ${prev.members.find((x) => x.id === aId)?.name} ⇔ ${prev.members.find((x) => x.id === bId)?.name}`);
  return s;
}

/** 前衛と後衛の入れ替え(2人の位置を交換する)。[要確認] 行動済みフラグは本人に付いたまま */
function swapMembersCore(prev: BattleState, aId: string, bId: string): BattleState {
  const s = cloneState(prev);
  const i = s.members.findIndex((m) => m.id === aId);
  const j = s.members.findIndex((m) => m.id === bId);
  if (i < 0 || j < 0) throw new Error('キャラが見つかりません');
  [s.members[i], s.members[j]] = [s.members[j], s.members[i]];
  return s;
}

export function moveMember(prev: BattleState, id: string, delta: -1 | 1): BattleState {
  const s = moveMemberCore(prev, id, delta);
  record(prev, s, id, delta < 0 ? '位置を前へ' : '位置を後ろへ');
  return s;
}

/** 左(delta=-1)または右(+1)の隣と入れ替える。0〜2番目が前衛、3〜5番目が後衛。並び順は行動順にもなる */
function moveMemberCore(prev: BattleState, id: string, delta: -1 | 1): BattleState {
  const i = prev.members.findIndex((m) => m.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= prev.members.length) return prev;
  return swapMembers(prev, id, prev.members[j].id);
}

// ───────────────────────── 行動の予定と、1ターンの進行 ─────────────────────────

export interface Plan extends Omit<SkillAction, 'skill'> {
  /** skill: スキルを使う / normal: 通常攻撃 / pass: 何もしない */
  kind: 'skill' | 'normal' | 'pass';
  skill?: string;
  /** この行動のあとにODを割り込ませる(レベル)。残りの味方の行動は行われず、OD後に敵の行動になる */
  odAfter?: 1 | 2 | 3;
}

export interface EnemyPlan {
  attack: boolean;
  kind: 'single' | 'all';
  targetId?: string;
  power: number;
}

export interface RoundEntry {
  memberId: string;
  name: string;
  label: string;
  result?: SkillResult;
}

export interface RoundResult {
  entries: RoundEntry[];
  taken: TakenResult[] | null;
  /** 敵の行動まで終わり、次のターンの開始まで進んだか(OD中・割り込み中はfalse) */
  turnEnded: boolean;
  notes: string[];
}

const isAttackRec = (r: SkillRec) => r.hitWeights.length > 0 && r.weapon !== null && r.element !== null && r.target !== null;

/**
 * 実行順に並べる。攻撃を伴わないスキル(エンハンスなど)は、ダメージを与える行動より先。
 * それぞれの中では、並び順が左のキャラから。何もしない予定は除く。
 */
export function orderPlans(s: BattleState, plans: Plan[], cat: Catalog): Plan[] {
  const pos = (p: Plan) => s.members.findIndex((m) => m.id === p.casterId);
  const support = (p: Plan) => p.kind === 'skill' && p.skill !== undefined && cat.skills.has(p.skill) && !isAttackRec(cat.skills.get(p.skill)!);
  return plans
    .filter((p) => p.kind !== 'pass')
    .sort((a, b) => Number(!support(a)) - Number(!support(b)) || pos(a) - pos(b));
}

/**
 * 「行動開始」。味方の行動(全員ぶん)を順に実行し、続けて敵の行動、ターン終了、次のターン開始まで進める。
 * ・OD中は、1行動ターンぶんだけ実行する(敵は行動せず、ターンも進まない)。OD終了後は、割り込み発動なら敵の行動、行動前発動なら通常の行動選択に戻る
 * ・どれか1つでも実行できない行動(SP不足など)があると、全体が実行されずエラーになる
 */
export function runRound(prev: BattleState, plans: Plan[], enemyPlan: EnemyPlan, cat: Catalog): { state: BattleState; round: RoundResult } {
  let s = cloneState(prev);
  const inOd = s.od.active;
  if (!inOd && !s.turnStarted) throw new Error('先に「ターン開始」を押してください');
  const entries: RoundEntry[] = [];
  const notes: string[] = [];
  let interrupted = false;

  for (const p of plans) { // 追加ターンの「何もしない」は権利を放棄
    const x = s.members.find((y) => y.id === p.casterId);
    if (p.kind === 'pass' && x?.extra) { x.extra = false; x.acted = true; }
  }
  for (const p of orderPlans(s, plans, cat)) {
    const m = s.members.find((x) => x.id === p.casterId);
    if (!m) throw new Error('行動予定のキャラが編成にいません');
    if (p.kind === 'normal') {
      s = performNormalAttack(s, p.casterId);
      entries.push({ memberId: m.id, name: m.name, label: '通常攻撃' });
    } else if (p.kind === 'skill' && p.skill) {
      const r = useSkill(s, { ...p, skill: p.skill }, cat);
      s = r.state;
      entries.push({ memberId: m.id, name: m.name, label: p.skill, result: r.result });
    }
    if (p.odAfter && !s.od.active) {
      s = activateOd(s, true, p.odAfter);
      notes.push(`${m.name}の行動のあとにOD${p.odAfter}を割り込ませた`);
      interrupted = true;
      break; // 残りの味方の行動は行われない
    }
  }

  let goEnemy = false;
  const extraPending = !interrupted && s.members.some((x) => x.extra && !x.acted);
  if (extraPending) {
    s.members.forEach((x) => { if (!x.extra) x.acted = true; }); // 追加ターンを得た人だけが行動する
    notes.push('追加ターンの行動を選んでください(左から・攻撃を伴わないスキルが先)');
  } else if (interrupted) {
    goEnemy = false; // OD中の行動ターンを先に行う
  } else if (inOd) {
    s = endOdAction(s);
    goEnemy = !s.od.active && s.od.afterOd === 'enemyTurn';
  } else {
    goEnemy = true;
  }

  let taken: TakenResult[] | null = null;
  let turnEnded = false;
  if (goEnemy) {
    if (enemyPlan.attack) {
      // 「敵行動開始時、○属性弱点の敵の攻撃ステータスを下げる」: 敵が行動する間だけ能力値が下がる
      let down = 0;
      for (const owner of s.members) {
        for (const fx of abilitiesOf(owner)) {
          if (fx.kind !== 'enemyStatDown' || fx.trigger !== 'enemyActionStart' || !condOk(s, owner, fx.cond)) continue;
          if (fx.element && (s.enemy.affinity[fx.element] ?? 1) <= 1) continue;
          down += fx.amount;
        }
      }
      s.enemy.stat -= down;
      const r = enemyAttack(s, { kind: enemyPlan.kind, targetId: enemyPlan.targetId, power: enemyPlan.power });
      s = r.state;
      s.enemy.stat += down;
      taken = r.results;
      record(s, s, null, `敵の攻撃: ${r.results.map((x) => `${x.name} -${x.damage}`).join(' / ')}`);
      if (s.tactics?.t === 'sync' && r.results.some((x) => x.damage > 0)) {
        s.gauge = syncDamaged(s.gauge ?? 0);
        if (s.gauge < 1000) s.syncBackOk = false;
      }
      if (down > 0) notes.push(`敵の攻撃ステータス−${down}(敵行動開始時のアビリティ)`);
    }
    s = startTurn(endTurn(s)); // ターン終了 → 次のターン開始(SP回復・ターン開始時のアビリティ)
    turnEnded = true;
  }
  return { state: s, round: { entries, taken, turnEnded, notes } };
}

// ───────────────────────── 敵の攻撃(被弾) ─────────────────────────

export interface EnemyAttackAction {
  kind: 'single' | 'all'; // 単体: 前衛の1人 / 全体: 前衛3人
  targetId?: string; // 単体のときの対象(前衛)
  power: number; // 攻撃倍率
}

export interface TakenResult {
  id: string;
  name: string;
  defStat: number;
  multiplier: number;
  fixedOne: boolean;
  damage: number;
  dpDamage: number;
  hpDamage: number;
}

/**
 * 敵の攻撃。被弾するのは前衛のみ(HPが残っている人)。
 * 防御の能力値は 単体: (体力×2+精神)/3, 全体: (体力+精神×2)/3。ダメージ = 基準値 × 被ダメ倍率 × 攻撃倍率(敵能力値≥閾値差なら1固定)。
 * DPから先に減り、DPが0になるとHPが減る。
 */
export function enemyAttack(prev: BattleState, a: EnemyAttackAction): { state: BattleState; results: TakenResult[] } {
  const s = cloneState(prev);
  const front = s.members.slice(0, FRONT_SIZE).filter((m) => m.hp > 0);
  let targets = front;
  if (a.kind === 'single') {
    const t = front.find((m) => m.id === a.targetId);
    if (!t) throw new Error('単体攻撃の対象(前衛)を選んでください');
    targets = [t];
  }
  const enemyStat = effectiveEnemyStat(s.enemy.stat, {
    jinx: s.enemy.pool.total('jinx') > 0, hacking: s.enemy.pool.total('hacking') > 0,
  });
  const results: TakenResult[] = targets.map((m) => {
    const defStat = a.kind === 'single' ? (m.stats.vit * 2 + m.stats.spi) / 3 : (m.stats.vit + m.stats.spi * 2) / 3;
    const { multiplier, fixedOne } = takenDamage(defStat, enemyStat, s.enemy.threshold, s.enemy.ratio);
    if (m.shadow) { // 影分身: 無効化して1回消費(敵の1行動につき1回と仮定)
      m.shadow -= 1;
      return { id: m.id, name: m.name, defStat, multiplier, fixedOne, damage: 0, dpDamage: 0, hpDamage: 0 };
    }
    // [仮定] 攻撃力ダウン・防御力アップは、被ダメージに (1-値) を掛ける
    const cut = Math.max(0, 1 - s.enemy.pool.total('atkDown')) * Math.max(0, 1 - m.pool.total('defUp') - (m.orb?.defBoost ? 0.1 : 0) - sealOf(s.members, s.seals, m.element).damageCut);
    const damage = fixedOne ? 1 : Math.max(1, Math.round(s.enemy.baseDamage * multiplier * a.power * cut));
    const dpDamage = Math.min(m.dp, damage);
    m.dp -= dpDamage;
    const hpDamage = Math.min(m.hp, damage - dpDamage);
    m.hp -= hpDamage;
    return { id: m.id, name: m.name, defStat, multiplier, fixedOne, damage, dpDamage, hpDamage };
  });
  s.log.push(`T${s.turn} 敵の${a.kind === 'all' ? '全体' : '単体'}攻撃: ` + results.map((r) => `${r.name} ${r.damage.toLocaleString('ja-JP')}`).join(' / '));
  return { state: s, results };
}

export type { OdState, EffectKind };
