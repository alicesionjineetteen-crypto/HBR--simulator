import { useRef, useState } from 'react';
import type { BattleState, Catalog } from '../engine/battle.ts';
import { isConditional, skillsFor } from '../engine/linking.ts';
import { search } from '../engine/optimizer.ts';
import type { Plan } from '../engine/optimizer.ts';

/** 持ち主に紐づいたスキルだけを使い、火力が大きい手順を探す */
export default function Optimizer({ state, catalog }: { state: BattleState; catalog: Catalog }) {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState(3);
  const [width, setWidth] = useState(6);
  const [crit, setCrit] = useState(true);
  const [od, setOd] = useState(true);
  const [orbs, setOrbs] = useState(false);
  const [toggled, setToggled] = useState<string[]>([]); // 初期状態から切り替えたもの
  const locked = new Set<string>();
  const lists = open ? state.members.map((m) => {
    const other = skillsFor(m, catalog, orbs, true);
    other.forEach((n) => locked.add(`${m.id}/${n}`));
    return { m, list: [...skillsFor(m, catalog, orbs), ...other] };
  }) : [];
  const used = (id: string, n: string) => (isConditional(n) || locked.has(`${id}/${n}`)) === toggled.includes(`${id}/${n}`);
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const run = useRef(0);

  const calc = () => {
    const id = ++run.current;
    const skills = Object.fromEntries(lists.map(({ m, list }) => [m.id, list.filter((n) => used(m.id, n))]));
    const it = search(state, catalog, { turns, width, crit, od, skills });
    setPlan(null);
    const step = () => {
      if (id !== run.current) return;
      try {
        const until = Date.now() + 50;
        let r = it.next();
        while (!r.done && Date.now() < until) r = it.next();
        if (r.done) { setPlan(r.value); setStatus(''); return; }
        setStatus(`計算中… ${r.value + 1} / ${turns}ターン目`);
        setTimeout(step);
      } catch (e) { setStatus(`計算できませんでした: ${(e as Error).message}`); }
    };
    setStatus('計算中…');
    setTimeout(step);
  };

  return (
    <details className="card party-sets" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>最大火力の見積もり</summary>
      <p className="note">今の戦闘の状態から、最終ターンの与ダメージが大きい手順を探します。並び順は変えません。探索を絞っているので、本当の最大より低いことがあります。条件付きの項目(超ダウン中など)は、条件を満たすときだけチェックしてください。</p>
      <div className="row">
        <label>ターン数<select value={turns} onChange={(e) => setTurns(Number(e.target.value))}>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></label>
        <label>探し方<select value={width} onChange={(e) => setWidth(Number(e.target.value))}><option value={6}>速い</option><option value={20}>丁寧(時間がかかる)</option></select></label>
        <label className="check"><input type="checkbox" checked={crit} onChange={(e) => setCrit(e.target.checked)} />全てクリティカル</label>
        <label className="check"><input type="checkbox" checked={od} onChange={(e) => setOd(e.target.checked)} />ODを使う</label>
        <label className="check"><input type="checkbox" checked={orbs} onChange={(e) => setOrbs(e.target.checked)} />オーブも使う</label>
      </div>
      {lists.map(({ m, list }) => (
        <details key={m.id}>
          <summary>{m.name}のスキル({list.filter((n) => used(m.id, n)).length}/{list.length})</summary>
          {list.length === 0 && <p className="empty">キャラを選ぶと出ます</p>}
          {list.map((n) => (
            <label key={n} className="check"><input type="checkbox" checked={used(m.id, n)} onChange={() => setToggled((x) => (x.includes(`${m.id}/${n}`) ? x.filter((y) => y !== `${m.id}/${n}`) : [...x, `${m.id}/${n}`]))} />{n}{locked.has(`${m.id}/${n}`) && <small>(別スタイルの専用・ジェネライズ済みならチェック)</small>}</label>
          ))}
        </details>
      ))}
      <div className="row">
        <button className="primary" onClick={calc}>計算する</button>
        {status.startsWith('計算中') && <button onClick={() => { run.current++; setStatus(''); }}>中止</button>}
      </div>
      {status && <p className="note" role="status">{status}</p>}
      {plan && (
        <>
          <p><b>最終ターンの合計 {plan.total.toLocaleString('ja-JP')}</b>(1回の最大 {plan.best.toLocaleString('ja-JP')})</p>
          <ol>{plan.steps.map((s, i) => <li key={i}>T{s.turn} {s.od} {s.who}: {s.action}{s.damage > 0 && ` (${s.damage.toLocaleString('ja-JP')})`}</li>)}</ol>
        </>
      )}
    </details>
  );
}
