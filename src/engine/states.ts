/** 状態・固有システムの仕様(仕様まとめテキスト由来)。戦闘処理には未接続の純粋関数 */

// ── タクティクス枠(排他) ──
export type Tactics =
  | { t: 'none' }
  | { t: 'transcend'; element: string }
  | { t: 'sync'; unit: string; level: 1 | 2 | 3 };

/** 超越ゲージ: 該当属性の人数×15% で開始、行動ごとに+4%。100%で固定 */
export const transcendInit = (n: number) => Math.min(100, n * 15);
export const transcendGain = (gauge: number) => Math.min(100, gauge + 4);
export const TRANSCEND_BONUS = { od: 100, skillAtk: 3, destruction: 0.1, skillAtkEffect: 0.2, debuffEffect: 0.2 } as const;

/** 部隊シンクロ(単位は%、0〜1000) */
export const syncInit = (level: 1 | 2 | 3) => (level - 1) * 100;
export const syncGain = (rate: number, action: { normal?: boolean; hits?: number }) =>
  Math.min(1000, rate + 50 + (action.normal ? 9 : 3 * (action.hits ?? 0)));
/** 被弾で現在値の3%減(全体攻撃でも1回)。端数処理は未確認のため丸めない */
export const syncDamaged = (rate: number) => rate * 0.97;
/** 全能力の上昇(資料では目安) */
export const syncStatAll = (rate: number) => Math.min(50, Math.floor(rate / 20));

// ── 破壊率の上限(%) ──
export function destructionCap(base: number, s: { strongBreak?: boolean; superDown?: boolean; burst?: boolean }): number {
  const down = (s.strongBreak ? 300 : 0) + (s.superDown ? 300 : 0); // この2つは重複する
  return base + Math.max(down, s.burst ? 300 : 0); // バーストは重複しない
}

// ── 全能力: 士気・やる気・吉兆は高い1つだけ ──
export const MOTIVATION = { 絶好調: 50, 好調: 25, 普通: 10, 不調: -5, 絶不調: -10 } as const;
export function teamStatBonus(s: { morale?: number; motivation?: keyof typeof MOTIVATION; omen?: { tokens: number; enhanced?: boolean } }): number {
  const list: number[] = [];
  if (s.morale) list.push(Math.floor(Math.min(10, s.morale) / 2) * 10);
  if (s.motivation) list.push(MOTIVATION[s.motivation]);
  if (s.omen) list.push(Math.min(10, s.omen.tokens) * (s.omen.enhanced ? 8 : 5));
  return list.length ? Math.max(...list) : 0;
}

// ── 敵の全能力低下: 高い1つ + 猛毒(重複する) ──
export function enemyStatDownTotal(d: { yaku?: boolean; hacking?: boolean; shoku?: boolean; awe?: boolean; reifu?: number; magatsu?: number; poison?: number }): number {
  const main = Math.max(
    d.yaku ? 20 : 0, d.hacking ? 100 : 0, d.shoku ? 100 : 0, d.awe ? 100 : 0,
    Math.min(10, d.reifu ?? 0) * 10, Math.min(10, d.magatsu ?? 0) * 7,
  );
  return main + (d.poison ?? 0) * 2;
}

// ── 属性の印(段階累積) ──
export function sealBonus(level: number) {
  const at = (n: number, v: number) => (level >= n ? v : 0);
  return {
    skillDamage: at(1, 0.3), damageCut: at(2, 0.1), destruction: at(3, 0.1),
    critRate: at(4, 0.3), critDamage: at(5, 0.3), frontSpPerTurn: at(6, 1),
  };
}

/** 山脇様のしもべ(=山脇様バンザイ!): 弱点ダメージ+40%。心眼と加算 */
export const SHIMOBE_WEAK_BONUS = 0.4;
