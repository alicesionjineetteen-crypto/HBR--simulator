/** 効果文の「(単独発動)」が、どの種類のバフに付くかを調べる */
import data from '../data/sa_list.json' with { type: 'json' };

const key = (s: string) => s.normalize('NFKC').replace(/\s/g, '');
const lookup = <T>(map: Map<string, T>, name: string) => {
  const full = key(name);
  return map.get(full) ?? map.get(full.replace(/^(\[[^\]]*\]|\([^()]*\))+/, '').replace(/\([^()]*\)$/, ''));
};
const COMBO = ['comboXL', 'comboL', 'comboM', 'comboS', 'combo'];

export function soloIconsOfText(text: string): string[] {
  const out = new Set<string>();
  const parts = text.split(/[(（]単独発動[)）]/);
  for (const part of parts.slice(0, -1)) {
    const c = part.split(/[。、)）]/).pop()!; // 直前の句だけを見る
    if (/スキル攻撃力/.test(c)) out.add(/[火氷雷光闇]属性/.test(c) && !/属性スタイルの?スキル/.test(c) ? 'elemAtk' : 'skillAtk');
    if (/(クリティカル|CRT)率/.test(c)) out.add('critRate');
    if (/(クリティカル|CRT)(率&)?ダメージ/.test(c)) { out.add('critPower'); out.add('elemCritPower'); }
    if (/連撃/.test(c)) COMBO.forEach((x) => out.add(x));
    if (/心眼/.test(c)) out.add('shingan');
  }
  return [...out];
}

const byName = new Map<string, string[]>();
for (const row of data as { name: string; text: string }[]) {
  const icons = soloIconsOfText(row.text);
  if (icons.length) byName.set(key(row.name), icons);
}
const KEYWORD: Record<string, RegExp> = {
  skillAtk: /スキル攻撃力/, elemAtk: /属性.*攻撃力/, charge: /チャージ|力を溜/, critRate: /(クリティカル|CRT)率/,
  critPower: /(クリティカル|CRT).*ダメージ/, elemCritPower: /(クリティカル|CRT).*ダメージ/, shingan: /心眼/, elemField: /フィールド/,
};

/** 効果文の持続表記。N=Nターン, null=ターン永続, undefined=表記なし */
export function durationOfText(text: string, icon: string): number | null | undefined {
  const word = KEYWORD[icon];
  const sentence = word && text.split('。').find((x) => word.test(x));
  if (!sentence) return undefined;
  const lead = /^(\d+)ターンの間/.exec(sentence); // 文頭の期間は文全体にかかる
  if (lead) return Number(lead[1]);
  // それ以外は、その効果を書いた句だけを見る(「8ターン展開し」はフィールドだけの期間)
  const clause = sentence.split(/、|(?<=展開し)/).find((x) => word.test(x)) ?? '';
  if (clause.includes('ターン永続')) return null;
  const m = /(\d+)ターン/.exec(clause);
  return m ? Number(m[1]) : undefined;
}
const textByName = new Map((data as { name: string; text: string }[]).map((r) => [key(r.name), r.text]));
/** ユーザー提供の継続条件(2026-12-22)。効果文より優先する。'once'=1回消費, null=ターン永続 */
const GIVEN = new Map<string, number | null | 'once'>(([
  ['ガーデンオブエデン', 5], ['クリャートヴァ[闇]', 3], ['クリャートヴァ闇', 3],
  ['進軍を照らす覇光[雷以外]', 3], ['進軍を照らす覇光[雷属性]', 3],
  ...['【2回目以降】ルーイン・イリュージョン', '【初回】ルーイン・イリュージョン', 'ヴォイドストーム(+)[チャージあり]', '快感・スプリント！', '宙舞うハイテンション', '唯雅粛正[チャージあり]', '爽籟に舞う仁慈[破壊率200%以上]', '爽籟に舞う仁慈[破壊率200%未満]'].map((n) => [n, 'once'] as const),
  ...['アクロマティックバレット', 'ダイヤモンド・ダスト', 'トリック・カノン', 'メメント・モリ'].map((n) => [n, null] as const),
] as [string, number | null | 'once'][]).map(([n, v]) => [key(n), v]));

/** スキル名から。効果文が無ければ false(既定の扱いのまま) */
export const durationOf = (name: string, icon: string) => {
  const given = lookup(GIVEN, name);
  if (given !== undefined) return given === 'once' ? undefined : given;
  // 「(宝珠なし)」などの条件付きの項目は、元のスキルの文で判定する
  const t = lookup(textByName, name);
  return t === undefined || !KEYWORD[icon] ? false : durationOfText(t, icon);
};

for (const [name, icons] of [['クリャートヴァ[闇]', ['skillAtk', 'elemAtk']], ['クリャートヴァ闇', ['skillAtk', 'elemAtk']]] as const) byName.set(key(name), [...icons]);
/** スキル名から効果文を引く(別名の前置き・条件は無視) */
export const textOf = (name: string) => lookup(textByName, name);

export const isSolo = (name: string | undefined, icon: string) => !!name && (name.startsWith('[単独発動]') || !!lookup(byName, name)?.includes(icon));
