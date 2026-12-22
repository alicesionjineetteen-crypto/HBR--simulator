/** オーブスキル(全キャラ使用可)。出典: オーブスキル一覧(game8 512649, 2026/07/14版)。
 * パッシブ2種(ディフェンスブースト・ダメージリミッター)は Member.orb で切り替える。 */
import type { Catalog, Grant, SkillRec } from './battle.ts';

export interface OrbEffect {
  ally?: boolean; // 味方単体を対象
  heal?: { min: number; max: number }; // DP回復(知性依存)
  od?: number; // ODゲージ%
  selfSp?: number; // SP回復(上限20)
  morale?: number;
  hpRatio?: boolean; // 属性弱点の敵に現在HPの10%(最大50万)
}

const g = (icon: string, min: number, max: number, threshold: number, extra: Partial<Grant> = {}): Grant => ({
  icon, side: 'self', kind: 'buff', min, max, threshold, orbMax: 0, levelMax: 1, preAttack: true, ...extra,
});
const debuff = (icon: string, min: number, max: number, extra: Partial<Grant> = {}) =>
  g(icon, min, max, 200, { side: 'enemy', kind: 'debuff', turns: 1, ...extra });
const th = (sp: number) => 160 + sp * 8;

type Def = [name: string, sp: number, uses: number | undefined, fx: OrbEffect, grants: Grant[]];
const DEFS: Def[] = [
  ['クリティカルシンキング', 5, 3, {}, [g('critRate', 0.4, 0.7, th(5), { onUse: true, critBuff: true })]],
  ['リペアライト', 9, 1, { heal: { min: 809, max: 2427 } }, []],
  ['ドライブゲイン', 6, 1, { od: 15 }, []], // 通常攻撃6ヒット相当(1hit=2.5%)
  ['プロテクション', 0, 2, {}, [g('defUp', 0.2, 0.3, th(0), { turns: 1 })]],
  ['アタックライズ', 4, undefined, { ally: true }, [g('skillAtk', 0.5, 0.65, 450, { onUse: true })]],
  ['コンセントレーション', 4, 3, {}, [g('critPower', 0.1, 0.2, th(4), { onUse: true })]],
  ['ポイントケア', 1, 1, { selfSp: 3 }, []],
  ['セルフエイド', 4, 2, { heal: { min: 521, max: 1563 } }, []],
  ['ソフニング', 9, 1, {}, [debuff('defDown', 0.3, 0.45)]],
  ['ウィークンパワー', 6, 2, {}, [debuff('atkDown', 0.2, 0.3)]],
  ['チャージインジェクション', 5, 1, {}, [g('charge', 0.2, 0.3, 200, { onUse: true })]],
  ...(['火:ファイア', '雷:サンダー', '闇:ダーク', '光:ライト', '氷:アイス'].map((x): Def => {
    const [el, n] = x.split(':');
    return [`${n}グラビトン`, 6, 1, { hpRatio: true }, [debuff('elemDefDown', 0.3, 0.45, { element: el })]];
  })),
  ['チアーアップ', 6, 2, { morale: 2 }, []],
];

/** スキル表・効果表にある同じオーブの推定エントリ(名前に条件が付いたもの)を除いて登録する */
export function addOrbSkills(cat: Catalog): void {
  const old = /^(アタックライズ|ソフニング|グラビトン|チャージインジェクション)(\(|$)/;
  for (const k of [...cat.skills.keys()]) if (old.test(k)) cat.skills.delete(k);
  for (const [name, sp, usesMax, orb, grants] of DEFS) {
    const element = grants.find((x) => x.element)?.element ?? null;
    const rec: SkillRec = { name, sp, spEquiv: sp, usesMax, orb, weapon: null, element, target: null, hits: 0, note: 'オーブスキル', hitWeights: [] };
    cat.skills.set(name, rec);
    if (grants.length) cat.grants.set(name, grants); else cat.grants.delete(name);
  }
}
