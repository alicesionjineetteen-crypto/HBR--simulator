import type { EffectPool } from './engine/engine.ts';
import type { AbilityEntry } from './engine/abilities.ts';

export const LABEL: Record<string, string> = {
  skillAtk: 'スキル攻撃バフ', elemAtk: '属性スキル攻撃バフ', charge: 'チャージ', elemField: '属性フィールド',
  shingan: '心眼', critPower: 'クリ威力', elemCritPower: '属性クリ威力', critRate: 'クリ確率', combo: '連撃(種類不明)',
  comboXL: '連撃(特大 50%/hit)', comboL: '連撃(大 25%/hit)', comboM: '連撃(中 12%/hit)', comboS: '連撃(小 6%/hit)',
  token: 'トークン', buffEnhance: 'バフ強化', debuffEnhance: 'デバフ強化',
  defDown: '防御ダウン', defDownPerm: '防御ダウン(永続)', elemDefDown: '属性防御ダウン', elemDefDownPerm: '属性防御ダウン(永続)',
  dpDefDown: 'DP防御ダウン', weak: '脆弱', weakPerm: '脆弱(永続)', resistDown: '耐性ダウン', resistDownShort: '耐性ダウン(短期)',
  jinx: '厄(能力値−20)', hacking: 'ハッキング(能力値−100)',
};

export const yen = (n: number) => Math.round(n).toLocaleString('ja-JP');
export const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;
export const fmtEffect = (icon: string, v: number) => (icon === 'jinx' || icon === 'hacking' ? `−${v}` : pct(v));

export function Num({ value, onChange, step = 1, width }: { value: number; onChange: (v: number) => void; step?: number; width?: number }) {
  return (
    <input
      type="number" className="num" step={step} value={Number.isFinite(value) ? value : 0} style={width ? { width } : undefined}
      onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
    />
  );
}

export function Chips({ pool, tone }: { pool: EffectPool; tone: 'buff' | 'debuff' }) {
  const { active, reserved } = pool.list();
  if (!active.length && !reserved.length) return <p className="empty">効果はありません</p>;
  return (
    <ul className="chips">
      {active.map((e) => (
        <li key={e.id} className={`chip ${tone}`}>
          <span>{LABEL[e.icon] ?? e.icon}</span>
          <b>{fmtEffect(e.icon, e.value)}</b>
          <small>{e.turns === null ? '永続' : `残${e.turns}T`}</small>
        </li>
      ))}
      {reserved.map((e) => (
        <li key={e.id} className="chip reserved" title="同じアイコンの3つ目以降は予約。枠が空くと効果の大きい順に発動">
          <span>{LABEL[e.icon] ?? e.icon}</span>
          <b>{fmtEffect(e.icon, e.value)}</b>
          <small>予約</small>
        </li>
      ))}
    </ul>
  );
}

export function Bar({ value, max, tone }: { value: number; max: number; tone: string }) {
  const w = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={`bar ${tone}`} role="img" aria-label={`${yen(value)} / ${yen(max)}`}>
      <i style={{ width: `${w}%` }} />
    </div>
  );
}

/** 反映状況: 全部解釈できた / 一部だけ / 解釈できずテキストのみ */
function status(e: AbilityEntry): { cls: string; label: string } {
  const p = e.parsed;
  if (p.effects.length && !p.unparsed.length) return { cls: 'ok', label: '反映' };
  if (p.effects.length) return { cls: 'part', label: '一部反映' };
  return { cls: 'none', label: '文章のみ' };
}

/** スキル・アビリティの一覧。反映状況と、開放していない凸数のものを区別して表示する */
export function AbilityList({ entries, limitBreak }: { entries: AbilityEntry[]; limitBreak: number }) {
  if (!entries.length) return <p className="empty">資料にアビリティの記載がありません</p>;
  return (
    <ul className="ability-list">
      {entries.map((e, i) => {
        const locked = e.unlock !== null && e.unlock > limitBreak;
        const st = status(e);
        return (
          <li key={i} className={locked ? 'locked' : ''}>
            <span className="kind">{e.row.rarity === 'マスター' ? 'マスター' : e.row.kind.replace('アビリティ', '')}</span>
            <b>{e.row.name}</b>
            {e.isAbility && <span className={`pill ${locked ? 'none' : st.cls}`}>{locked ? '未開放' : st.label}</span>}
            {e.isSkill && e.parsed.effects.length > 0 && <span className="pill ok">SP/OD効果</span>}
            <span className="text">{e.row.text}</span>
            {e.parsed.effects.some((x) => x.ambiguous) && <span className="pill part" title="文の意味があいまいなため、推測で解釈しています">解釈が不確か</span>}
            {e.parsed.effects.some((x) => x.cond.chance) && <span className="pill part" title="「戦闘の設定」で、確率効果を発動させるか選べます">確率</span>}
          </li>
        );
      })}
    </ul>
  );
}
