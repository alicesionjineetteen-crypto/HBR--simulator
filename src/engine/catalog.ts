/**
 * data/*.json からスキルカタログ(スキル → 付与バフ/デバフ)を組み立てる。
 * 値の単位: JSONは%の数値(65)、Grantは小数(0.65)。
 */
import type { Catalog, Grant, SkillRec } from './battle.ts';

type Row = Record<string, any>;

export interface RawData {
  skills: Row[];
  effects: Record<string, Row[]>;
  debuffs: Record<string, Row[]>;
}

/** debuffs.json のシート名 → プール上のアイコン */
const DEBUFF_ICON: Record<string, string> = {
  防御: 'defDown',
  永続防御: 'defDownPerm',
  属性防御: 'elemDefDown',
  永続属防: 'elemDefDownPerm',
  脆弱: 'weak',
  永続脆弱: 'weakPerm',
  DP防御: 'dpDefDown',
  永続DP: 'dpDefDown',
  耐性: 'resistDown',
  耐短: 'resistDownShort',
};

const pct = (v: unknown) => Number(v ?? 0) / 100;

export function buildCatalog(d: RawData): Catalog {
  const skills = new Map<string, SkillRec>();
  for (const r of d.skills) {
    skills.set(r.name, {
      name: r.name,
      weapon: r.weapon && r.weapon !== 'ー' ? r.weapon : null,
      element: r.element && r.element !== 'ー' ? r.element : null,
      target: r.target ?? null,
      hits: Number(r.hits ?? 0),
      sp: Number(r.sp ?? 0),
      spEquiv: Number(r.spEquiv ?? r.sp ?? 0),
      note: r.note ?? null,
      hitWeights: (r.hitWeights ?? []).map(Number),
      user: r.user ?? null,
    });
  }

  const grants = new Map<string, Grant[]>();
  const push = (name: string, g: Grant) => {
    if (!grants.has(name)) grants.set(name, []);
    grants.get(name)!.push(g);
  };

  // バフ表: 閾値・下限値・上限値・宝珠強化上限・LV上限・攻撃前付与
  const buffTable = (rows: Row[], icon: string, extra: Partial<Grant> = {}) => {
    for (const r of rows) {
      const name = r['スキル名'];
      if (!name || !(r['上限値'] > 0)) continue;
      push(name, {
        icon, side: 'self', kind: 'buff',
        min: pct(r['下限値']), max: pct(r['上限値']), threshold: Number(r['閾値'] ?? 0),
        orbMax: Number(r['宝珠強化上限'] ?? 0), levelMax: Number(r['LV上限'] ?? 1),
        preAttack: Number(r['攻撃前付与'] ?? 0) === 1, ...extra,
      });
    }
  };
  buffTable(d.effects.skillAtkBuff, 'skillAtk');
  buffTable(d.effects.elemAtkBuff, 'elemAtk');
  buffTable(d.effects.charge, 'charge');
  buffTable(d.effects.shingan, 'shingan');
  buffTable(d.effects.critRate, 'critRate', { critBuff: true });

  // 固定値: クリティカル威力(倍率)、属性フィールド(効果値)
  for (const r of d.effects.critPower ?? []) {
    if (!r['スキル名'] || !(r['倍率'] > 0)) continue;
    const elem = r['属性'] && r['属性'] !== 'ー';
    push(r['スキル名'], {
      icon: elem ? 'elemCritPower' : 'critPower', side: 'self', kind: 'buff',
      min: pct(r['倍率']), max: pct(r['倍率']), threshold: 0, orbMax: 0, levelMax: 1,
      preAttack: Number(r['攻撃前付与'] ?? 0) === 1, fixed: true,
    });
  }
  for (const r of d.effects.elemField ?? []) {
    if (!r['スキル名'] || !(r['効果値'] > 0)) continue;
    push(r['スキル名'], {
      icon: 'elemField', side: 'self', kind: 'buff',
      min: pct(r['効果値']), max: pct(r['効果値']), threshold: 0, orbMax: 0, levelMax: 1, preAttack: true, fixed: true,
    });
  }

  // デバフ: SP相当ごとの表。宝珠強化可否・LV はデバフ特性表から
  const traits = new Map<string, Row>();
  for (const r of d.effects.debuffTraits ?? []) traits.set(r['デバフスキルリスト'], r);
  for (const [sheet, rows] of Object.entries(d.debuffs)) {
    const icon = DEBUFF_ICON[sheet];
    if (!icon) continue;
    for (const r of rows) {
      for (const name of r.skills ?? []) {
        const t = traits.get(name);
        push(name, {
          icon, side: 'enemy', kind: 'debuff',
          min: pct(r.min), max: pct(r.max), threshold: Number(r.threshold ?? 0), sp: Number(r.sp),
          orbMax: Number(t?.['宝珠強化'] ?? 0), levelMax: Number(t?.['LV'] ?? 10), preAttack: true,
        });
      }
    }
  }
  // 攻撃を伴わないスキルはスキル表に無い。消費SPは付与効果から逆算する(バフ: (閾値-160)/8, デバフ: 表のSP相当)
  for (const [name, gs] of grants) {
    if (skills.has(name)) continue;
    const sp = gs.find((g) => g.sp !== undefined)?.sp ?? Math.max(0, ...gs.filter((g) => g.threshold > 0 && g.kind === 'buff').map((g) => (g.threshold - 160) / 8));
    skills.set(name, {
      name, weapon: null, element: null, target: null, hits: 0, sp, spEquiv: sp, note: null, hitWeights: [], spDerived: true,
    });
  }
  return { skills, grants };
}
