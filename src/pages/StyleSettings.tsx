import CharacterSelect from './CharacterSelect.tsx';
import { maxBreak } from '../settings.ts';
import { useState } from 'react';
import { characters, masterEntries, styleEntries, styleList, stylesOf } from '../data/index.ts';
import { DEFAULT_SETTING, settingFor } from '../settings.ts';
import type { EquipmentSetting, SettingsMap, StyleSetting } from '../settings.ts';
import { RING_BONUS } from '../engine/engine.ts';
import type { PiercingType } from '../engine/engine.ts';
import type { Stats } from '../engine/battle.ts';
import { AbilityList, Num } from '../ui.tsx';

const PIERCING_LABEL: Record<PiercingType, string> = {
  none: 'なし', attack: 'アタックピアス(対HP攻撃力)', break: 'ブレイクピアス(対DP攻撃力)', blast: 'ブラストピアス(破壊率)', drive: 'ドライブピアス(OD)',
};
const PIERCING_HINT: Record<PiercingType, string> = {
  none: '',
  attack: 'DPブレイク後のヒットの攻撃バフ枠に加算。スキルのヒット数が少ないほど大きく、10hit以上で5%。',
  break: 'DPブレイク前のヒットの攻撃バフ枠に加算。ヒット数が少ないほど大きく、10hit以上で5%。',
  blast: 'スキルの破壊率バフに加算。ヒット数が多いほど大きく、10hit以上で設定値そのまま。',
  drive: 'スキル攻撃1hitあたりのOD増加(2.5%)に加算。ヒット数が多いほど大きく、10hit以上で設定値そのまま。通常攻撃には効かない。',
};
const STAT_LABEL: [keyof Stats, string][] = [['power', '力'], ['dex', '器用'], ['vit', '体力'], ['spi', '精神'], ['int', '知性'], ['luck', '運']];

interface Props {
  settings: SettingsMap;
  onChange: (next: SettingsMap) => void;
  /** 編成中のスタイル(「編成中だけ表示」用) */
  partyStyleIds: string[];
  exportText: () => string;
  onImport: (text: string) => string;
}

export default function StyleSettingsPage({ settings, onChange, partyStyleIds, exportText, onImport }: Props) {
  const [character, setCharacter] = useState(characters[0]);
  const [onlyParty, setOnlyParty] = useState(false);
  const [message, setMessage] = useState('');

  const rows = onlyParty ? styleList.filter((s) => partyStyleIds.includes(s.id)) : stylesOf(character);

  const patch = (id: string, fn: (s: StyleSetting) => StyleSetting) => {
    onChange({ ...settings, [id]: fn(settingFor(settings, id)) });
  };
  const copyToCharacter = (id: string, ch: string) => {
    const src = settingFor(settings, id);
    const next = { ...settings };
    for (const s of stylesOf(ch)) next[s.id] = { ...src, stats: { ...src.stats } };
    onChange(next);
    setMessage(`${ch}の全スタイルに同じ値を入れました`);
  };
  const reset = (id: string) => {
    const next = { ...settings };
    delete next[id];
    onChange(next);
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([exportText()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hbr-simulator-settings.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000); // スマホは開始が遅いことがある
  };

  return (
    <div className="settings-page">
      <div className="card">
        <h2>スタイル設定</h2>
        <p className="note">
          スタイルごとの能力値・HP/DP・攻撃バフなどをここで管理します。変更はすぐ編成中のキャラに反映され、このブラウザに保存されます。
          値を入れていないスタイルは初期値(能力値{DEFAULT_SETTING.stats.power}、HP/DP {DEFAULT_SETTING.hp.toLocaleString('ja-JP')})です。
        </p>
        <div className="row">
          <CharacterSelect characters={characters} value={character} disabled={onlyParty} onChange={(c) => { if (c) setCharacter(c); }} />
          <label className="check"><input type="checkbox" checked={onlyParty} onChange={(e) => setOnlyParty(e.target.checked)} />編成中のスタイルだけ表示</label>
          <button onClick={download}>設定を書き出す</button>
          <label className="file">設定を読み込む
            <input type="file" accept="application/json,.json" onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try { setMessage(onImport(await f.text())); } catch (err) { setMessage(err instanceof SyntaxError ? '読み込めないファイルです' : (err as Error).message); }
              e.target.value = '';
            }} />
          </label>
        </div>
        {message && <p className="note" role="status">{message}</p>}
      </div>

      {rows.length === 0 && <p className="empty">表示するスタイルがありません(編成でスタイルを選ぶと、ここに出ます)</p>}

      {rows.map((r) => {
        const s = settingFor(settings, r.id);
        const edited = r.id in settings;
        return (
          <article key={r.id} className={`card style-row ${edited ? 'edited' : ''}`}>
            <div className="style-head">
              <span className={`rarity r-${r.rarity}`}>{r.rarity}</span>
              <b>{r.display}</b>
              <span className="muted">{r.character}{r.element ? `　${r.element}属性` : ''}</span>
              <span className="spacer" />
              <button className="ghost" onClick={() => copyToCharacter(r.id, r.character)} title="このスタイルの値を、同じキャラの全スタイルにコピーします">同キャラの全スタイルへコピー</button>
              <button className="ghost" disabled={!edited} onClick={() => reset(r.id)}>初期値に戻す</button>
            </div>
            <div className="stat-grid">
              {STAT_LABEL.map(([k, label]) => (
                <label key={k}>{label}<Num value={s.stats[k]} width={72} onChange={(v) => patch(r.id, (x) => ({ ...x, stats: { ...x.stats, [k]: v } }))} /></label>
              ))}
              <label>HP<Num value={s.hp} width={84} onChange={(v) => patch(r.id, (x) => ({ ...x, hp: v }))} /></label>
              <label>DP<Num value={s.dp} width={84} onChange={(v) => patch(r.id, (x) => ({ ...x, dp: v }))} /></label>
              <label title="攻撃バフ枠に直接加算される値(%)">攻撃バフ(固定)%<Num value={s.passiveAtk} width={72} onChange={(v) => patch(r.id, (x) => ({ ...x, passiveAtk: v }))} /></label>
              <label title="スキルの破壊率に (1+値) で掛かる(%)">破壊率バフ%<Num value={s.destructionBonus} width={72} onChange={(v) => patch(r.id, (x) => ({ ...x, destructionBonus: v }))} /></label>
              <label title="アビリティによるターン開始時のSP回復の上乗せ">SP回復+<Num value={s.spRegenBonus} width={64} onChange={(v) => patch(r.id, (x) => ({ ...x, spRegenBonus: v }))} /></label>
              <label title="この凸数までのアビリティが有効になる(資料のアビリティ表に基づく)">開放した凸数
                <select value={Math.min(s.limitBreak, maxBreak(r.rarity))} onChange={(ev) => patch(r.id, (x) => ({ ...x, limitBreak: Number(ev.target.value) }))}>
                  {Array.from({ length: maxBreak(r.rarity) + 1 }, (_, n) => <option key={n} value={n}>{n === 0 ? '無凸(初期のみ)' : n === maxBreak(r.rarity) ? `${n}凸(すべて)` : `${n}凸`}</option>)}
                </select>
              </label>
              <label title="自分のスキルのOD増加が(1+この値%)倍になる。キャラ固有の分は自動で加わる">OD増加(自己)%<Num value={s.odSelfPct} width={64} onChange={(v) => patch(r.id, (x) => ({ ...x, odSelfPct: v }))} /></label>
              <label title="前衛にいるとき、前衛全員のスキルのOD増加が(1+この値%)倍になる。キャラ固有の分は自動で加わる">OD増加(全体)%<Num value={s.odAllPct} width={64} onChange={(v) => patch(r.id, (x) => ({ ...x, odAllPct: v }))} /></label>
            </div>
            <EquipmentEditor
              s={s}
              onChange={(fn) => patch(r.id, (x) => ({ ...x, equipment: fn(x.equipment) }))}
            />
            <details className="abilities">
              <summary>スキル・アビリティ({styleEntries(r.id).length + masterEntries(r.character).length}件)</summary>
              <AbilityList entries={[...styleEntries(r.id), ...masterEntries(r.character)]} limitBreak={Math.min(s.limitBreak, maxBreak(r.rarity))} />
            </details>
            {(r.ability || r.ability3) && (
              <p className="note ability">
                {r.ability && <>アビリティ: {r.ability}　</>}
                {r.ability3 && <>3凸: {r.ability3}</>}
              </p>
            )}
          </article>
        );
      })}

    </div>
  );
}

function EquipmentEditor({ s, onChange }: { s: StyleSetting; onChange: (fn: (e: EquipmentSetting) => EquipmentSetting) => void }) {
  const e = s.equipment;
  const total = (k: keyof Stats) => s.stats[k] + e.statBonus[k];
  return (
    <details className="equip" open={e.ring >= 0 || e.piercingType !== 'none' || e.otherAtk > 0 || Object.values(e.statBonus).some((v) => v) || e.hpBonus > 0 || e.dpBonus > 0}>
      <summary>装備</summary>
      <div className="stat-grid sel">
        <label>属性リング
          <select value={e.ring} onChange={(ev) => onChange((x) => ({ ...x, ring: Number(ev.target.value) }))}>
            <option value={-1}>なし</option>
            {RING_BONUS.map((b, i) => <option key={i} value={i}>+{i}(攻撃バフ{Math.round(b * 100)}%)</option>)}
          </select>
        </label>
        <label>ピアスの種類
          <select value={e.piercingType} onChange={(ev) => onChange((x) => ({ ...x, piercingType: ev.target.value as PiercingType }))}>
            {(Object.keys(PIERCING_LABEL) as PiercingType[]).map((k) => <option key={k} value={k}>{PIERCING_LABEL[k]}</option>)}
          </select>
        </label>
        <label title="ピアスの値(%)。15 / 12 / 10 などを入力">ピアスの値%(15 / 12 / 10)<Num value={e.piercingRate} width={72} onChange={(v) => onChange((x) => ({ ...x, piercingRate: v }))} /></label>
        <label title="チェーンなど、攻撃バフ枠に直接加算される装備(%)">その他アクセサリの攻撃バフ%<Num value={e.otherAtk} width={72} onChange={(v) => onChange((x) => ({ ...x, otherAtk: v }))} /></label>
        <label title="チェーン等の装備による破壊率上昇(%)。スキルの破壊率バフに加算(総攻撃など一部のスキルには効かない)">チェーン等の破壊率バフ%<Num value={e.chainDestruction} width={72} onChange={(v) => onChange((x) => ({ ...x, chainDestruction: v }))} /></label>
      </div>
      {e.piercingType !== 'none' && <p className="note">{PIERCING_HINT[e.piercingType]}</p>}
      <p className="note">装備による能力値・HP・DPの加算(平らな値)。上の欄はスタイル自体の値で、戦闘では合計が使われます。</p>
      <div className="stat-grid">
        {STAT_LABEL.map(([k, label]) => (
          <label key={k}>{label}+<Num value={e.statBonus[k]} width={72} onChange={(v) => onChange((x) => ({ ...x, statBonus: { ...x.statBonus, [k]: v } }))} /></label>
        ))}
        <label>HP+<Num value={e.hpBonus} width={84} onChange={(v) => onChange((x) => ({ ...x, hpBonus: v }))} /></label>
        <label>DP+<Num value={e.dpBonus} width={84} onChange={(v) => onChange((x) => ({ ...x, dpBonus: v }))} /></label>
      </div>
      <p className="stat-line total">
        戦闘での能力値:
        {STAT_LABEL.map(([k, label]) => <span key={k}>{label}<b>{total(k)}</b></span>)}
        <span>HP<b>{(s.hp + e.hpBonus).toLocaleString('ja-JP')}</b></span>
        <span>DP<b>{(s.dp + e.dpBonus).toLocaleString('ja-JP')}</b></span>
      </p>
    </details>
  );
}
