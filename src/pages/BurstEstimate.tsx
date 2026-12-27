import { useState } from 'react';
import { burst } from '../engine/burst.ts';
import type { Burst } from '../engine/burst.ts';
import type { BattleState, Catalog } from '../engine/battle.ts';

const LABEL: Record<string, string> = {
  skillAtk: 'スキル攻撃力', elemAtk: '属性攻撃力', charge: 'チャージ', critRate: 'クリティカル率', critPower: 'クリティカルダメージ', elemCritPower: '属性クリティカルダメージ',
  shingan: '心眼', elemField: '属性フィールド', comboXL: '連撃(特大)', comboL: '連撃(大)', comboM: '連撃(中)', comboS: '連撃(小)', defUp: '防御力アップ',
  defDown: '防御力ダウン', defDownPerm: '永続防御力ダウン', elemDefDown: '属性防御力ダウン', elemDefDownPerm: '永続属性防御力ダウン', dpDefDown: 'DP防御力ダウン',
  weak: '脆弱', weakPerm: '永続脆弱', fragile: '脆弱', resistDown: '耐性ダウン', resistDownShort: '耐性ダウン', atkDown: '攻撃力ダウン',
};

/** バフ・デバフを自動で選んで、1発の最大火力を出す */
export default function BurstEstimate({ state, catalog }: { state: BattleState; catalog: Catalog }) {
  const [crit, setCrit] = useState(true);
  const [isBroken, setIsBroken] = useState(false);
  const [rate, setRate] = useState('300'); // ブレイク後の破壊率%(入力中の空欄を許す)
  const [orbs, setOrbs] = useState(false);
  const [result, setResult] = useState<Burst[] | null>(null);
  const [message, setMessage] = useState('');

  const calc = () => {
    if (isBroken && !(Number(rate) >= 100)) { setResult(null); setMessage('破壊率は100以上の数で入力してください'); return; }
    try {
      const r = burst(state, catalog, { crit, orbs, broken: isBroken ? Number(rate) / 100 : null });
      setResult(r);
      setMessage(r.length ? '' : '攻撃スキルが見つかりません(編成でキャラとスタイルを選んでください)');
    } catch (e) { setMessage(`計算できませんでした: ${(e as Error).message}`); }
  };

  return (
    <details className="card party-sets">
      <summary>最大バフ・デバフ時の火力</summary>
      <p className="note">今の編成で付けられる一番高いバフ・デバフを自動で選び、1発のダメージを出します。SPや手順は考えません。</p>
      <div className="row">
        <label className="check"><input type="checkbox" checked={isBroken} onChange={(e) => setIsBroken(e.target.checked)} />敵はブレイク後</label>
        <label>破壊率%<input type="number" min={100} step={10} inputMode="numeric" disabled={!isBroken} value={rate} onChange={(e) => setRate(e.target.value)} style={{ width: 90 }} /></label>
        <label className="check"><input type="checkbox" checked={crit} onChange={(e) => setCrit(e.target.checked)} />クリティカル</label>
        <label className="check"><input type="checkbox" checked={orbs} onChange={(e) => setOrbs(e.target.checked)} />オーブも使う</label>
        <button className="primary" onClick={calc}>計算する</button>
      </div>
      {message && <p className="note" role="status">{message}</p>}
      {result?.map((r, i) => (
        <details key={r.memberId} open={i === 0}>
          <summary><b>{r.name} {r.damage.toLocaleString('ja-JP')}</b> {r.skill}</summary>
          <ul>
            {r.picked.map((p, j) => (
              <li key={j}><div><b>{p.side}: {p.element ?? ''}{LABEL[p.icon] ?? p.icon} {Math.round(p.value * 100)}%</b><small>{p.from}</small></div></li>
            ))}
          </ul>
        </details>
      ))}
    </details>
  );
}
