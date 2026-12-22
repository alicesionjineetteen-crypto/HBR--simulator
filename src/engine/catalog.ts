/**
 * data/*.json からスキルカタログ(スキル → 付与バフ/デバフ)を組み立てる。
 * 値の単位: JSONは%の数値(65)、Grantは小数(0.65)。
 */
import type { Catalog, Grant, SkillRec } from './battle.ts';
import { applyConfirmed } from './confirmed.ts';
import { addOrbSkills } from './orbs.ts';
import { baseSkillName, isSkillKind } from './abilities.ts';
import type { AbilityEntry } from './abilities.ts';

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
      isEx: !!r.isEx,
      user: r.user ?? null,
      kind: r.kind ?? null,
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
        preAttack: Number(r['攻撃前付与'] ?? 0) === 1,
        ...(r['属性'] && r['属性'] !== 'ー' ? { element: r['属性'] } : {}), ...extra,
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
      ...(r['属性'] && r['属性'] !== 'ー' ? { element: r['属性'] } : {}),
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
    const sp = gs.find((g) => g.sp !== undefined)?.sp ?? Math.max(0, ...gs.filter((g) => g.threshold > 0 && g.kind === 'buff').map((g) => Math.round((g.threshold - 160) / 8)));
    skills.set(name, {
      name, weapon: null, element: null, target: null, hits: 0, sp, spEquiv: sp, note: null, hitWeights: [], spDerived: true,
    });
  }
  addOrbSkills({ skills, grants });
  return { skills, grants };
}

/** 資料の「消費SP」欄(例: "0(CT:3)" "5(使用回数:5回)" "17" "-")から消費SPと使用回数の上限を読む */
function parseSpField(v: unknown, text: string): { sp: number; usesMax?: number } {
  const m = /^(\d+)/.exec(String(v ?? '').normalize('NFKC'));
  const uses = /使用回数[:：]?(\d+)回/.exec(String(v ?? '').normalize('NFKC')) ?? /最大使用回数(\d+)回/.exec(text.normalize('NFKC'));
  return { sp: m ? Number(m[1]) : 0, usesMax: uses ? Number(uses[1]) : undefined };
}

/**
 * 資料(S_A一覧)の効果文を、カタログのスキルに結びつける。
 * ・同じキャラの同名スキルがあれば、本文の効果(SP上昇・ODゲージ上昇など)を付ける
 * ・カタログに無いスキル(マスターのアクティブ、SPを配るスキルなど)は、効果だけのスキルとして追加する
 */
export function attachSaTexts(cat: Catalog, entries: AbilityEntry[]): void {
  const byKey = new Map<string, SkillRec[]>();
  for (const r of cat.skills.values()) {
    const k = `${r.user ?? ''}|${baseSkillName(r.name)}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k)!.push(r);
  }
  for (const e of entries) {
    const fx = e.parsed.effects.filter((x) => x.trigger === 'cast');
    const isActive = isSkillKind(e.row.kind) || (e.row.kind === 'マスタースキル' && fx.length > 0);
    if (!isActive) continue;
    const text = e.row.text.normalize('NFKC');
    const minSp = /SP(?:が)?0以上(?:で|であれば)?(?:のみ)?使用可能/.test(text) ? 0 : (() => { const m = /SPが(\d+)以上のときのみ使用可能/.exec(text); return m ? Number(m[1]) : undefined; })();
    const { sp, usesMax } = parseSpField(e.row.sp, text);
    // 効果文のターン数が1種類だけなら、デバフの持続ターンに使う
    const turnSet = new Set([...text.matchAll(/\((\d+)ターン\)/g)].map((m) => Number(m[1])));
    const textTurns = turnSet.size === 1 ? [...turnSet][0] : undefined;
    const shadow = Number(/自身を影分身状態\((\d+)回\)/.exec(text)?.[1]) || undefined;
    const utahimeTurns = Number(/味方全体を(\d+)ターン歌姫の加護状態/.exec(text)?.[1]) || undefined;
    const extra = {
      shadow, utahimeTurns, shadowHalfSp: /影分身中は消費SPが半減/.test(text) || undefined,
      ...(e.row.kind.startsWith('EXスキル') ? { isEx: true } : {}), usesLimited: /回限定/.test(`${e.row.sp} ${text}`) || undefined,
    };
    const epCost = Number(/^EP[:：](\d+)/.exec(String(e.row.sp ?? '').normalize('NFKC'))?.[1]) || undefined;
    const epGain = Number(/自身のEPを(\d+)上昇/.exec(text)?.[1]) || undefined;
    Object.assign(extra, epCost ? { epCost } : {}, epGain ? { epGain } : {});
    const extraTurn = /自身に追加ターン/.test(text) ? 'self' : /前衛の味方に追加ターン/.test(text) ? 'front' : /味方単体.*追加ターン/.test(text) ? 'ally' : undefined;
    const tokenCost = Number(/^消費トークン[:：](\d+)/.exec(String(e.row.sp ?? '').normalize('NFKC'))?.[1]) || undefined;
    if (/追加ターン中は.*使用回数を消費しない/.test(text)) Object.assign(extra, { extraFreeUse: true });
    if (/追加ターン中は対HP\+(\d+)%/.test(text)) Object.assign(extra, { extraHpSpecial: Number(/追加ターン中は対HP\+(\d+)%/.exec(text)![1]) / 100 });
    if (tokenCost) Object.assign(extra, { tokenCost });
    if (extraTurn) Object.assign(extra, { extraTurn, extraNoChain: /追加ターン中を除く/.test(text) || undefined, extraHalfSp: /追加ターン中は消費SP半減/.test(text) || undefined });
    const hits = byKey.get(`${e.row.character}|${baseSkillName(e.row.name)}`) ?? [];
    if (hits.length) {
      for (const r of hits) {
        if (fx.length) r.effects = fx;
        Object.assign(r, extra);
        if (textTurns !== undefined) r.textTurns = textTurns;
        if (minSp !== undefined) r.minSp = minSp;
        if (usesMax !== undefined) r.usesMax = usesMax;
        if (/追撃でのみ発動可能/.test(text)) r.allowBack = true;
        // 閾値から逆算した推定の消費SPは、資料に消費SPがあれば置き換える
        if (r.spDerived && /^\d/.test(String(e.row.sp ?? '').normalize('NFKC'))) { r.sp = sp; r.spEquiv = sp; r.spDerived = false; }
      }
    } else if (fx.length || shadow || utahimeTurns || epCost || epGain || tokenCost || extraTurn) {
      cat.skills.set(e.row.name, {
        name: e.row.name, weapon: null, element: null, target: null, hits: 0, sp, spEquiv: sp, note: text.slice(0, 60),
        hitWeights: [], user: e.row.character, kind: null, effects: fx, minSp, usesMax, allowBack: /追撃でのみ発動可能/.test(text) || undefined, ...extra,
      });
    }
  }
  // 使用者の分からないスキル(バフ・デバフ専用)は、名前だけで資料の消費SPを探す。資料に同名で消費SPが1通りだけのときに採用する
  const spByBase = new Map<string, { sps: Set<number>; users: Set<string> }>();
  for (const e of entries) {
    if (!isSkillKind(e.row.kind) || !/^\d/.test(String(e.row.sp ?? '').normalize('NFKC'))) continue;
    const k = baseSkillName(e.row.name);
    if (!spByBase.has(k)) spByBase.set(k, { sps: new Set(), users: new Set() });
    spByBase.get(k)!.sps.add(parseSpField(e.row.sp, '').sp);
    spByBase.get(k)!.users.add(e.row.character);
  }
  const key = (s: string) => baseSkillName(s.replace(/【.*?】/g, '')).replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  const skillRows = entries.filter((e) => isSkillKind(e.row.kind) && /^\d/.test(String(e.row.sp ?? '').normalize('NFKC')));
  for (const r of cat.skills.values()) {
    if (!r.spDerived) continue;
    const k = key(r.name);
    const found = skillRows.filter((e) => {
      const n = key(e.row.name);
      return n !== '' && k.startsWith(n) && (k === n || e.row.character.toLowerCase().includes(k.slice(n.length)));
    });
    const sps = new Set(found.map((e) => parseSpField(e.row.sp, '').sp));
    if (sps.size !== 1) continue;
    r.sp = r.spEquiv = [...sps][0];
    r.spDerived = false;
    const users = new Set(found.map((e) => e.row.character));
    if (!r.user && users.size === 1) r.user = [...users][0];
  }
  for (const r of cat.skills.values()) {
    if (!r.spDerived) continue;
    const hit = spByBase.get(baseSkillName(r.name));
    if (hit && hit.sps.size === 1) {
      const sp = [...hit.sps][0];
      r.sp = sp; r.spEquiv = sp; r.spDerived = false;
      if (!r.user && hit.users.size === 1) r.user = [...hit.users][0];
    }
  }
  applyConfirmed(cat);
}
