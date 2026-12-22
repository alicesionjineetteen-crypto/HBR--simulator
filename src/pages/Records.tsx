import { useState } from 'react';
import type { ActionRecord } from '../engine/record.ts';

export interface Run { enemy: string; formation: string[]; records: ActionRecord[] }
type Saved = Run & { name: string; savedAt: string };
const KEY = 'hbr-records-v1';

const load = (): Saved[] => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; }
};

export default function Records({ current }: { current: Run }) {
  const [saved, setSaved] = useState<Saved[]>(load);
  const [name, setName] = useState('');
  const [view, setView] = useState<Saved | null>(null);
  const [message, setMessage] = useState('');
  const run = view ?? current;
  const members = run.records.at(-1)?.members ?? [];

  const store = (next: Saved[]) => {
    try { localStorage.setItem(KEY, JSON.stringify(next)); setSaved(next); setMessage(''); }
    catch { setMessage('保存できませんでした(ブラウザの保存領域を確認してください)'); }
  };
  const save = () => {
    const title = name.trim() || current.enemy;
    store([{ ...current, name: title, savedAt: new Date().toLocaleString('ja-JP') }, ...saved.filter((s) => s.name !== title)]);
  };
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(saved, null, 1)], { type: 'application/json' }));
    a.download = 'hbr-records.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const upload = async (file?: File) => {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text()) as Saved[];
      if (!Array.isArray(data) || !data.every((d) => d.name && Array.isArray(d.records) && Array.isArray(d.formation))) throw new Error();
      store([...data, ...saved.filter((s) => !data.some((d) => d.name === s.name))]);
    } catch { setMessage('読み込めないファイルです'); }
  };

  return (
    <section className="col" aria-label="行動記録">
      <h2>行動記録 <small>{view ? `保存分: ${view.name}(${view.savedAt})` : '現在の戦闘'}</small></h2>
      <div className="row">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="保存名(空欄なら敵の名前)" />
        <button disabled={!current.records.length} onClick={save}>現在の戦闘を保存</button>
        <select value={view?.name ?? ''} onChange={(e) => setView(saved.find((s) => s.name === e.target.value) ?? null)}>
          <option value="">現在の戦闘を表示</option>
          {saved.map((s) => <option key={s.name} value={s.name}>{s.name}({s.savedAt})</option>)}
        </select>
        {view && <button onClick={() => { if (window.confirm(`「${view.name}」を削除しますか`)) { store(saved.filter((s) => s.name !== view.name)); setView(null); } }}>削除</button>}
        <button disabled={!saved.length} onClick={download}>ファイルに書き出す</button>
        <label>ファイルから読み込む <input type="file" accept=".json" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} /></label>
      </div>
      {message && <p className="error" role="alert">{message}</p>}
      <p>敵: {run.enemy}</p>
      <ul>{run.formation.map((f, i) => <li key={i}>{f}</li>)}</ul>
      <div style={{ overflow: 'auto', maxHeight: '70vh' }}>
        <table style={{ width: '100%', fontSize: 12, whiteSpace: 'nowrap', borderCollapse: 'collapse' }}>
          <thead><tr><th>T</th><th style={{ textAlign: 'left' }}>行動</th><th>OD%</th><th>与ダメージ</th>{members.map((m) => <th key={m.id}>{m.name}<br />SP / DP</th>)}</tr></thead>
          <tbody>
            {run.records.map((r, i) => (
              <tr key={i} style={{ borderTop: `${run.records[i - 1]?.turn === r.turn ? 1 : 3}px solid #8886` }}>
                <td>{r.turn} {r.od}</td>
                <td>{r.text}{r.actorId && run.records.slice(0, i + 1).filter((x) => x.text === r.text).length > 1 && `(${run.records.slice(0, i + 1).filter((x) => x.text === r.text).length}回目)`}</td>
                <td>{r.odBefore.toFixed(1)}→{r.odAfter.toFixed(1)}</td>
                <td style={{ textAlign: 'right' }}>{r.damage ? r.damage.toLocaleString('ja-JP') : ''}</td>
                {members.map((c) => { const m = r.members.find((x) => x.id === c.id); return <td key={c.id} style={{ textAlign: 'center', fontWeight: r.actorId === c.id ? 700 : 400 }}>{m ? `${m.sp} / ${m.dp}` : '-'}</td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
