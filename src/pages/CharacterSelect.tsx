import { useState } from 'react';
import units from '../data/units.json';

const OTHER = 'その他';

/** 部隊 → キャラの二段階で選ぶ */
export default function CharacterSelect({ characters, value, onChange, disabled, empty }: { characters: string[]; value: string; onChange: (c: string) => void; disabled?: boolean; empty?: string }) {
  const groups = Object.entries(units as Record<string, string[]>)
    .map(([unit, list]) => [unit, list.filter((c) => characters.includes(c))] as const)
    .filter(([, list]) => list.length);
  const rest = characters.filter((c) => !groups.some(([, list]) => list.includes(c)));
  if (rest.length) groups.push([OTHER, rest]);
  const unitOf = (c: string) => groups.find(([, list]) => list.includes(c))?.[0];
  const [picked, setPicked] = useState(''); // キャラを決める前に選んだ部隊
  const unit = picked || unitOf(value) || '';
  const list = groups.find(([u]) => u === unit)?.[1] ?? [];

  return (
    <>
      <label>部隊
        <select value={unit} disabled={disabled} onChange={(e) => { setPicked(e.target.value); if (value && unitOf(value) !== e.target.value && empty !== undefined) onChange(''); }}>
          <option value="">(部隊を選ぶ)</option>
          {groups.map(([u]) => <option key={u} value={u}>{u}</option>)}
        </select>
      </label>
      <label>キャラ
        <select value={list.includes(value) ? value : ''} disabled={disabled || !unit} onChange={(e) => { setPicked(''); onChange(e.target.value); }}>
          <option value="">{empty ?? '(キャラを選ぶ)'}</option>
          {list.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
    </>
  );
}
