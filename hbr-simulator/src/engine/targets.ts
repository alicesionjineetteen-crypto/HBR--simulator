/** スキルのバフが誰に付くかを効果文から読み取る */
import { textOf } from './solo.ts';

export type Scope = 'self' | 'all' | 'others' | 'front' | 'back' | 'selfFront' | 'selfSingle' | 'single';

const WORD: Record<string, RegExp> = {
  skillAtk: /(?:スキル)?攻撃力/, elemAtk: /属性[^、]*攻撃力/, charge: /チャージ|力を溜/, critRate: /(クリティカル|CRT)率/,
  critPower: /(クリティカル|CRT)[^、]*ダメージ/, elemCritPower: /(クリティカル|CRT)[^、]*ダメージ/, shingan: /心眼状態/,
  comboXL: /連撃/, comboL: /連撃/, comboM: /連撃/, comboS: /連撃/,
};
// 「敵全体」は味方の指定ではない。先に書いた長い語を優先する
const SUBJECT = /自身と前衛|前衛の味方|自身以外|味方単体|味方全体|(?<!敵)全体|前衛|後衛|自身|味方の/g;
const SCOPE: Record<string, Scope> = { 自身と前衛: 'selfFront', 前衛の味方: 'front', 自身以外: 'others', 味方単体: 'single', 味方全体: 'all', 全体: 'all', 前衛: 'front', 後衛: 'back', 自身: 'self', 味方の: 'all' };

export function scopeOfText(text: string, icon: string): Scope | undefined {
  const word = WORD[icon];
  if (!word) return undefined;
  for (const sentence of text.split('。')) {
    // 「〜状態のとき」は条件なので、付与の文としては数えない
    const m = word.exec(sentence.replace(/[^、]*のとき/g, (c) => '　'.repeat(c.length)));
    if (!m) continue;
    const found = sentence.slice(0, m.index).match(SUBJECT);
    return found ? SCOPE[found[found.length - 1]] : 'self';
  }
  return undefined;
}

/** 文から読めないもの(ユーザー提供の表の効果文より)。名前は前方一致 */
const GIVEN: [string, Scope][] = [
  ['ルーイン・イリュージョン', 'front'],
  ['恍惚のヴァージンロード', 'selfSingle'], ['ひらり落桜', 'self'], ['夜満ちる星天の帳', 'front'], ['エンジェルズ・レイ', 'self'], ['フレア・オブ・ディザスター', 'all'],
  ['第七計 無中生有', 'single'], ['クリャートヴァ[闇]', 'single'], ['【初回】ルーイン', 'front'], ['【2回目以降】ルーイン', 'front'],
  ['快感・スプリント', 'back'], ['宙舞うハイテンション+', 'all'], ['宙舞うハイテンション', 'front'],
  ...['ウィッシュカムトゥルー', 'エレガンス・シェル', 'かき鳴らせキラーチューン', 'チャーミングボイス', '小鳥たちへのシンフォニー', '進軍を照らす覇光', '召し上がれミラーシュカ', '饗宴アヌラーガ', 'サーブド・アメイジング', '感嘆必至のボナペティート', '熱々！', 'とっておきのティーパーティ', '大切なお届け物'].map((n): [string, Scope] => [n, 'all']),
  ...['爽籟に舞う仁慈', '石塔の手筋', '唯雅粛正', 'ヴォイドストーム', 'ウィスパーボイス(開幕'].map((n): [string, Scope] => [n, 'self']),
];

/** undefined = 分からない(本人に付ける) */
export function scopeOf(name: string, icon: string): Scope | undefined {
  if (icon === 'elemField') return 'all';
  if (name.startsWith('フィルエンハンス')) return 'all';
  if (name.startsWith('エンハンス')) return 'single';
  const given = GIVEN.find(([n]) => name.startsWith(n));
  if (given) return given[1];
  const t = textOf(name);
  return t === undefined ? undefined : scopeOfText(t, icon);
}
