/**
 * HBR シミュレータ 計算エンジン v0
 * 出典: カンタータ仮面「ヘブバン情報まとめ①〜⑥」(①②:2025/08/03, ③:2026/06/10, ④:2026/04/29, ⑤:2026/04/05, ⑥:2026/08/17)
 *
 * 方針: UI/データから独立した純粋関数のみ。式が更新されたらここだけ直す。
 * [要確認] = 画像の読み取り・解釈に不確実性がある箇所。
 */

// ───────────────────────── 1. スキル効果値 (まとめ①②) ─────────────────────────

export type EffectKind = 'damage' | 'debuff' | 'buff' | 'heal';

/** 能力値超過時ボーナスの係数 (まとめ②) */
export const EXCESS_COEF: Record<EffectKind, number> = {
  damage: 0.0025,
  debuff: 0.001,
  buff: 0.0002,
  heal: 0.0005,
};

export interface EffectRange {
  min: number;
  max: number;
}

/** 閾値: ダメージ/デバフ = 105 + SP×3、バフ/回復 = 160 + SP×8、宝珠は強化回数ぶん +20 / +60 */
export function threshold(kind: EffectKind, sp: number, orbEnhance = 0): number {
  return kind === 'damage' || kind === 'debuff'
    ? 105 + sp * 3 + orbEnhance * 20
    : 160 + sp * 8 + orbEnhance * 60;
}

/**
 * スキルレベル補正。Lv1が基準で、+1ごとに最大値 +2%、最低値 +5%(バフは +3%)。
 * HBR計算機Ver.4.36.13で確認済み: min×(1+(Lv-1)×0.05), max×(1+(Lv-1)×0.02) (バフの最低値は 0.03)。
 */
export function applySkillLevel(range: EffectRange, kind: EffectKind, level: number): EffectRange {
  const up = Math.max(0, level - 1);
  const minRate = kind === 'buff' ? 0.03 : 0.05;
  return { min: range.min * (1 + minRate * up), max: range.max * (1 + 0.02 * up) };
}

/**
 * ①の攻撃スキルの最低値/最大値。"SP^2-1" は SP の二乗(HBR計算機の数式で確認済み)。
 * 単体: min=(162+12×(SP²-1))×2.5, max=810+60×(SP²-1)
 * 全体: min=(159+9×(SP²-1))×2.5,  max=795+45×(SP²-1)
 * スキル単位で min/max を直接持たせるなら不要。
 */
export function attackRangeFromSp(sp: number, target: 'single' | 'all'): EffectRange {
  const s = sp * sp - 1;
  return target === 'single'
    ? { min: (162 + 12 * s) * 2.5, max: 810 + 60 * s }
    : { min: (159 + 9 * s) * 2.5, max: 795 + 45 * s };
}

export interface EffectParams {
  kind: EffectKind;
  range: EffectRange; // スキルレベル補正前
  sp: number; // 基本的に消費SP
  stat: number; // 使用する能力値 (④の表参照)
  enemyStat?: number; // damage/debuff のとき必須。厄/ハッキング/クリ補正は effectiveEnemyStat で事前に反映
  skillLevel?: number;
  /** データ表(effects.json の「閾値」)を直接使う場合に指定。未指定なら sp から算出 */
  threshold?: number;
}

/** スキル効果値(宝珠強化分を除く) */
export function skillEffectValue(p: EffectParams): number {
  const T = p.threshold ?? threshold(p.kind, p.sp);
  const { min, max } = applySkillLevel(p.range, p.kind, p.skillLevel ?? 0);
  const coef = EXCESS_COEF[p.kind];

  // バフ/回復: 敵能力値は無関係
  if (p.kind === 'buff' || p.kind === 'heal') {
    const base = p.stat >= T ? max : p.stat <= 0 ? min : ((max - min) / T) * p.stat + min;
    const bonus = p.stat > T ? max * (p.stat - T) * coef : 0;
    return base + bonus;
  }

  const diff = p.stat - (p.enemyStat ?? 0);
  if (diff >= 0) {
    const base = diff >= T ? max : ((max - min) / T) * diff + min;
    const bonus = diff > T ? max * (diff - T) * coef : 0;
    return base + bonus;
  }
  if (p.kind === 'debuff') return min;
  // ダメージで能力値 < 敵能力値。最低1(ヒット数を掛ける前)
  return Math.max(1, (min / T) * (diff + T));
}

export interface OrbParams extends Omit<EffectParams, 'skillLevel'> {
  enhance: number; // 強化回数
  /** クリティカル確率バフ系は 4% → 2% */
  critBuff?: boolean;
}

/**
 * 宝珠強化分(スキル効果値に加算。スキルレベルの影響を受けない)。
 * [要確認] 最低値/最大値はスキル本体と同じ値(レベル補正なし)を使うと解釈。
 */
export function orbBonus(p: OrbParams): number {
  if (p.enhance <= 0) return 0;
  // 宝珠閾値 = 基本閾値 + 強化回数×(ダメージ/デバフ20, バフ/回復60)。基本閾値はデータ表の値を直接指定できる
  const isAtk = p.kind === 'damage' || p.kind === 'debuff';
  const T = (p.threshold ?? threshold(p.kind, p.sp)) + p.enhance * (isAtk ? 20 : 60);
  const { min, max } = p.range;

  if (p.kind === 'buff' || p.kind === 'heal') {
    const base = p.stat >= T ? max : p.stat <= 0 ? min : ((max - min) / T) * p.stat + min;
    const per = p.kind === 'heal' ? 0.06 : p.critBuff ? 0.02 : 0.04;
    return base * p.enhance * per;
  }

  const diff = p.stat - (p.enemyStat ?? 0);
  const rate = p.enhance * 0.02;
  if (diff >= 0) return (diff >= T ? max : ((max - min) / T) * diff + min) * rate;
  if (p.kind === 'debuff') return min * rate;
  return Math.max(0, (min / T) * (diff + T)) * rate; // ダメージは最低0
}

/**
 * 実効の敵能力値。厄(-20)/ハッキング(-100)/クリティカル(-50, ダメージのみ)は併用できず、効果の大きい方。
 */
export function effectiveEnemyStat(
  enemyStat: number,
  o: { crit?: boolean; jinx?: boolean; hacking?: boolean } = {},
): number {
  const reduction = Math.max(o.crit ? 50 : 0, o.jinx ? 20 : 0, o.hacking ? 100 : 0);
  return enemyStat - reduction;
}

// ───────────────────────── 2. スキル攻撃ダメージ (まとめ③) ─────────────────────────

/** 値はすべて小数(50% → 0.5)。バフ/デバフ強化は enhanceEffect で事前に反映しておく */
export interface DamageInput {
  skillPower: number; // スキル攻撃力 (skillEffectValue + orbBonus)
  /** (100% + スキル攻撃力 + 属性スキル攻撃力 + チャージ + アクセ + パッシブ + 属性フィールド + 心眼) */
  atk?: Partial<Record<'skill' | 'elemSkill' | 'charge' | 'accessory' | 'passive' | 'elemField' | 'shingan', number>>;
  /** (100% + 防御ダウン + 永続 + 属性 + 永続属性 + DP防御ダウン + パッシブ + 脆弱 + 永続脆弱) */
  def?: Partial<Record<'defDown' | 'defDownPerm' | 'elemDefDown' | 'elemDefDownPerm' | 'dpDefDown' | 'passive' | 'weak' | 'weakPerm', number>>;
  combo?: number; // 連撃バフ + パッシブ他
  token?: number; // トークンバフ
  /** (150% + クリ威力 + 属性クリ威力 + パッシブ)。isCrit=false なら 1倍 */
  crit?: { isCrit: boolean; critPower?: number; elemCritPower?: number; passive?: number };
  weaponAffinity?: number; // (100% + 武器相性) 例: 弱点 +0.5, 耐性 -0.5
  elemAffinity?: number; // 属性相性 (100% + 属性相性 + 耐性ダウン)
  resistDown?: number;
  destruction: number; // 破壊率 1.00〜9.99 (100〜999%)
  dpHpBonus?: number; // DP/HP特効
  variance?: number; // ブレ幅 0.9〜1.1
}

const sum = (o: Record<string, number | undefined> | undefined) =>
  Object.values(o ?? {}).reduce<number>((a, b) => a + (b ?? 0), 0);

/**
 * 10億超ダメージの減算補正(HBR計算機Ver.4.36.13の数式で確認済み)。
 * x > 1e9 のとき 1e9 × (2 − exp(0.7 − 0.7 × x/1e9))。x=1e9で連続し、上限は20億に漸近する。
 */
export function applyDamageCap(x: number): number {
  return x > 1e9 ? 1e9 * (2 - Math.exp(0.7 - (0.7 * x) / 1e9)) : x;
}

export interface DamageResult {
  /** 10億補正後 */
  damage: number;
  /** 補正前 */
  rawDamage: number;
  /** 各枠の倍率(UIで内訳表示用) */
  frames: Record<string, number>;
  overBillion: boolean;
}

export function calcSkillDamage(i: DamageInput): DamageResult {
  const crit = i.crit;
  const frames = {
    atk: 1 + sum(i.atk),
    def: 1 + sum(i.def),
    combo: 1 + (i.combo ?? 0),
    token: 1 + (i.token ?? 0),
    crit: crit?.isCrit ? 1.5 + (crit.critPower ?? 0) + (crit.elemCritPower ?? 0) + (crit.passive ?? 0) : 1,
    weapon: 1 + (i.weaponAffinity ?? 0),
    elem: 1 + (i.elemAffinity ?? 0) + (i.resistDown ?? 0),
    destruction: Math.min(9.99, Math.max(1, i.destruction)),
    dpHp: 1 + (i.dpHpBonus ?? 0),
    variance: i.variance ?? 1,
  };
  const rawDamage = Object.values(frames).reduce((a, b) => a * b, i.skillPower);
  return { damage: applyDamageCap(rawDamage), rawDamage, frames, overBillion: rawDamage > 1_000_000_000 };
}

/** バフ強化/デバフ強化(+超越状態+パッシブ)を効果値に反映 */
export const enhanceEffect = (value: number, enhance: number) => value * (1 + enhance);

// ───────────────────────── 3. バフ/デバフ管理 (まとめ②⑥) ─────────────────────────

export interface Effect {
  onUse?: boolean; // 攻撃スキルで消費する回数制バフ
  solo?: boolean; // 単独発動: 同じ種類の中で最も高い1つだけが働く
  id: string;
  icon: string; // 同一アイコン判定用キー
  value: number;
  turns: number | null; // null = 永続
  source?: string;
  /** 属性(または武器種)限定のバフ。指定があれば、その属性・武器種のスキルにだけ効く */
  element?: string;
}

export interface StackRule {
  maxActive: number;
  overwrite: boolean; // true: 重複せず効果値の高い方を適用(上書き)
}

export const DEFAULT_RULE: StackRule = { maxActive: 2, overwrite: false };

/**
 * 例外ルール。[要確認] 士気は「LV10まで重複」だが能力値上昇は高い方のみ → overwrite 扱い。
 * ほかにも例外が出たら追加する。
 */
export const ICON_RULES: Record<string, StackRule> = {
  charge: { maxActive: 1, overwrite: true },
  elemField: { maxActive: 1, overwrite: true },
  fightingSpirit: { maxActive: 1, overwrite: true }, // 闘志
  morale: { maxActive: 1, overwrite: true }, // 士気
  jinx: { maxActive: 1, overwrite: true }, // 厄
  hacking: { maxActive: 1, overwrite: true },
  buffEnhance: { maxActive: 1, overwrite: false }, // 重複しない(予約は可)
  debuffEnhance: { maxActive: 1, overwrite: false },
};

/** 単独発動が混ざっていれば最も高い1つ、無ければ合計 */
const sumOrSolo = (es: Effect[]) => (es.some((e) => e.solo) ? Math.max(...es.map((e) => e.value)) : es.reduce((a, e) => a + e.value, 0));

export class EffectPool {
  private active: Effect[] = [];
  private reserved: Effect[] = [];
  private rules: Record<string, StackRule>;
  constructor(rules: Record<string, StackRule> = ICON_RULES) {
    this.rules = rules;
  }

  private rule(icon: string) {
    return this.rules[icon] ?? DEFAULT_RULE;
  }

  add(e: Effect): void {
    const r = this.rule(e.icon);
    if (e.solo && !r.overwrite) { this.active.push(e); return; } // 単独発動は2枠の制限に数えない
    const same = this.active.filter((x) => x.icon === e.icon && !x.solo);
    if (r.overwrite) {
      if (same.length === 0) this.active.push(e);
      else if (e.value >= same[0].value) this.active = this.active.filter((x) => x.icon !== e.icon).concat(e);
      return;
    }
    if (same.length < r.maxActive) this.active.push(e);
    else this.reserved.push(e); // 以降は予約。効果の大きいものから消費
  }

  /** 攻撃スキル使用で、回数制バフ(適用中の最大2つ/種類)を消費し、予約を繰り上げる */
  consume(keys: (string | null | undefined)[], icon?: string): void {
    const fits = this.active.filter((e) => (!icon || e.icon === icon) && (!e.element || keys.includes(e.element)));
    const used = new Set<Effect>();
    for (const name of new Set(fits.map((e) => e.icon))) {
      const same = fits.filter((e) => e.icon === name);
      // 単独発動があるときは、働いた(最も高い)1つだけを消費する
      const applied = same.some((e) => e.solo) ? [same.reduce((a, b) => (b.value > a.value ? b : a))] : same;
      applied.forEach((e) => { if (e.onUse) used.add(e); });
    }
    this.active = this.active.filter((e) => !used.has(e));
    this.refill();
  }

  /** ターン経過。OD中はターンが進まないので呼ばない */
  tick(): void {
    this.active = this.active
      .map((e) => (e.turns === null ? e : { ...e, turns: e.turns - 1 }))
      .filter((e) => e.turns === null || e.turns > 0);
    this.refill();
  }

  private refill(): void {
    const icons = new Set(this.reserved.map((e) => e.icon));
    for (const icon of icons) {
      const r = this.rule(icon);
      while (this.active.filter((x) => x.icon === icon && !x.solo).length < r.maxActive) {
        const cands = this.reserved.filter((x) => x.icon === icon).sort((a, b) => b.value - a.value);
        if (!cands.length) break;
        this.reserved = this.reserved.filter((x) => x !== cands[0]);
        this.active.push(cands[0]);
      }
    }
  }

  /** 同一アイコンは加算(白枠の基本ルール) */
  total(icon: string): number {
    return sumOrSolo(this.active.filter((e) => e.icon === icon));
  }

  list(): { active: Effect[]; reserved: Effect[] } {
    return { active: [...this.active], reserved: [...this.reserved] };
  }

  /** 同一アイコンの合計。属性限定の効果は、keys のどれかに一致するときだけ数える */
  totalFor(icon: string, ...keys: (string | null | undefined)[]): number {
    return sumOrSolo(this.active.filter((e) => e.icon === icon && (!e.element || keys.includes(e.element))));
  }

  /** 連撃の種類ごとの合計。単独発動があるときは、全種類を通して最も高い1つだけ */
  combos(): Record<'comboXL' | 'comboL' | 'comboM' | 'comboS', number> {
    const out = { comboXL: 0, comboL: 0, comboM: 0, comboS: 0 };
    const es = this.active.filter((e) => e.icon in out);
    const best = es.some((e) => e.solo) ? [es.reduce((a, b) => (b.value > a.value ? b : a))] : es;
    best.forEach((e) => { out[e.icon as keyof typeof out] += e.value; });
    return out;
  }

  /** values の属性限定版(属性指定のない効果は常に含む) */
  valuesFor(icon: string, key: string | null): number[] {
    return this.active.filter((e) => e.icon === icon && (!e.element || e.element === key)).map((e) => e.value);
  }

  /** 同一アイコンの有効な効果値を一覧で返す(上位2つ合算などに使う) */
  values(icon: string): number[] {
    return this.active.filter((e) => e.icon === icon).map((e) => e.value);
  }

  clone(): EffectPool {
    const c = new EffectPool(this.rules);
    c.active = this.active.map((e) => ({ ...e }));
    c.reserved = this.reserved.map((e) => ({ ...e }));
    return c;
  }
}

// ───────────────────────── 4. SP / OD (まとめ④⑤) ─────────────────────────

export const OD_PER_HIT = 2.5; // 相性等倍以上の攻撃1hitあたり (%)
export const OD_NORMAL_ATTACK = 7.5; // 通常攻撃はhit数に関わらず固定 (%)
export const OD_LEVELS = {
  1: { extraTurns: 1, sp: 5 },
  2: { extraTurns: 2, sp: 12 },
  3: { extraTurns: 3, sp: 20 },
} as const;

export interface OdState {
  gauge: number; // % (100 = 1ゲージ, 上限300)
}

export function addOdForAttack(
  s: OdState,
  a: { type: 'normal' | 'skill'; hits: number; affinityOk: boolean; /** 1hitあたりの増加(%)。省略時は2.5 */ perHit?: number },
): OdState {
  if (!a.affinityOk) return s; // 相性が等倍を下回ると増えない
  const gain = a.type === 'normal' ? OD_NORMAL_ATTACK : a.hits * (a.perHit ?? OD_PER_HIT);
  return { gauge: Math.min(300, s.gauge + gain) };
}

/**
 * OD発動。level を省略すると使える最大レベル(floor(gauge/100)、最大3)。
 * レベルLを使うとゲージは L×100% 減り、余剰は残る(240%でレベル2 → 40%残る)。
 */
export function activateOd(
  s: OdState,
  level?: 1 | 2 | 3,
): { level: 1 | 2 | 3; extraTurns: number; spGain: number; next: OdState } | null {
  const max = Math.min(3, Math.floor(s.gauge / 100));
  if (max === 0) return null;
  const lv = (level ?? max) as 1 | 2 | 3;
  if (lv > max) return null;
  const { extraTurns, sp } = OD_LEVELS[lv];
  return { level: lv, extraTurns, spGain: sp, next: { gauge: s.gauge - lv * 100 } };
}

// ───────────────────────── 5. 能力値・補助式 (まとめ④⑥) ─────────────────────────

/** 能力値 = A × (100 + B)% + C */
export const statValue = (A: number, B: number, C: number) => A * (100 + B) / 100 + C;

/** 基礎値 = 最低値 + (LV-1) × (最大値-最低値) / 199 */
export const baseStat = (lv: number, min: number, max: number) => min + ((lv - 1) * (max - min)) / 199;

/** クリティカル確率(%) = 1.5 + (運 - 敵能力値) × 0.04、下限1.5・上限10 */
export const critChance = (luck: number, enemyStat: number) =>
  Math.min(10, Math.max(1.5, 1.5 + (luck - enemyStat) * 0.04));

/** 破壊率係数(消費SP × 係数 × DR)。DR = 通常攻撃の破壊率 */
export const DESTRUCTION_FACTOR = {
  single: 0.25,
  all: 0.2,
  largeSingle: 1,
  largeAll: 0.8,
  xlSingle: 1.5,
  xlAll: 1.2,
  xxlSingle: 2.0,
  xxlAll: 1.6,
  ultimateSingle: 2.5,
  ragingClaw: 5 / 3,
} as const;

export const skillDestructionRate = (sp: number, dr: number, type: keyof typeof DESTRUCTION_FACTOR) =>
  sp * DESTRUCTION_FACTOR[type] * dr;

// ───────────────────────── 6. ヒット単位シミュレーション (HBR計算機の「ダメージ累計」ブロック) ─────────────────────────

/**
 * [要確認] シートの BC1:BD5 の表。スコアタEXでは 1.5/2.5/3/3.5/4、それ以外は 1.1/1.2/1.3/1.3/1.3。
 * 検証ケースでは「オーバードライブ(LV3) 3倍」として使われていた。レベルの意味はシート上のラベルに基づく推測。
 */
export const OD_DAMAGE_MULT = {
  scoreAttackEx: [1.5, 2.5, 3, 3.5, 4],
  other: [1.1, 1.2, 1.3, 1.3, 1.3],
} as const;

/**
 * 1.0倍あたりのダメージ(攻撃バフ・防御デバフ・破壊率・連撃を掛ける前)。
 * シートの AS262 に相当: (スキル効果値 + 宝珠分) × 耐性/弱点 × (1+トークン) × OD倍率。
 * 下限は 耐性/弱点 の倍率(最低1ダメージ×耐性弱点)。
 */
export function skillBaseDamage(p: {
  skillPower: number;
  orb?: number;
  affinity: number;
  token?: number;
  odMult?: number;
}): number {
  const v = (p.skillPower + (p.orb ?? 0)) * p.affinity * (1 + (p.token ?? 0)) * (p.odMult ?? 1);
  return Math.max(v, p.affinity);
}

export interface SimHit {
  weight: number; // このヒットの配分 (通常ヒットは合計1、連撃ヒットは連撃効果値ぶん)
  destructionStep: number; // DPブレイク後にこのヒットで増える破壊率(1.0 = 100%)
}

/**
 * ヒット列を作る。通常ヒットは weights の各要素、破壊率加算は skillDestruction / ヒット数。
 * 連撃ヒットは配分 = 連撃効果値、破壊率加算 = skillDestruction × 配分。
 */
export function buildHits(weights: number[], comboWeights: number[], skillDestruction: number): SimHit[] {
  const n = weights.length;
  return [
    ...weights.map((w) => ({ weight: w, destructionStep: skillDestruction / n })),
    ...comboWeights.map((w) => ({ weight: w, destructionStep: skillDestruction * w })),
  ];
}

export interface HitSimInput {
  hits: SimHit[];
  /** 1.0あたりのダメージに攻撃バフ枠(+ピアス)を掛けた値。DP中 / HP中(DPブレイク後) */
  dpBase: number;
  hpBase: number;
  /** 防御デバフ+脆弱 の合計(例: 415.28% → 4.1528) */
  defDebuff: number;
  /** DP防御ダウン。DPブレイク前のヒットにのみ効く */
  dpDefDebuff?: number;
  hpSpecial?: number; // 対HP特効 (DPブレイク後)
  dpSpecial?: number; // 対DP特効 (DPブレイク前)
  remainingDp: number;
  destruction0?: number; // 開始時の破壊率 (1.0 = 100%)
  destructionCap?: number; // 破壊率上限 (例: 15)
}

export interface HitSimResult {
  total: number; // 下限値補正(ヒット数)後・10億補正前
  capped: number; // 10億補正後(平均値)
  lower: number; // ×0.9 (10億補正→切り捨て)
  upper: number; // ×1.1
  perHit: { damage: number; broken: boolean; destruction: number }[];
  finalDestruction: number;
}

/**
 * DPブレイク前はDP用の基礎値(破壊率は掛からない)、ブレイク後は HP 用の基礎値×現在の破壊率。
 * ブレイク判定は累計ダメージ >= 残りDP。破壊率はブレイク後のヒットごとに加算(上限あり)。
 */
export function simulateHits(i: HitSimInput): HitSimResult {
  const cap = i.destructionCap ?? 9.99;
  let destruction = i.destruction0 ?? 1;
  let cum = 0;
  let broken = i.remainingDp === 0;
  const perHit: HitSimResult['perHit'] = [];

  for (const h of i.hits) {
    const inHp = broken;
    const special = (inHp ? i.hpSpecial ?? 0 : i.dpSpecial ?? 0) + 1;
    const base = inHp ? i.hpBase : i.dpBase;
    const def = 1 + i.defDebuff + (inHp ? 0 : i.dpDefDebuff ?? 0);
    const damage = special * (base * h.weight * (inHp ? destruction : 1) * def);
    cum += damage;
    const nowBroken = cum >= i.remainingDp;
    if (nowBroken) destruction = Math.min(cap, destruction + h.destructionStep);
    broken = nowBroken;
    perHit.push({ damage, broken: nowBroken, destruction });
  }

  const total = Math.max(cum, i.hits.length); // 下限値補正: 1ヒット最低1
  const capped = applyDamageCap(total);
  return {
    total,
    capped,
    lower: Math.floor(applyDamageCap(total * 0.9)),
    upper: Math.floor(applyDamageCap(total * 1.1)),
    perHit,
    finalDestruction: destruction,
  };
}


// ───────────────────────── 7. 耐性/弱点・防御デバフ枠 (HBR計算機 AJ84 / AJ92 / AJ98 / BI262 / BI263) ─────────────────────────

/** 大きい順に上位 n 個の合計 (同一アイコンは2回まで重複、以降は予約) */
export const topSum = (values: number[], n = 2) =>
  [...values].sort((a, b) => b - a).slice(0, n).reduce((a, b) => a + b, 0);

/**
 * 耐性/弱点の倍率 = 武器相性 × (属性相性 + 耐性ダウン上位2 + 短期耐性ダウン上位2)。
 * 例: 斬弱点1.5 × 光耐性0.25 = 0.375。耐性ダウンは属性相性と加算されてから武器相性と乗算される。
 * nullifyResistance: 「耐性無効」。属性相性が1未満なら1に引き上げる。
 * penetrationFloor: 貫通クリティカル。結果が下回るならこの値に引き上げる。
 */
export function affinityMultiplier(p: {
  weapon: number;
  element: number;
  resistDown?: number[];
  shortResistDown?: number[];
  nullifyResistance?: boolean;
  penetrationFloor?: number;
}): number {
  const elem = p.nullifyResistance && p.element < 1 ? 1 : p.element;
  const v = (elem + topSum(p.resistDown ?? []) + topSum(p.shortResistDown ?? [])) * p.weapon;
  return p.penetrationFloor !== undefined && v < p.penetrationFloor ? p.penetrationFloor : v;
}

export interface DefenseDebuffs {
  defDown?: number[]; // 防御ダウン
  defDownPerm?: number[]; // 永続防御ダウン
  elemDefDown?: number[]; // 属性防御ダウン
  elemDefDownPerm?: number[]; // 永続属性防御ダウン
  dpDefDown?: number[]; // DP防御ダウン(DP破壊前のヒットにのみ効く。個数制限なし)
  passive?: number;
  weak?: number[]; // 脆弱(弱点を突いているときだけ有効)
  weakPerm?: number[]; // 永続脆弱
}

/**
 * 防御デバフ枠。{ hp: BI262相当(DP破壊後も効く), dp: BI263相当(DP破壊前のみ) }。
 * 防御ダウン系4種はそれぞれ同一種で上位2つまで。脆弱は weakActive(耐性/弱点>1)のときだけ通常脆弱が有効。
 */
export function defenseDebuffFrame(d: DefenseDebuffs, weakActive: boolean): { hp: number; dp: number } {
  const hp =
    topSum(d.defDown ?? []) + topSum(d.defDownPerm ?? []) + topSum(d.elemDefDown ?? []) + topSum(d.elemDefDownPerm ?? []) +
    (d.passive ?? 0) +
    (weakActive ? topSum(d.weak ?? []) : 0) + topSum(d.weakPerm ?? []);
  const dp = (d.dpDefDown ?? []).reduce((a, b) => a + b, 0);
  return { hp, dp };
}


// ───────────────────────── 8. 被ダメージ (HBR計算機 AW9 / まとめ②) ─────────────────────────

/**
 * 被ダメージの倍率。防御用の能力値(単体: (体力×2+精神)/3, 全体: (体力+精神×2)/3)と敵能力値の差で決まる。
 * 返す multiplier は「最低ダメージ(1倍)」に対する倍率で、1〜ratio(敵の最大/最低)。
 * 能力値が敵能力値+閾値以上のときは 1ダメージ固定(fixedOne)。
 */
export function takenDamage(
  stat: number,
  enemyStat: number,
  threshold: number,
  ratio: number,
): { multiplier: number; fixedOne: boolean } {
  const T = threshold;
  const S = enemyStat;
  if (T + stat - S <= 0) return { multiplier: ratio, fixedOne: false }; // 敵能力値-閾値 以下 → 最大
  if (S + T - stat <= 0) return { multiplier: 0, fixedOne: true }; // 敵能力値+閾値 以上 → 1固定
  if (S <= stat) return { multiplier: (S + T - stat) / T, fixedOne: false };
  return { multiplier: ((ratio - 1) / T) * (S - stat) + 1, fixedOne: false };
}


// ───────────────────────── 9. 装備 (まとめ④⑥ / HBR計算機 AJ49・AJ50・AJ52・BE29) ─────────────────────────

/** 属性リング +0〜+4 の攻撃バフ(小数)。+0=4%, +1=5%, +2=6%, +3=8%, +4=10% */
export const RING_BONUS = [0.04, 0.05, 0.06, 0.08, 0.1] as const;

export type PiercingType = 'none' | 'attack' | 'break' | 'blast' | 'drive';

/**
 * スキル攻撃1hitあたりのOD増加(%)。2.5% × (1 + ドライブピアス + 全体パッシブ + 自己パッシブ)、小数第4位(0.01%)で切り捨て。
 * HBR計算機の BH29 と同じ。通常攻撃(固定7.5%)には効かない。
 */
export function odPerHit(p: { drive?: number; allPct?: number; selfPct?: number } = {}): number {
  const mult = 1 + (p.drive ?? 0) + (p.allPct ?? 0) / 100 + (p.selfPct ?? 0) / 100;
  return Math.floor(0.025 * mult * 10000 + 1e-9) / 100; // %表記
}

/** 連撃バフの種類ごとの1hitあたりの配分(連撃効果値 ÷ この値 = 追加ヒット数)。まとめ①の「連撃数」の表 */
export const COMBO_HIT_WEIGHT = { comboXL: 0.5, comboL: 0.25, comboM: 0.12, comboS: 0.06 } as const;

/** 連撃の追加ヒットの配分を並べる。種類ごとに 効果値÷配分 発(端数は最後の1発) */
export function comboHitWeights(totals: Partial<Record<keyof typeof COMBO_HIT_WEIGHT, number>>): number[] {
  const out: number[] = [];
  for (const [k, w] of Object.entries(COMBO_HIT_WEIGHT)) {
    const v = totals[k as keyof typeof COMBO_HIT_WEIGHT] ?? 0;
    for (let left = v; left > 1e-9; left -= w) out.push(Math.min(w, left));
  }
  return out;
}

export interface Equipment {
  /** 属性リングの攻撃バフ(小数)。リングなしは 0 */
  ringPct: number;
  /** その他アクセサリ(チェーン等)の攻撃バフ(小数) */
  otherAtk: number;
  /** チェーン等の装備による破壊率バフ(小数)。「破壊率上昇」の1つとして破壊率バフ枠に加算される */
  destructionBuff: number;
  piercing: { type: PiercingType; rate: number }; // rate は % の数値(15, 12, 10 など)
}

export const NO_EQUIPMENT: Equipment = { ringPct: 0, otherAtk: 0, destructionBuff: 0, piercing: { type: 'none', rate: 0 } };

/**
 * アタック/ブレイクピアスの攻撃バフ(小数)。スキルのヒット数が少ないほど大きく、10hit以上で5%。
 * 1hitでrate%、10hitで5% の直線(まとめ④の表と一致: 15%の9hitは6.11%)。
 */
export function piercingAttackBonus(ratePct: number, hits: number): number {
  if (ratePct <= 0) return 0;
  if (hits > 10) return 0.05;
  return ((ratePct - 5) * (10 - hits)) / 9 / 100 + 0.05;
}

/**
 * ブラスト/ドライブピアスの値(小数)。ヒット数が多いほど大きく、10hit以上でrate%。
 * 1hitで5%、10hitでrate%(まとめ④の表と一致: 15%の9hitは13.89%)。ブラストは破壊率バフ枠に加算される。
 */
export function piercingBlastBonus(ratePct: number, hits: number): number {
  if (ratePct <= 0) return 0;
  if (hits > 10) return ratePct / 100;
  return ((ratePct - 5) * (hits - 1)) / 9 / 100 + 0.05;
}
