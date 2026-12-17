import { BASE_SP_CAP, createMember } from './engine/battle.ts';
import { activeEffects } from './engine/abilities.ts';
import type { BattleState, Member } from './engine/battle.ts';
import { characterOd, characterUnit, masterEntries, styleById, styleEntries, stylesOf } from './data/index.ts';
import { RING_BONUS } from './engine/engine.ts';
import { DEFAULT_SETTING, settingFor } from './settings.ts';
import type { SettingsMap, StyleSetting } from './settings.ts';

/** スタイル設定をキャラに反映する。HPとDPが満タンだった場合は新しい最大値に合わせる */
export function applySetting(m: Member, s: StyleSetting): void {
  const hpFull = m.hp >= m.maxHp;
  const dpFull = m.dp >= m.maxDp;
  const e = s.equipment;
  // 能力値・HP・DPは「スタイルの値 + 装備の補正」が実際の値
  m.stats = {
    power: s.stats.power + e.statBonus.power, dex: s.stats.dex + e.statBonus.dex, vit: s.stats.vit + e.statBonus.vit,
    spi: s.stats.spi + e.statBonus.spi, int: s.stats.int + e.statBonus.int, luck: s.stats.luck + e.statBonus.luck,
  };
  const maxHp = s.hp + e.hpBonus;
  const maxDp = s.dp + e.dpBonus;
  m.maxHp = maxHp;
  m.maxDp = maxDp;
  m.hp = hpFull ? maxHp : Math.min(m.hp, maxHp);
  m.dp = dpFull ? maxDp : Math.min(m.dp, maxDp);
  m.equipment = {
    ringPct: e.ring >= 0 ? RING_BONUS[Math.min(4, e.ring)] : 0,
    otherAtk: e.otherAtk / 100,
    destructionBuff: e.chainDestruction / 100,
    piercing: { type: e.piercingType, rate: e.piercingType === 'none' ? 0 : e.piercingRate },
  };
  m.passiveAtk = s.passiveAtk / 100;
  m.destructionBonus = s.destructionBonus / 100;
  m.spRegenBonus = s.spRegenBonus;
  // アビリティ: スタイルの(開放した凸数までの)アビリティ + キャラのマスタースキル
  m.unit = m.character ? characterUnit[m.character] ?? null : null;
  m.element = (m.styleId ? styleById.get(m.styleId)?.element : null) ?? null;
  m.abilities = activeEffects([...styleEntries(m.styleId), ...masterEntries(m.character)], s.limitBreak);
  m.spCap = Math.max(BASE_SP_CAP, ...m.abilities.flatMap((fx) => (fx.kind === 'spCap' ? [fx.amount] : [])));
  // OD増加パッシブ: 設定値 + キャラ固有(瑞原あいな=自己+5%、室伏理沙=全体+20%)
  const od = m.character ? characterOd[m.character] : undefined;
  m.odSelfPct = s.odSelfPct + (od?.scope === 'self' ? od.pct : 0);
  m.odAllPct = s.odAllPct + (od?.scope === 'all' ? od.pct : 0);
}

export function setStyle(m: Member, styleId: string | null, settings: SettingsMap): void {
  m.styleId = styleId;
  applySetting(m, settingFor(settings, styleId));
}

/** キャラを選んだとき。そのキャラの最初のスタイルを入れる */
export function setCharacter(m: Member, character: string | null, settings: SettingsMap, fallbackName: string): void {
  m.character = character;
  m.name = character ?? fallbackName;
  const first = character ? stylesOf(character)[0] : undefined;
  setStyle(m, first?.id ?? null, settings);
}

/** 設定画面の変更を、編成中のキャラに反映する */
export function syncSettings(s: BattleState, settings: SettingsMap): BattleState {
  const next = { ...s, members: s.members.map((m) => ({ ...m, pool: m.pool })) };
  for (const m of next.members) if (m.styleId && styleById.has(m.styleId)) applySetting(m, settingFor(settings, m.styleId));
  return next;
}

export function blankMember(id: string, name: string): Member {
  return createMember({ id, name, stats: { ...DEFAULT_SETTING.stats } });
}
