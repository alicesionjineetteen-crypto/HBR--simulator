/**
 * アビリティ・スキル効果文の構造化。
 * 「S_A一覧」の効果テキストから、シミュレータが実行できる効果(SP・ODゲージ・攻撃バフなど)を取り出す。
 * ルールにない文は `unparsed` に残り、画面ではテキストのまま表示される(効果は反映されない)。
 */

export type Trigger =
  | 'battleStart' // バトル開始時
  | 'firstBattle' // 初戦開始時
  | 'turnStart' // ターン開始時
  | 'actionStart' // 行動開始時(自分がスキルを使うとき)
  | 'odStart' // オーバードライブ開始時 / OD中
  | 'passive' // 常時
  | 'onBreak' // 自身の攻撃で敵をブレイクしたとき
  | 'onKill' // 自身の攻撃で敵を倒したとき
  | 'cast'; // スキルを使ったとき(スキル本文の効果)

export interface Cond {
  front?: boolean; // 前衛にいるとき
  back?: boolean; // 後衛にいるとき
  od?: boolean; // オーバードライブ中
  chance?: boolean; // 確率で(発動するかは設定で選ぶ)
  spAtLeast?: number; // 自身のSPがN以上
}

export type SpTarget =
  | { t: 'self' }
  | { t: 'all' } // 味方全体
  | { t: 'others' } // 自身以外の味方全体
  | { t: 'front' }
  | { t: 'back' }
  | { t: 'single' } // 味方単体(行動時に選ぶ)
  | { t: 'singleOther' } // 自身以外の味方単体
  | { t: 'element'; element: string; scope: 'front' | 'all' | 'others' }
  | { t: 'characters'; names: string[] };

/** id: 効果の識別子(出撃ごと◯回の管理用)。limit: 出撃ごとの発動回数の上限 */
export type AbilityEffect = { trigger: Trigger; cond: Cond; ambiguous?: boolean; id?: string; limit?: number; source?: string } & (
  | { kind: 'sp'; target: SpTarget; amount: number; perEnemy?: boolean }
  | { kind: 'spRegen'; target: SpTarget; amount: number } // 毎ターンのSP回復の上乗せ
  | { kind: 'spCap'; amount: number }
  | { kind: 'od'; amount: number } // ODゲージ(%)
  | { kind: 'skillAtk'; amount: number; who: 'self' | 'all'; element?: string; turns?: number } // 小数(0.3 = +30%)。turns があれば期間限定のバフ
  | { kind: 'destruction'; amount: number } // 破壊率上昇量(小数)
  | { kind: 'effectBonus'; amount: number; icon: string } // 自身がかける効果の効果量(小数)
  | { kind: 'extraTurn' }
);

/** 判別共用体の各メンバーから、指定のキーを取り除く(Omit は共用体をつぶしてしまうため) */
type DOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export interface ParsedText {
  effects: AbilityEffect[];
  /** 解釈できなかった文(そのまま表示する) */
  unparsed: string[];
}

const ELEM = '火|氷|雷|光|闇';
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');

function condOf(c: string): Cond {
  const cond: Cond = {};
  if (/前衛にいると|前衛にいる場合|前衛時|前衛かつ|前衛&|前衛＆/.test(c)) cond.front = true;
  if (/後衛時/.test(c)) cond.back = true;
  if (/オーバードライブ中|OD中/.test(c)) cond.od = true;
  if (/確率で/.test(c)) cond.chance = true;
  const sp = /SP(\d+)以上のとき/.exec(c);
  if (sp) cond.spAtLeast = Number(sp[1]);
  return cond;
}

function triggerOf(c: string, fallback: Trigger): Trigger {
  if (/^初戦開始時/.test(c)) return 'firstBattle';
  if (/^バトル開始時/.test(c)) return 'battleStart';
  if (/^ターン開始時/.test(c)) return 'turnStart';
  if (/^行動開始時/.test(c)) return 'actionStart';
  if (/^オーバードライブ(開始時|中)/.test(c)) return 'odStart';
  if (/自身の攻撃で敵をブレイクしたとき/.test(c)) return 'onBreak';
  if (/自身の攻撃で敵を倒したとき/.test(c)) return 'onKill';
  return fallback;
}

const DEBUFF_ICON: Record<string, string> = {
  防御力ダウン: 'defDown',
  属性防御力ダウン: 'elemDefDown',
  脆弱: 'weak',
};

/** 1文を解釈して効果を返す。解釈できなければ null */
function parseClause(raw: string, defaultTrigger: Trigger): AbilityEffect[] | null {
  const out = parseClauseInner(raw, defaultTrigger);
  const lim = /出撃(?:ごとに|中)(\d+)回/.exec(norm(raw));
  if (out && lim) for (const e of out) e.limit = Number(lim[1]);
  return out;
}

function parseClauseInner(raw: string, defaultTrigger: Trigger): AbilityEffect[] | null {
  const c = norm(raw);
  if (!c) return [];
  const cond = condOf(c);
  const trigger = triggerOf(c, defaultTrigger);
  const out: AbilityEffect[] = [];
  const push = (e: DOmit<AbilityEffect, 'trigger' | 'cond'> & Partial<Pick<AbilityEffect, 'trigger' | 'cond' | 'ambiguous'>>) =>
    out.push({ trigger, cond, ...e } as AbilityEffect);
  let m: RegExpExecArray | null;

  // ── SP ──
  if ((m = /SPの上限が(\d+)になる/.exec(c))) { push({ kind: 'spCap', amount: +m[1], trigger: 'passive' }); return out; }
  if ((m = /前衛時、毎ターンSP\+(\d+)/.exec(c))) { push({ kind: 'spRegen', target: { t: 'self' }, amount: +m[1], trigger: 'turnStart', cond: { front: true } }); return out; }
  if ((m = /後衛のSPを毎ターン\+(\d+)/.exec(c))) {
    push({ kind: 'spRegen', target: { t: 'back' }, amount: +m[1], trigger: 'turnStart', cond: {}, ambiguous: true });
    return out;
  }
  if ((m = /自身と(.+?)のSP\+(\d+)/.exec(c))) {
    push({ kind: 'sp', target: { t: 'self' }, amount: +m[2] });
    push({ kind: 'sp', target: { t: 'characters', names: m[1].split(/[、,]/) }, amount: +m[2] });
    return out;
  }
  if ((m = new RegExp(`(前衛|味方全体)の(${ELEM})属性スタイルのSP\\+(\\d+)`).exec(c))) {
    push({ kind: 'sp', target: { t: 'element', element: m[2], scope: m[1] === '前衛' ? 'front' : 'all' }, amount: +m[3] });
    return out;
  }
  if ((m = /味方全体のSP\+(\d+)/.exec(c)) && !/状態|アクティブスキル/.test(c)) { push({ kind: 'sp', target: { t: 'all' }, amount: +m[1] }); return out; }
  if ((m = /前衛のSP(?:が|\+)(\d+)(?:上昇)?/.exec(c)) && !/状態/.test(c)) { push({ kind: 'sp', target: { t: 'front' }, amount: +m[1] }); return out; }
  if ((m = /自身以外の味方のSP(?:と[^を]+)?を(\d+)上昇/.exec(c))) { push({ kind: 'sp', target: { t: 'others' }, amount: +m[1] }); return out; }
  if ((m = /自身のSPが(\d+)上昇/.exec(c)) && !/アクティブスキルによって/.test(c)) { push({ kind: 'sp', target: { t: 'self' }, amount: +m[1] }); return out; }
  if ((m = /敵(\d+)体につき(自身|味方全体)のSP\+(\d+)/.exec(c))) {
    push({ kind: 'sp', target: { t: m[2] === '自身' ? 'self' : 'all' }, amount: +m[3], perEnemy: true });
    return out;
  }
  if ((m = /自身のSP\+(\d+)/.exec(c)) && !/アクティブスキルによって/.test(c)) { push({ kind: 'sp', target: { t: 'self' }, amount: +m[1] }); return out; }

  // ── OD ゲージ ──
  if ((m = /オーバードライブゲージ\+(\d+)%/.exec(c)) && !/ダメージ|上昇量/.test(c)) { push({ kind: 'od', amount: +m[1] }); return out; }

  // ── スキル攻撃力(自分・味方全体) ──
  if ((m = new RegExp(`味方全体の(?:(${ELEM})属性(?:スタイルの)?)?スキル攻撃力を常時\\+(\\d+)%`).exec(c))) {
    push({ kind: 'skillAtk', who: 'all', element: m[1], amount: +m[2] / 100, trigger: 'passive', cond: {} });
    return out;
  }
  if ((m = /^オーバードライブ(?:中|開始時)[、,]?(?:前衛にいると)?(?:自身の)?スキル攻撃力\+(\d+)%/.exec(c))) {
    push({ kind: 'skillAtk', who: 'self', amount: +m[1] / 100, trigger: 'passive', cond: { od: true, ...(cond.front ? { front: true } : {}) } });
    return out;
  }
  if ((m = /^(?:バトル|ターン|初戦)開始時[、,]?(?:前衛にいると)?(?:自身の)?スキル攻撃力\+(\d+)%\((\d+)ターン\)/.exec(c))) {
    push({ kind: 'skillAtk', who: 'self', amount: +m[1] / 100, turns: +m[2] });
    return out;
  }
  if ((m = new RegExp(`自身の(?:(${ELEM})属性の)?スキル攻撃力\\+(\\d+)%`).exec(c))) {
    push({ kind: 'skillAtk', who: 'self', element: m[1], amount: +m[2] / 100, trigger: trigger === 'passive' ? 'passive' : 'actionStart' });
    return out;
  }
  if ((m = /^スキル攻撃力\+(\d+)%$/.exec(c))) { push({ kind: 'skillAtk', who: 'self', amount: +m[1] / 100, trigger: 'passive', cond: {} }); return out; }

  // ── 破壊率・効果量 ──
  if ((m = /(?:自身の)?スキル攻撃時の破壊率上昇量\+(\d+)%/.exec(c))) { push({ kind: 'destruction', amount: +m[1] / 100, trigger: trigger === 'passive' ? 'passive' : 'actionStart' }); return out; }
  if ((m = /自身がかける(防御力ダウン|属性防御力ダウン|脆弱)の効果量\+(\d+)%/.exec(c))) {
    push({ kind: 'effectBonus', icon: DEBUFF_ICON[m[1]], amount: +m[2] / 100, trigger: trigger === 'passive' ? 'passive' : 'actionStart' });
    return out;
  }
  if ((m = /自身がかけたスキル攻撃力アップの効果量\+(\d+)%/.exec(c))) { push({ kind: 'effectBonus', icon: 'skillAtk', amount: +m[1] / 100, trigger: 'passive', cond: {} }); return out; }

  // ── スキル本文の効果(SP上昇・OD上昇・追加ターン) ──
  if (defaultTrigger === 'cast') {
    const n0 = out.length;
    if ((m = new RegExp(`自身以外の(${ELEM})属性スタイルのSPが(\\d+)上昇`).exec(c))) push({ kind: 'sp', target: { t: 'element', element: m[1], scope: 'others' }, amount: +m[2] });
    else if ((m = /(?:SPを|SPが)(\d+)上昇/.exec(c)) || (m = /SP\+(\d+)/.exec(c))) {
      const t: SpTarget =
        /味方全体のSP/.test(c) || /全体のSP/.test(c) ? { t: 'all' }
        : /自身以外の味方全体|自身以外のSP/.test(c) ? { t: 'others' }
        : /前衛のSP/.test(c) ? { t: 'front' }
        : /後衛のSP/.test(c) ? { t: 'back' }
        : /自身以外の味方単体/.test(c) ? { t: 'singleOther' }
        : /味方単体/.test(c) ? { t: 'single' }
        : { t: 'self' };
      push({ kind: 'sp', target: t, amount: +m[1] });
    }
    if ((m = /(?:オーバードライブゲージ|ODゲージ)(?:を|が)?\+?(\d+)%(?!消費)(?:上昇)?/.exec(c)) && !/消費して|消費し、|消費-/.test(c)) push({ kind: 'od', amount: +m[1] });
    if ((m = /確率でSP\(\+(\d+)\)を回復/.exec(c))) push({ kind: 'sp', target: { t: 'self' }, amount: +m[1], cond: { chance: true } });
    else if (/確率でSP(?:を)?回復/.test(c)) push({ kind: 'sp', target: { t: 'self' }, amount: 3, cond: { chance: true }, ambiguous: true });
    else if ((m = /SPを(\d+)回復/.exec(c))) push({ kind: 'sp', target: { t: 'self' }, amount: +m[1] });
    if (/追加ターン/.test(c) && !/追加ターン中/.test(c.replace(/追加ターン\(/, ''))) push({ kind: 'extraTurn' });
    if (out.length > n0) return out;
  }
  return null;
}

/** 効果テキスト全体を解釈する。defaultTrigger: アビリティは 'passive'、スキル本文は 'cast' */
export function parseEffectText(text: string, defaultTrigger: Trigger = 'passive'): ParsedText {
  const effects: AbilityEffect[] = [];
  const unparsed: string[] = [];
  const clauses = text.split(/[。]|(?<=[^\d])、さらに/).map((s) => s.trim()).filter(Boolean);
  for (const cl of clauses) {
    const r = parseClause(cl, defaultTrigger);
    if (r === null) unparsed.push(cl);
    else effects.push(...r);
  }
  return { effects, unparsed };
}

// ───────────────────────── データ ─────────────────────────

export interface SaRow {
  unit: string;
  character: string;
  rarity: string; // SS / S / A / レゾナンス / マスター
  role: string;
  style: string;
  kind: string; // EXスキル / 初期アビリティ / 3凸アビリティ / ...
  name: string;
  sp: string | number | null;
  text: string;
}

export interface AbilityEntry {
  row: SaRow;
  /** アビリティは必要な凸数(初期=0)。スキルは null */
  unlock: number | null;
  isAbility: boolean;
  isSkill: boolean;
  parsed: ParsedText;
}

/** 「N凸アビリティ」「初期アビリティ」から必要な凸数を取り出す */
export function unlockOf(kind: string): number | null {
  if (/^初期アビリティ|^固有アビリティ|^ロールアビリティ|^共鳴アビリティ/.test(kind)) return 0;
  const m = /^(\d+)凸アビリティ/.exec(kind);
  return m ? Number(m[1]) : null;
}

export const isAbilityKind = (k: string) => /アビリティ|^パッシブスキル/.test(k);
export const isSkillKind = (k: string) => /^(EXスキル|専用スキル|汎用スキル|初期スキル|アクティブスキル)/.test(k);

/** マスタースキルはパッシブ(条件つき自動効果)とアクティブ(使うと発動)の両方があるので、解釈できた方を採る */
function parseEntry(row: SaRow): ParsedText {
  if (isSkillKind(row.kind)) return parseEffectText(row.text, 'cast');
  const p = parseEffectText(row.text, 'passive');
  if (row.kind !== 'マスタースキル' || !p.unparsed.length) return p;
  const c = parseEffectText(row.text, 'cast');
  return c.effects.length > p.effects.length ? c : p;
}

export function buildEntries(rows: SaRow[]): AbilityEntry[] {
  return rows.map((row) => {
    const ability = isAbilityKind(row.kind) || row.kind === 'マスタースキル';
    return {
      row,
      unlock: unlockOf(row.kind),
      isAbility: ability,
      isSkill: isSkillKind(row.kind),
      parsed: parseEntry(row),
    };
  });
}

/** スキル名の末尾の付帯表記( 「(宝珠あり)」「[初回]」「+」など)を落として照合用の名前にする */
export const baseSkillName = (n: string) => n.normalize('NFKC').replace(/[(\[].*?[)\]]/g, '').replace(/\++$/, '').trim();

/** 解釈できた割合(件数ベース) */
export function coverage(entries: AbilityEntry[]): { total: number; full: number; partial: number; none: number } {
  let full = 0, partial = 0, none = 0;
  for (const e of entries) {
    const p = e.parsed;
    if (p.effects.length && !p.unparsed.length) full++;
    else if (p.effects.length) partial++;
    else none++;
  }
  return { total: entries.length, full, partial, none };
}


/** 画面・照合用: 括弧や記号を除いた「スタイル名の鍵」。同じスタイルの表記ゆれ(「,」「or」など)を吸収する */
export const styleKey = (s: string) =>
  s.normalize('NFKC').replace(/^(SS|S|A)\s*/, '').toLowerCase().replace(/\bor\b/g, '').replace(/[^\p{L}\p{N}]/gu, '');

/**
 * あるスタイル(と、そのキャラのマスタースキル)で有効なアビリティ効果を集める。
 * limitBreak: 開放している凸数(初期=0。10凸まで)。
 */
export function activeEffects(entries: AbilityEntry[], limitBreak: number): AbilityEffect[] {
  const out: AbilityEffect[] = [];
  for (const e of entries) {
    if (!e.isAbility || e.unlock === null && !/^パッシブスキル|^マスタースキル/.test(e.row.kind)) continue;
    if (e.unlock !== null && e.unlock > limitBreak) continue;
    e.parsed.effects.forEach((fx, i) => {
      if (fx.trigger === 'cast') return; // 使うと発動する効果(マスターのアクティブ)はスキルとして扱う
      out.push({ ...fx, id: `${e.row.character}/${e.row.style}/${e.row.name}#${i}`, source: e.row.name });
    });
  }
  return out;
}
