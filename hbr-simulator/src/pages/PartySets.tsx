import { useState } from 'react';
import type { Member } from '../engine/battle.ts';
import type { Tactics } from '../engine/states.ts';

export interface PartySlot { name: string; character: string | null; styleId: string | null; resonance?: Member['resonance']; orb?: Member['orb'] }
export interface PartySet { name: string; slots: PartySlot[]; tactics?: Tactics }
const KEY = 'hbr-party-sets-v1';

const load = (): PartySet[] => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; }
};

/** 今の編成に名前を付けて保存し、呼び出す */
export default function PartySets({ current, onLoad }: { current: Omit<PartySet, 'name'>; onLoad: (set: PartySet) => void }) {
  const [sets, setSets] = useState<PartySet[]>(load);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');

  const store = (next: PartySet[], done: string) => {
    try { localStorage.setItem(KEY, JSON.stringify(next)); setSets(next); setMessage(done); }
    catch { setMessage('保存できませんでした(ブラウザの保存領域を確認してください)'); }
  };
  const save = () => {
    const title = name.trim() || `編成${sets.length + 1}`;
    if (sets.some((s) => s.name === title) && !window.confirm(`「${title}」を今の編成で上書きしますか`)) return;
    store([...sets.filter((s) => s.name !== title), { ...current, name: title }].sort((a, b) => a.name.localeCompare(b.name, 'ja')), `「${title}」を保存しました`);
    setName('');
  };

  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(sets, null, 1)], { type: 'application/json' }));
    a.download = 'hbr-party-sets.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000); // スマホは開始が遅いことがある
  };
  const upload = async (file?: File) => {
    if (!file) return;
    try {
      const data: unknown = JSON.parse(await file.text());
      const ok = (d: PartySet) => !!d && typeof d.name === 'string' && Array.isArray(d.slots) && d.slots.length > 0 && d.slots.length <= 6 && d.slots.every((x) => !!x && typeof x.name === 'string');
      if (!Array.isArray(data) || data.length === 0 || !data.every(ok)) throw new Error();
      const incoming = data as PartySet[];
      const same = sets.filter((s) => incoming.some((d) => d.name === s.name));
      if (same.length && !window.confirm(`同じ名前のセット(${same.map((s) => s.name).join('、')})をファイルの内容で上書きしますか`)) return;
      store([...sets.filter((s) => !same.includes(s)), ...incoming].sort((a, b) => a.name.localeCompare(b.name, 'ja')), `${incoming.length}件を読み込みました`);
    } catch { setMessage('読み込めないファイルです(編成セットの書き出しファイルを選んでください)'); }
  };

  return (
    <details className="card party-sets">
      <summary>編成セット({sets.length})</summary>
      <div className="row">
        <label className="grow">今の編成を保存<input value={name} placeholder="セット名(例: 火パ)" onChange={(e) => setName(e.target.value)} /></label>
        <button onClick={save}>保存</button>
      </div>
      <div className="row">
        <button disabled={!sets.length} onClick={download}>ファイルに書き出す</button>
        <label>ファイルから読み込む<input type="file" accept=".json,application/json" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} /></label>
      </div>
      {message && <p className="note" role="status">{message}</p>}
      {sets.length === 0 && <p className="empty">保存したセットはまだありません</p>}
      <ul>
        {sets.map((s) => (
          <li key={s.name}>
            <div><b>{s.name}</b><small>{s.slots.map((x) => x.character ?? x.name).join('、')}</small></div>
            <button onClick={() => onLoad(s)}>呼び出す</button>
            <button className="ghost" onClick={() => { if (window.confirm(`「${s.name}」を削除しますか`)) store(sets.filter((x) => x.name !== s.name), `「${s.name}」を削除しました`); }}>削除</button>
          </li>
        ))}
      </ul>
    </details>
  );
}
