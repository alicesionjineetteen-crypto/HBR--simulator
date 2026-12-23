import { parseStateText } from './stateRules.ts';
/**
 * アビリティ・スキル効果文の構造化。
 * 「S_A一覧」の効果テキストから、シミュレータが実行できる効果(SP・ODゲージ・攻撃バフなど)を取り出す。
 * ルールにない文は `unparsed` に残り、画面ではテキストのまま表示される(効果は反映されない)。
 */

export type Trigger =
  | 'battleStart' // バトル開始時
  | 'firstBattle' // 初戦開始時
  | 'turnStart' // ターン開始時
  | 'extraStart' // 追加ターン開始時
  | 'actionStart' // 行動開始時(自分がスキルを使うとき)
  | 'odStart' // オーバードライブ開始時 / OD中
  | 'passive' // 常時
  | 'onBreak' // 自身の攻撃で敵をブレイクしたとき
  | 'onKill' // 自身の攻撃で敵を倒したとき
  | 'afterEx' // 自身がEXスキルを使ったあと
  | 'afterSkill' // 指定のスキルを使ったあと(skillName)
  | 'enemyActionStart' // 敵の行動開始時
  | 'cast'; // スキルを使ったとき(スキル本文の効果)

export interface Cond {
  goodMood?: boolean; // やる気が好調以上
  allShimobe?: boolean; // 味方全体がしもべ状態
  dpHalf?: boolean; // DPが50%以上
  epAtLeast?: number;
  utahime?: boolean; // 歌姫の加護状態のとき
  front?: boolean; // 前衛にいるとき
  back?: boolean; // 後衛にいるとき
  od?: boolean; // オーバードライブ中
  chance?: boolean; // 確率で(発動するかは設定で選ぶ)
  spAtLeast?: number; // 自身のSPがN以上
  elementAtLeast?: { element: string; n: number }; // 編成に○属性スタイルがN体以上
  moraleAtLeast?: number; // 自身の士気レベルがN以上
  odBelow?: number; // ODゲージがN%未満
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
  | { t: 'unit'; unit: string } // ○部隊(例: 31E)
  | { t: 'characters'; names: string[] };

/** id: 効果の識別子(出撃ごと◯回の管理用)。limit: 出撃ごとの発動回数の上限 */
export type AbilityEffect = { trigger: Trigger; cond: Cond; ambiguous?: boolean; id?: string; limit?: number; source?: string; skillName?: string } & (
  | { kind: 'sp'; target: SpTarget; amount: number; perEnemy?: boolean; cap?: number } // cap: 上限突破の上限(例: SP30まで)
  | { kind: 'spRegen'; target: SpTarget; amount: number } // 毎ターンのSP回復の上乗せ
  | { kind: 'spCost'; target: SpTarget; amount: number } // スキルの消費SPの軽減(正の数 = 軽減)
  | { kind: 'spCap'; amount: number }
  | { kind: 'od'; amount: number } // ODゲージ(%)
  | { kind: 'odCost'; amount: number } // OD発動時の消費ゲージの軽減(%ポイント)
  | { kind: 'skillAtk'; amount: number; who: 'self' | 'all' | 'front'; element?: string; turns?: number } // 小数(0.3 = +30%)。turns があれば期間限定のバフ
  | { kind: 'critDamage'; amount: number; who: 'self' | 'all' | 'front'; element?: string } // クリティカルダメージの上乗せ(小数)
  | { kind: 'critRate'; amount: number; who: 'self' | 'all' | 'front'; element?: string } // クリティカル率(小数。表示用)
  | { kind: 'destruction'; amount: number; who?: 'self' | 'all' } // 破壊率上昇量(小数)
  | { kind: 'effectBonus'; amount: number; icon: string } // 自身がかける効果の効果量(小数)。elemField は効果値に直接加算
  | { kind: 'combo'; size: 'comboXL' | 'comboL' | 'comboM' | 'comboS'; hits: number } // 連撃の追加ヒット数
  | { kind: 'grantBuff'; icon: string; amount: number; turns: number | null; target: 'self' | 'all' | 'front'; element?: string } // バフを付与(turns=null は永続)
  | { kind: 'morale'; target: SpTarget; levels: number; max?: number } // 士気レベル
  | { kind: 'statAll'; target: SpTarget; amount: number } // 全能力の加算
  | { kind: 'usesBonus'; amount: number } // スキル使用回数の上限+N
  | { kind: 'usesRecover'; amount: number } // スキル使用回数をN回復
  | { kind: 'enemyStatDown'; amount: number; element?: string } // 敵の攻撃ステータスを下げる(敵行動開始時)
  | { kind: 'debuffTurns'; amount: number } // 自身が付与するデバフの有効期間の延長
  | { kind: 'odGainBonus'; amount: number } // 自身のスキルのOD上昇量+N%
  | { kind: 'extraTurn' }
  | { kind: 'ep'; amount: number }
  | { kind: 'epCapOd'; amount: number }
  | { kind: 'extraStart'; sp: number; morale: number; tokens: number; limit: number } // 神獣の鼓動
  | { kind: 'extraSpOthers'; amount: number } // 自身が追加ターン開始時、自身以外の味方のSP+N
  | { kind: 'tokenPer'; amount: number } // 気魄: トークン1つにつきスキル攻撃力&破壊率上昇量
  | { kind: 'survive' } // サバイブストラテジー
  | { kind: 'gear' } // ギアスロット: 他の味方のDP-3%、自身のEP+2
  | { kind: 'shadow'; count: number } // 自身に影分身
  | { kind: 'giveState'; state: 'shimobe' | 'motivation' | 'omen' | 'seal' | 'ouka'; element?: string }
  | { kind: 'moodAtk' } // 好調以上の味方1人につきスキル攻撃力+10%(最大30%)
  | { kind: 'enemyDef'; amount: number } // 敵の防御力を下げる
  | { kind: 'lowSpAtk'; amount: number } // 消費SP8以下のスキルの攻撃力
  | { kind: 'stateSp'; state: 'shimobe' | 'motivation' } // 該当する状態の味方のSP+1
);

/** 判別共用体の各メンバーから、指定のキーを取り除く(Omit は共用体をつぶしてしまうため) */
type DOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export interface ParsedText {
  effects: AbilityEffect[];
  /** 解釈できなかった文(そのまま表示する) */
  unparsed: string[];
}

const ELEM = '火|氷|雷|光|闇';
const ELEM_OR_WEAPON = '火|氷|雷|光|闇|斬|突|打'; // 「突属性」のように武器種を属性と同じ言い方で書く文もある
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
  if (/^敵行動開始時/.test(c)) return 'enemyActionStart';
  if (/^自身がEXスキル使用後/.test(c)) return 'afterEx';
  if (/^スキル【.+?】使用(?:時|後)/.test(c)) return 'afterSkill';
  if (/^行動開始(?:時|前)/.test(c)) return 'actionStart';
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
function parseClause(raw: string, defaultTrigger: Trigger, ctx: Ctx): AbilityEffect[] | null {
  const out = parseClauseInner(raw, defaultTrigger, ctx);
  const lim = /出撃(?:ごとに|中)(\d+)回/.exec(norm(raw));
  if (out && lim) for (const e of out) e.limit = Number(lim[1]);
  return out;
}

/** 文をまたいで引き継ぐ情報(直前の文の対象を、続く「消費SP-1」で使う) */
interface Ctx { lastTarget?: SpTarget }

function parseClauseInner(raw: string, defaultTrigger: Trigger, ctx: Ctx): AbilityEffect[] | null {
  const c = norm(raw);
  if (!c) return [];
  const cond = condOf(c);
  const trigger = triggerOf(c, defaultTrigger);
  const out: AbilityEffect[] = [];
  const push = (e: DOmit<AbilityEffect, 'trigger' | 'cond'> & Partial<Pick<AbilityEffect, 'trigger' | 'cond' | 'ambiguous'>>) =>
    out.push({ trigger, cond, ...e } as AbilityEffect);
  let m: RegExpExecArray | null;

  // ── 追加ルール(上のものほど先に判定する) ──
  const FIELD_AMOUNT: Record<string, number> = { 弱: 0.35, 大: 0.8 };
  const COMBO_SIZE: Record<string, 'comboXL' | 'comboL' | 'comboM' | 'comboS'> = { 特大: 'comboXL', 大: 'comboL', 中: 'comboM', 小: 'comboS' };
  const COMBO_W = { comboXL: 0.5, comboL: 0.25, comboM: 0.12, comboS: 0.06 } as const;
  const P = { trigger: 'passive' as Trigger, cond: {} as Cond };

  // OD発動時の支払い軽減(1レベルあたりN%ポイント)
  if ((m = /オーバードライブ発動時のゲージの消費量が常時-(\d+)%/.exec(c))) { push({ kind: 'odCost', amount: +m[1], ...P }); return out; }

  if ((m = /^バトル開始時、自身に影分身\((\d+)回\)を付与/.exec(c))) { push({ kind: 'shadow', count: +m[1], trigger: 'battleStart' }); return out; }
  if ((m = /自身が歌姫の加護状態のとき、自身の消費SPが-(\d+)/.exec(c))) { push({ kind: 'spCost', target: { t: 'self' }, amount: +m[1], trigger: 'passive', cond: { utahime: true } }); return out; }
  if ((m = /^ターン開始時自身が歌姫の加護状態のとき、前衛のSP\+(\d+)/.exec(c))) { push({ kind: 'sp', target: { t: 'front' }, amount: +m[1], trigger: 'turnStart', cond: { utahime: true } }); return out; }

  if (/^ターン開始時、自身以外の味方全体のDPを3%減少させ、自身のEP\+2/.test(c)) { push({ kind: 'gear', trigger: 'turnStart' }); push({ kind: 'gear', trigger: 'battleStart' }); return out; }
  if ((m = /^(?:バトル|ターン)開始時、自身のEP\+(\d+)/.exec(c))) { push({ kind: 'ep', amount: +m[1] }); return out; }
  if ((m = /^オーバードライブ発動時自身のEP\+(\d+)/.exec(c))) { push({ kind: 'ep', amount: +m[1], trigger: 'odStart' }); return out; }
  if ((m = /OD中は自身のEPの上限が(\d+)になる/.exec(c))) { push({ kind: 'epCapOd', amount: +m[1], ...P }); return out; }
  if ((m = /^行動選択時、自身のEPが(\d+)以上のとき自身のスキル攻撃力\+(\d+)%/.exec(c))) { push({ kind: 'skillAtk', who: 'self', amount: +m[2] / 100, trigger: 'actionStart', cond: { epAtLeast: +m[1] } }); return out; }

  if ((m = /^自身が追加ターン開始時、自身のSP\+(\d+)、士気レベル\+(\d+)、トークン\+(\d+)\(出撃中(\d+)回\)/.exec(c))) { push({ kind: 'extraStart', sp: +m[1], morale: +m[2], tokens: +m[3], limit: +m[4], trigger: 'extraStart' }); return out; }
  if ((m = /^自身が追加ターン開始時、自身のSP\+(\d+)$/.exec(c))) { push({ kind: 'extraStart', sp: +m[1], morale: 0, tokens: 0, limit: 99, trigger: 'extraStart' }); return out; }
  if ((m = /^自身が追加ターン開始時、自身以外の味方のSP\+(\d+)/.exec(c))) { push({ kind: 'extraSpOthers', amount: +m[1], trigger: 'extraStart' }); return out; }
  if ((m = /^行動開始時、自身のトークン1つにつき自身のスキル攻撃時の破壊率上昇量&スキル攻撃力\+(\d+)%/.exec(c))) { push({ kind: 'tokenPer', amount: +m[1] / 100, trigger: 'passive' }); return out; }
  if (/^ターン開始時自身のSPが20以上のとき、自身のSP-3。自身を除く味方全体のSP\+1/.test(c)) { push({ kind: 'survive', trigger: 'turnStart' }); return out; }

  // 上限突破つきのSP上昇
  if ((m = /(?:味方)?全体のSP\+(\d+)\(SP(\d+)まで上限突破可\)/.exec(c))) { push({ kind: 'sp', target: { t: 'all' }, amount: +m[1], cap: +m[2] }); return out; }
  if ((m = /自身以外の味方のSP\+(\d+)\(SP(\d+)まで上限突破可\)/.exec(c))) { push({ kind: 'sp', target: { t: 'others' }, amount: +m[1], cap: +m[2] }); return out; }

  // 消費SPの軽減 / 部隊・キャラ指定の全能力
  if ((m = /味方全体の消費SPを常時-(\d+)/.exec(c))) { push({ kind: 'spCost', target: { t: 'all' }, amount: +m[1], ...P }); return out; }
  if ((m = new RegExp(`(?:味方全体の)?(${ELEM})属性スタイルの消費SP(?:が常時)?-(\\d+)`).exec(c)) && !/いると|状態|ターン開始時/.test(c)) {
    push({ kind: 'spCost', target: { t: 'element', element: m[1], scope: 'all' }, amount: +m[2], ...P });
    return out;
  }
  if ((m = /^消費SP-(\d+)$/.exec(c)) && ctx.lastTarget) { push({ kind: 'spCost', target: ctx.lastTarget, amount: +m[1], ...P }); return out; }
  if ((m = /^(\d+[A-Z])の隊員の全能力が常時\+(\d+)/.exec(c))) {
    ctx.lastTarget = { t: 'unit', unit: m[1] };
    push({ kind: 'statAll', target: ctx.lastTarget, amount: +m[2], ...P });
    return out;
  }
  const names = /^(.+?)の全能力が常時\+(\d+)$/.exec(raw.normalize('NFKC').trim());
  if (names && !/数に応じて/.test(c)) {
    ctx.lastTarget = { t: 'characters', names: names[1].split(/[,、\s]+/).filter(Boolean) };
    push({ kind: 'statAll', target: ctx.lastTarget, amount: +names[2], ...P });
    return out;
  }

  // クリティカル
  if ((m = new RegExp(`味方全体の(${ELEM})属性スタイルのクリティカルダメージを常時\\+(\\d+)%`).exec(c)) || (m = new RegExp(`^(${ELEM})属性スタイルのクリティカルダメージ\\+(\\d+)%`).exec(c))) {
    push({ kind: 'critDamage', who: 'all', element: m[1], amount: +m[2] / 100, ...P });
    return out;
  }
  if ((m = new RegExp(`行動開始時に前衛にいると前衛の(${ELEM})属性の?クリティカルダメージ\\+(\\d+)%`).exec(c))) {
    push({ kind: 'critDamage', who: 'front', element: m[1], amount: +m[2] / 100, trigger: 'actionStart', cond: { front: true } });
    return out;
  }
  if ((m = /行動開始時前衛にいると、自身のクリティカルダメージ\+(\d+)%/.exec(c))) { push({ kind: 'critDamage', who: 'self', amount: +m[1] / 100, trigger: 'actionStart', cond: { front: true } }); return out; }
  if ((m = /味方全体のクリティカル率を常時\+(\d+)%/.exec(c))) { push({ kind: 'critRate', who: 'all', amount: +m[1] / 100, ...P }); return out; }
  if ((m = new RegExp(`行動開始時に前衛にいると前衛の(${ELEM})属性クリティカル率\\+(\\d+)%`).exec(c))) {
    push({ kind: 'critRate', who: 'front', element: m[1], amount: +m[2] / 100, trigger: 'actionStart', cond: { front: true } });
    return out;
  }
  if ((m = /^バトル開始時、?前衛にいると自身のクリティカル率\+(\d+)%\((\d+)ターン\)/.exec(c))) {
    push({ kind: 'grantBuff', icon: 'critRate', amount: +m[1] / 100, turns: +m[2], target: 'self', trigger: 'battleStart', cond: { front: true } });
    return out;
  }

  // スキル攻撃力(行動開始時・条件つき)
  if ((m = /^行動開始時、味方全体のスキル攻撃力\+(\d+)%/.exec(c))) { push({ kind: 'skillAtk', who: 'all', amount: +m[1] / 100, trigger: 'actionStart', cond: {} }); return out; }
  if ((m = /^行動開始時、前衛にいるとチームのスキル攻撃力\+(\d+)%/.exec(c))) { push({ kind: 'skillAtk', who: 'all', amount: +m[1] / 100, trigger: 'actionStart', cond: { front: true } }); return out; }
  if ((m = new RegExp(`^行動開始(?:時|前)に?前衛にいると前衛の(${ELEM_OR_WEAPON})属性の?スキル攻撃力\\+(\\d+)%`).exec(c))) {
    push({ kind: 'skillAtk', who: 'front', element: m[1], amount: +m[2] / 100, trigger: 'actionStart', cond: { front: true } });
    return out;
  }
  if ((m = /^行動開始時に?前衛にいると(確率で)?スキル攻撃力\+(\d+)%/.exec(c))) {
    push({ kind: 'skillAtk', who: 'self', amount: +m[2] / 100, trigger: 'actionStart', cond: { front: true, ...(m[1] ? { chance: true } : {}) } });
    return out;
  }
  if ((m = /^SP(\d+)以上の時攻撃力\+(\d+)%/.exec(c))) { push({ kind: 'skillAtk', who: 'self', amount: +m[2] / 100, trigger: 'passive', cond: { spAtLeast: +m[1] } }); return out; }
  if ((m = new RegExp(`^バトル開始時、(${ELEM})属性スタイルが(\\d+)体以上のとき、味方全体の(${ELEM})属性スキル攻撃力\\+(\\d+)%`).exec(c))) {
    push({ kind: 'skillAtk', who: 'all', element: m[3], amount: +m[4] / 100, trigger: 'passive', cond: { elementAtLeast: { element: m[1], n: +m[2] } } });
    return out;
  }
  if ((m = new RegExp(`^(${ELEM})属性スタイルが(\\d+)体以上のとき、自身がかけるスキル攻撃力アップの効果量\\+(\\d+)%`).exec(c))) {
    push({ kind: 'effectBonus', icon: 'skillAtk', amount: +m[3] / 100, trigger: 'passive', cond: { elementAtLeast: { element: m[1], n: +m[2] } } });
    return out;
  }
  if ((m = /味方全体のスキル攻撃時の破壊率上昇量を常時\+(\d+)%/.exec(c))) { push({ kind: 'destruction', who: 'all', amount: +m[1] / 100, ...P }); return out; }

  // 連撃数・フィールド・士気
  if ((m = /連撃数\((特大|大|中|小)ダメージ\)を(?:常時)?\+?(\d+)(?:回上げる)?/.exec(c))) {
    const size = COMBO_SIZE[m[1]];
    if (/^バトル開始時/.test(c)) push({ kind: 'grantBuff', icon: size, amount: +m[2] * COMBO_W[size], turns: null, target: 'self', trigger: 'battleStart', cond: { front: true } });
    else push({ kind: 'combo', size, hits: +m[2], ...P });
    return out;
  }
  if ((m = new RegExp(`^バトル開始時、(${ELEM})属性強化フィールド(?:\\((弱|大)\\))?を展開\\(永続\\)`).exec(c))) {
    push({ kind: 'grantBuff', icon: 'elemField', element: m[1], amount: FIELD_AMOUNT[m[2]] ?? 0.65, turns: null, target: 'all', trigger: 'battleStart', cond: {} });
    return out;
  }
  if ((m = /自身が展開する属性強化フィールドの効果\+(\d+)%/.exec(c))) { push({ kind: 'effectBonus', icon: 'elemField', amount: +m[1] / 100, ...P }); return out; }
  if ((m = /^行動開始時自身の士気レベルが(\d+)以上のとき、自身が展開するフィールドの効果量\+(\d+)%/.exec(c))) {
    push({ kind: 'effectBonus', icon: 'elemField', amount: +m[2] / 100, trigger: 'actionStart', cond: { moraleAtLeast: +m[1] } });
    return out;
  }
  if ((m = /自身の攻撃で敵を倒したとき(?:、)?敵(\d+)体につき、?前衛の士気レベルを(\d+)上昇\(最大レベル(\d+)\)/.exec(c))) { push({ kind: 'morale', target: { t: 'front' }, levels: +m[2], max: +m[3] }); return out; }
  if ((m = /自身の攻撃で敵を倒したとき、自身の士気レベルを上昇/.exec(c))) { push({ kind: 'morale', target: { t: 'self' }, levels: 1, ambiguous: true }); return out; }
  if ((m = /^スキル【(.+?)】使用時、自身の士気レベルを(\d+)上昇/.exec(c))) { push({ kind: 'morale', target: { t: 'self' }, levels: +m[2], skillName: m[1] }); return out; }
  if ((m = new RegExp(`自身がEXスキル使用後、(${ELEM})属性スタイルの士気レベルを(\\d+)上昇\\(最大レベル(\\d+)\\)`).exec(c))) {
    push({ kind: 'morale', target: { t: 'element', element: m[1], scope: 'all' }, levels: +m[2], max: +m[3] });
    return out;
  }
  if ((m = /^初戦開始時、味方全体の士気レベルを(\d+)上昇/.exec(c))) { push({ kind: 'morale', target: { t: 'all' }, levels: +m[1] }); return out; }

  // スキル使用回数・敵への効果・その他
  if ((m = /味方全体のスキル使用回数上限\+(\d+)/.exec(c))) { push({ kind: 'usesBonus', amount: +m[1], ...P }); return out; }
  if ((m = /自身の攻撃で敵を倒したとき、自身のスキル回数を(\d+)回復/.exec(c))) { push({ kind: 'usesRecover', amount: +m[1] }); return out; }
  if ((m = new RegExp(`^敵行動開始時、(${ELEM})属性弱点の敵の攻撃ステータスを(\\d+)下げる`).exec(c))) { push({ kind: 'enemyStatDown', element: m[1], amount: +m[2] }); return out; }
  if ((m = /自身が敵に付与するデバフスキルの有効期間を(\d+)ターン延長/.exec(c))) { push({ kind: 'debuffTurns', amount: +m[1], ...P }); return out; }
  if ((m = new RegExp(`自身の攻撃で敵をブレイクしたとき、全体に(${ELEM})属性スキル攻撃力(\\d+)%アップ\\((\\d+)ターン\\)を付与`).exec(c))) {
    push({ kind: 'grantBuff', icon: 'elemAtk', element: m[1], amount: +m[2] / 100, turns: +m[3], target: 'all' });
    return out;
  }
  if ((m = /^自身のODゲージ上昇量\+(\d+)%/.exec(c))) { push({ kind: 'odGainBonus', amount: +m[1], ...P }); return out; }
  if ((m = /^前衛時、全体クリ率\+(\d+)%/.exec(c))) { push({ kind: 'critRate', who: 'all', amount: +m[1] / 100, trigger: 'passive', cond: { front: true } }); return out; }
  if ((m = /^バトル開始時、(\d+[A-Z])の隊員のSP\+(\d+)/.exec(c))) { push({ kind: 'sp', target: { t: 'unit', unit: m[1] }, amount: +m[2] }); return out; }
  if ((m = /^ターン開始時にODゲージが(\d+)%未満のとき、ODゲージ\+(\d+)%/.exec(c))) { push({ kind: 'od', amount: +m[2], trigger: 'turnStart', cond: { odBelow: +m[1] } }); return out; }
  if ((m = /自身の連撃数アップ|自身に連撃数アップ/.exec(c))) return null;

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
  if ((m = /^(?:バトル|ターン|初戦)開始時[、,]?(?:前衛にいると)?[、,]?(?:自身の)?スキル攻撃力\+(\d+)%\((\d+)ターン\)/.exec(c))) {
    push({ kind: 'skillAtk', who: 'self', amount: +m[1] / 100, turns: +m[2] });
    return out;
  }
  if ((m = new RegExp(`自身の(?:(${ELEM})属性の)?スキル攻撃力\\+(\\d+)%`).exec(c))) {
    push({ kind: 'skillAtk', who: 'self', element: m[1], amount: +m[2] / 100, trigger: trigger === 'passive' ? 'passive' : 'actionStart' });
    return out;
  }
  if ((m = /^スキル攻撃力\+(\d+)%$/.exec(c))) { push({ kind: 'skillAtk', who: 'self', amount: +m[1] / 100, trigger: 'passive', cond: {} }); return out; }

  // ── 破壊率・効果量 ──
  if ((m = /(?:自身の)?スキル攻撃時の破壊率上昇(?:量|値)\+(\d+)%/.exec(c))) { push({ kind: 'destruction', amount: +m[1] / 100, trigger: trigger === 'passive' ? 'passive' : 'actionStart' }); return out; }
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
  // 文をまたぐ効果は、分割する前に全文で判定する
  if (/^ターン開始時自身のSPが20以上のとき、自身のSP-3。自身を除く味方全体のSP\+1/.test(text.trim())) {
    return { effects: [{ kind: 'survive', trigger: 'turnStart', cond: {} } as AbilityEffect], unparsed: [] };
  }
  const stateFx = parseStateText(text);
  if (stateFx) return { effects: stateFx, unparsed: [] };
  const ctx: Ctx = {};
  const clauses = text.split(/[。]|(?<=[^\d])、さらに/).map((s) => s.trim()).filter(Boolean);
  for (const cl of clauses) {
    const r = parseClause(cl, defaultTrigger, ctx);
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
