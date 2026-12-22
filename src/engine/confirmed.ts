import { mergeAliases } from './merge.ts';
import { addScalingSkills } from './scaling.ts';
/** ユーザー確認済みの消費SP(2026-12-22)と、状態名・キャラ名で登録されていた行の付け替え */
import type { Catalog } from './battle.ts';

/** [元の名前, 実際のスキル名(複数可), 消費SP(省略時は実スキルの値のまま)] */
const MOVE: [string, string[], number?][] = [
  ['[単独発動]月影双閃', ['月影双閃・焔(火)', '月影双閃・爍(光)'], 16],
  ['[単独発動]祈りの花、風に託して', ['祈りの花、風に託して']],
  ['[単独発動]ハッピー!エッグ・ラッシュ!', ['ハッピー！エッグ・ラッシュ！']],
  ['[単独発動]かき鳴らせキラーチューン', ['かき鳴らせキラーチューン'], 12],
  ['[単独発動]チャーミングボイス', ['チャーミングボイス'], 12],
  ['[同時発動]永遠なる誓い', ['恍惚のヴァージンロード'], 10],
  ['[同時発動]召し上がれミラーシュカ', ['召し上がれミラーシュカ'], 13],
  ['SSシチー[火](捧ぐ愛の晩餐)', ['召し上がれミラーシュカ'], 13],
  ['[同時発動]影分身(神崎)', ['真夏のパッション'], 8],
  ['[同時発動]影分身(佐月)', ['蜃気楼'], 8],
  ['[同時発動]桜花の矢', ['ひらり落桜'], 5],
  ['[同時発動]オギャり', ['バウンシー・ブルーミー'], 8],
  ['デディケイトギフト', ['デディケイドギフト'], 5],
  ['華火', ['華炎'], 12], // 計算機の表記。資料の「華炎」(SP12・単体火・永続防御ダウン)と判断
  ['石井色葉:闇', ['フランケン・オブ・ザ・デッド'], 14],
  ['石井色葉:火', ['スペクタクルアート']],
];
const SP: [RegExp, number][] = [
  [/^\[同時発動\]指揮行動/, 0], [/^ウィスパーボイス\(開幕/, 0], [/^螳螂之斧/, 10], [/^ウィッチ・オブ・カーマイン/, 10],
];
/** スキルではないもの(状態名・ボタン操作・宝珠違いの重複) */
const DROP = ['チャージ', '[単独発動]鬼神化', '華火(宝珠なし)', '石井色葉', '蔵里見']; // 稲穂フィールドはバトル開始時に自動展開

export function applyConfirmed(cat: Catalog): void {
  addScalingSkills(cat);
  const { skills, grants } = cat;
  // 石井色葉のフィールドは属性ごとに対応するスキルが違う(雷はレビンに登録済み)
  for (const g of grants.get('石井色葉') ?? []) if (g.element === '闇' || g.element === '火') grants.set(`石井色葉:${g.element}`, [g]);
  const typo = skills.get('月影双閃・燦(光)');
  if (typo) {
    skills.set('月影双閃・爍(光)', { ...typo, name: '月影双閃・爍(光)' });
    skills.delete('月影双閃・燦(光)');
    const g = grants.get('月影双閃・燦(光)');
    if (g) { grants.set('月影双閃・爍(光)', g); grants.delete('月影双閃・燦(光)'); }
  }
  for (const [from, tos, sp] of MOVE) {
    const old = skills.get(from);
    const gs = grants.get(from) ?? [];
    for (const to of tos) {
      let r = skills.get(to);
      if (!r) {
        const base = old ?? (from.startsWith('石井色葉') ? skills.get('石井色葉') : undefined);
        if (!base) continue;
        r = { ...base, name: to };
        skills.set(to, r);
      }
      if (sp !== undefined) { r.sp = sp; r.spEquiv ||= sp; r.spDerived = false; }
      const have = grants.get(to) ?? [];
      const add = gs.filter((g) => !have.some((h) => h.icon === g.icon && h.element === g.element));
      if (add.length) grants.set(to, [...have, ...add]);
    }
    skills.delete(from);
    grants.delete(from);
  }
  for (const name of ['真夏のパッション', '蜃気楼', 'バウンシー・ブルーミー']) grants.delete(name);
  for (const name of DROP) { skills.delete(name); grants.delete(name); }
  for (const r of skills.values()) {
    const hit = SP.find(([re]) => re.test(r.name));
    if (hit) { r.sp = hit[1]; r.spEquiv ||= hit[1]; r.spDerived = false; }
    if (r.name.startsWith('螳螂之斧') || r.name === 'かき鳴らせキラーチューン') r.minSp = 0;
  }
  // しもべを付与するだけのスキル(S&A一覧の消費SP)
  for (const [name, sp] of [['魔王の御前', 4], ['なかまをふやすおどり', 6]] as const) {
    if (skills.has(name)) continue;
    skills.set(name, { name, sp, spEquiv: sp, weapon: null, element: null, target: null, hits: 0, note: null, hitWeights: [], allyPick: name === '魔王の御前', user: name === '魔王の御前' ? '山脇・ボン・イヴァール' : '豊後弥生' });
  }
  const once = skills.get('恍惚のヴァージンロード');
  if (once) { once.usesMax = 1; once.usesLimited = true; }
  const ogya = skills.get('バウンシー・ブルーミー');
  if (ogya) ogya.usesMax = 6;
  mergeAliases(cat);
  // ガーデン・オブ・エデンのクリティカル率&ダメージ(各100%、ユーザー提供の表)。効果表に行が無い
  const eden = grants.get('ガーデン・オブ・エデン');
  if (eden && !eden.some((g) => g.icon === 'critRate')) {
    for (const icon of ['critRate', 'critPower']) eden.push({ icon, side: 'self', kind: 'buff', min: 1, max: 1, threshold: 0, orbMax: 0, levelMax: 1, preAttack: true, fixed: true, solo: true });
  }
}
