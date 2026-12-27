/**
 * スタイルごとの能力設定と、仮想敵の保存。ブラウザの localStorage に保存する
 * (GitHub Pages上では端末・ブラウザごと。バックアップ用に書き出し/読み込みを用意)。
 * 将来の装備は StyleSetting に項目を足す形で拡張する。
 */
import type { Stats } from './engine/battle.ts';
import type { PiercingType } from './engine/engine.ts';

/** 装備の入力値。ring は 属性リングの +N(0〜4)、-1 でリングなし */
export interface EquipmentSetting {
  ring: number;
  piercingType: PiercingType;
  /** ピアスの値(%)。15 / 12 / 10 など */
  piercingRate: number;
  /** その他アクセサリ(チェーン等)の攻撃バフ(%) */
  otherAtk: number;
  /** チェーン等の装備による破壊率バフ(%) */
  chainDestruction: number;
  /** 装備による能力値・HP・DPの加算(平らな値) */
  statBonus: Stats;
  hpBonus: number;
  dpBonus: number;
}

export const DEFAULT_EQUIPMENT: EquipmentSetting = {
  ring: -1,
  piercingType: 'none',
  piercingRate: 15,
  otherAtk: 0,
  chainDestruction: 0,
  statBonus: { power: 0, dex: 0, vit: 0, spi: 0, int: 0, luck: 0 },
  hpBonus: 0,
  dpBonus: 0,
};

export interface StyleSetting {
  stats: Stats;
  hp: number;
  dp: number;
  /** 攻撃バフ枠に直接加算する値(%)。アビリティ・アクセサリなど */
  passiveAtk: number;
  /** 破壊率バフ(%) */
  destructionBonus: number;
  /** ターン開始時のSP回復の上乗せ */
  spRegenBonus: number;
  /** OD増加パッシブ(%)。自己=自分のスキルのみ / 全体=前衛全員のスキル。キャラ固有の分は自動で加わる */
  odSelfPct: number;
  odAllPct: number;
  /** 開放している凸数(0〜10)。この凸数までのアビリティが有効になる */
  limitBreak: number;
  equipment: EquipmentSetting;
}

export const DEFAULT_SETTING: StyleSetting = {
  stats: { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 },
  hp: 10000,
  dp: 10000,
  passiveAtk: 0,
  destructionBonus: 0,
  spRegenBonus: 0,
  odSelfPct: 0,
  odAllPct: 0,
  limitBreak: 10,
  equipment: DEFAULT_EQUIPMENT,
};

/** 限界突破の上限。SS・SSレゾナンスは4、それ以外は10 */
export const maxBreak = (rarity: string) => (rarity.startsWith('SS') ? 4 : 10);

export type SettingsMap = Record<string, StyleSetting>;

const KEY = 'hbr-style-settings-v1';
const ENEMY_KEY = 'hbr-custom-enemy-v1';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 保存できない環境では無視 */ }
}

export const loadSettings = (): SettingsMap => read<SettingsMap>(KEY, {});
export const saveSettings = (m: SettingsMap) => write(KEY, m);

export function settingFor(map: SettingsMap, styleId: string | null): StyleSetting {
  const s = styleId ? map[styleId] : undefined;
  const top = maxBreak(styleId ?? '');
  if (!s) return { ...DEFAULT_SETTING, limitBreak: top };
  const eq = { ...DEFAULT_EQUIPMENT, ...(s.equipment ?? {}) };
  return {
    ...DEFAULT_SETTING, ...s,
    limitBreak: Math.min(s.limitBreak ?? top, top),
    stats: { ...DEFAULT_SETTING.stats, ...s.stats },
    equipment: { ...eq, statBonus: { ...DEFAULT_EQUIPMENT.statBonus, ...(s.equipment?.statBonus ?? {}) } },
  };
}

export interface CustomEnemy {
  name: string;
  stat: number;
  dp: number;
  hp: number;
  dr: number;
  destructionCap: number;
  affinity: Record<string, number>;
  threshold: number;
  ratio: number;
  baseDamage: number;
}

export const DEFAULT_CUSTOM_ENEMY: CustomEnemy = {
  name: '仮想敵',
  stat: 500,
  dp: 50_000_000,
  hp: 1_000_000_000,
  dr: 6,
  destructionCap: 9.99,
  affinity: { 斬: 1, 突: 1, 打: 1, 火: 1, 氷: 1, 雷: 1, 光: 1, 闇: 1, 無: 1 },
  threshold: 1000,
  ratio: 10,
  baseDamage: 1000,
};

export const loadCustomEnemy = (): CustomEnemy => read<CustomEnemy>(ENEMY_KEY, DEFAULT_CUSTOM_ENEMY);
export const saveCustomEnemy = (e: CustomEnemy) => write(ENEMY_KEY, e);

/** バックアップ用 */
export const exportAll = (settings: SettingsMap, enemy: CustomEnemy) =>
  JSON.stringify({ version: 1, styleSettings: settings, customEnemy: enemy }, null, 1);

export function importAll(text: string): { settings: SettingsMap; enemy: CustomEnemy | null } {
  const j = JSON.parse(text);
  if (!j || typeof j !== 'object' || typeof j.styleSettings !== 'object' || !j.styleSettings || Object.values(j.styleSettings).some((v) => !v || typeof v !== 'object')) throw new Error('このファイルは設定のバックアップではありません');
  return { settings: j.styleSettings as SettingsMap, enemy: j.customEnemy ? ({ ...DEFAULT_CUSTOM_ENEMY, ...j.customEnemy } as CustomEnemy) : null };
}
