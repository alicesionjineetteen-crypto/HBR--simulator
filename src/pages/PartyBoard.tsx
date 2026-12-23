import { useRef, useState } from 'react';

export interface BoardMember { id: string; slot: string; name: string; sp: number; action: string; planned: boolean; front: boolean; down: boolean }
interface Props { members: BoardMember[]; selected: string; onSelect: (id: string) => void; onSwap: (a: string, b: string) => void }

/** 6人を前衛・後衛の2段で並べる。タップで行動を選び、ドラッグか「入れ替え」で並び順を変える */
export default function PartyBoard({ members, selected, onSelect, onSwap }: Props) {
  const [swapping, setSwapping] = useState(false);
  const [from, setFrom] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; over: string | null } | null>(null);
  const start = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const dragged = useRef(false); // ドラッグ直後の click は無視する

  const idAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-mid]')?.dataset.mid ?? null;
  const tap = (id: string) => {
    if (dragged.current) { dragged.current = false; return; }
    if (!swapping) { onSelect(id); return; }
    if (!from) { setFrom(id); return; }
    if (from !== id) onSwap(from, id);
    setFrom(null);
  };
  const down = (e: React.PointerEvent, id: string) => {
    dragged.current = false;
    // 指の場合はつまみ(⠿)だけでドラッグする。カードをなぞる操作は画面のスクロールに残す
    if (e.pointerType !== 'mouse' && !(e.target as HTMLElement).closest('.grip')) return;
    start.current = { id, x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s) return;
    s.moved ||= Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8;
    if (s.moved) setDrag({ id: s.id, over: idAt(e.clientX, e.clientY) });
  };
  const up = (e: React.PointerEvent) => {
    const s = start.current;
    start.current = null;
    setDrag(null);
    if (!s?.moved) { if (s && e.pointerType === 'mouse') { /* click で処理 */ } return; }
    dragged.current = true;
    const to = idAt(e.clientX, e.clientY);
    if (to && to !== s.id) onSwap(s.id, to);
  };

  return (
    <div className="board">
      <div className="board-head">
        <span>{swapping ? (from ? '入れ替え先をタップ' : '入れ替える1人目をタップ') : '上の段が前衛(左から行動)、下の段が後衛'}</span>
        <button aria-pressed={swapping} onClick={() => { setSwapping((v) => !v); setFrom(null); }}>{swapping ? '入れ替えを終える' : '入れ替え'}</button>
      </div>
      <div className="board-grid">
        {members.map((m) => (
          <button key={m.id} data-mid={m.id} aria-pressed={m.id === selected}
            className={['slot-card', m.front ? 'front' : 'back', m.id === selected && 'on', m.id === from && 'from', drag?.id === m.id && 'dragging', drag?.over === m.id && drag.id !== m.id && 'over', m.down && 'down'].filter(Boolean).join(' ')}
            onClick={() => tap(m.id)} onPointerDown={(e) => down(e, m.id)} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { start.current = null; setDrag(null); }}>
            <span className="slot-top"><small>{m.slot}　SP{m.sp}</small><span className="grip" aria-hidden="true">⠿</span></span>
            <b>{m.name}</b>
            <em className={m.planned ? 'set' : ''}>{m.down ? '戦闘不能' : m.action}</em>
          </button>
        ))}
      </div>
    </div>
  );
}
