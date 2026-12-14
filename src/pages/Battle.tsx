import { useEffect, useMemo, useState } from 'react';
import { catalog, characters, exEnemies, masterEntries, styleById, styleEntries, stylesOf } from '../data/index.ts';
import type { EnemyRecord } from '../data/index.ts';
import {
  FRONT_SIZE, activateOd, cloneState, endOdAction, endTurn, enemyAttack, maxOdLevel, normalAttack, startBattle, startTurn, swapMembers,
  useSkill as castSkill,
} from '../engine/battle.ts';
import type { BattleState, Member, SkillResult, TakenResult } from '../engine/battle.ts';
import { CSV_CASE, csvCase, emptyBattle } from '../presets.ts';
import { blankMember, setCharacter, setStyle, syncSettings } from '../party.ts';
import { loadCustomEnemy, saveCustomEnemy, settingFor } from '../settings.ts';
import type { CustomEnemy, SettingsMap } from '../settings.ts';
import { AbilityList, Bar, Chips, LABEL, Num, pct, yen } from '../ui.tsx';

const ALLY_ICONS = ['skillAtk', 'elemAtk', 'charge', 'elemField', 'shingan', 'critPower', 'elemCritPower', 'critRate', 'comboXL', 'comboL', 'comboM', 'comboS', 'token', 'buffEnhance', 'debuffEnhance'];
const ENEMY_ICONS = ['defDown', 'defDownPerm', 'elemDefDown', 'elemDefDownPerm', 'dpDefDown', 'weak', 'weakPerm', 'resistDown', 'resistDownShort', 'jinx', 'hacking'];
const AFFINITY_KEYS = ['斬', '突', '打', '火', '氷', '雷', '光', '闇', '無'];
const STAT_SHORT: [keyof Member['stats'], string][] = [['power', '力'], ['dex', '器用'], ['vit', '体力'], ['spi', '精神'], ['int', '知性'], ['luck', '運']];

const PIERCE_SHORT: Record<string, string> = { attack: 'アタックピアス', break: 'ブレイクピアス', blast: 'ブラストピアス', drive: 'ドライブピアス' };
const equipSummary = (m: Member) => {
  const e = m.equipment;
  const parts: string[] = [];
  if (e.ringPct > 0) parts.push(`属性リング${Math.round(e.ringPct * 100)}%`);
  if (e.piercing.type !== 'none') parts.push(`${PIERCE_SHORT[e.piercing.type]}${e.piercing.rate}%`);
  if (e.otherAtk > 0) parts.push(`その他アクセ${+(e.otherAtk * 100).toFixed(1)}%`);
  return parts.join(' / ');
};

const slotLabel = (i: number) => (i < FRONT_SIZE ? `前衛${i + 1}` : `後衛${i - FRONT_SIZE + 1}`);

interface Props {
  settings: SettingsMap;
  onPartyChange: (styleIds: string[]) => void;
}

export default function Battle({ settings, onPartyChange }: Props) {
  const [state, setState] = useState<BattleState>(() => csvCase());
  const [history, setHistory] = useState<BattleState[]>([]);
  const [last, setLast] = useState<{ skill: string; caster: string; crit: boolean; r: SkillResult } | null>(null);
  const [taken, setTaken] = useState<TakenResult[] | null>(null);
  const [error, setError] = useState('');
  const [enemyMax, setEnemyMax] = useState({ dp: 55_000_000, hp: 1_000_000_000 });
  const [enemyMode, setEnemyMode] = useState<'ex' | 'custom'>('custom');
  const [customEnemy, setCustomEnemy] = useState<CustomEnemy>(() => loadCustomEnemy());

  const [casterId, setCasterId] = useState('m1');
  const [skillName, setSkillName] = useState(CSV_CASE.skill);
  const [query, setQuery] = useState('');
  const [onlyUser, setOnlyUser] = useState(false);
  const [skillLevel, setSkillLevel] = useState(CSV_CASE.skillLevel);
  const [orbEnhance, setOrbEnhance] = useState(CSV_CASE.orbEnhance);
  const [crit, setCrit] = useState(false);
  const [allyId, setAllyId] = useState('');
  const [debuffFirst, setDebuffFirst] = useState(true);
  const [odInterrupt, setOdInterrupt] = useState(true);
  const [atkKind, setAtkKind] = useState<'single' | 'all'>('single');
  const [atkTarget, setAtkTarget] = useState('');
  const [atkPower, setAtkPower] = useState(1);
  const [addTarget, setAddTarget] = useState('enemy');
  const [addIcon, setAddIcon] = useState('defDown');
  const [addValue, setAddValue] = useState(30);
  const [addTurns, setAddTurns] = useState(3);

  // 設定画面の変更を編成中のキャラに反映する
  useEffect(() => { setState((s) => syncSettings(s, settings)); }, [settings]);
  useEffect(() => { onPartyChange(state.members.map((m) => m.styleId).filter((x): x is string => !!x)); }, [state.members, onPartyChange]);

  const front = state.members.slice(0, FRONT_SIZE);
  const actable = front.filter((m) => !m.acted && m.hp > 0);
  useEffect(() => {
    if (!actable.some((m) => m.id === casterId)) setCasterId(actable[0]?.id ?? front[0]?.id ?? '');
  }, [state.members, casterId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!front.some((m) => m.id === atkTarget)) setAtkTarget(front[0]?.id ?? '');
  }, [state.members, atkTarget]); // eslint-disable-line react-hooks/exhaustive-deps

  const caster = state.members.find((m) => m.id === casterId);
  const commit = (next: BattleState, entry?: typeof last) => {
    setHistory((h) => [...h.slice(-49), state]);
    setState(next);
    if (entry !== undefined) setLast(entry);
    setError('');
  };
  const edit = (fn: (s: BattleState) => void) => {
    const s = cloneState(state);
    fn(s);
    setState(s);
  };
  const guard = (fn: () => void) => {
    try { fn(); } catch (e) { setError((e as Error).message); }
  };
  const undo = () => { setState(history[history.length - 1]); setHistory((h) => h.slice(0, -1)); setLast(null); setTaken(null); };

  const loadCase = () => {
    setState(csvCase()); setHistory([]); setLast(null); setTaken(null); setError(''); setEnemyMode('custom');
    setCasterId('m1'); setSkillName(CSV_CASE.skill); setSkillLevel(CSV_CASE.skillLevel); setOrbEnhance(CSV_CASE.orbEnhance); setCrit(false);
    setEnemyMax({ dp: 55_000_000, hp: 1_000_000_000 });
  };
  const loadEmpty = () => {
    const s = syncSettings(emptyBattle(), settings);
    applyCustomTo(s, customEnemy);
    setState(s); setHistory([]); setLast(null); setTaken(null); setError(''); setEnemyMode('custom'); setCasterId('m1');
    setEnemyMax({ dp: customEnemy.dp, hp: customEnemy.hp });
  };

  // ── 敵 ──
  const applyCustomTo = (s: BattleState, c: CustomEnemy) => {
    s.enemy = { ...s.enemy, name: c.name, stat: c.stat, dp: c.dp, hp: c.hp, dr: c.dr, destructionCap: c.destructionCap, destruction: 1,
      affinity: { ...c.affinity }, threshold: c.threshold, ratio: c.ratio, baseDamage: c.baseDamage };
  };
  const toCustom = (s: BattleState, max = enemyMax): CustomEnemy => ({
    name: s.enemy.name, stat: s.enemy.stat, dp: max.dp, hp: max.hp, dr: s.enemy.dr, destructionCap: s.enemy.destructionCap,
    affinity: { ...s.enemy.affinity }, threshold: s.enemy.threshold, ratio: s.enemy.ratio, baseDamage: s.enemy.baseDamage,
  });
  const editCustom = (fn: (s: BattleState) => void, max = enemyMax) => {
    const s = cloneState(state);
    fn(s);
    setState(s);
    const c = toCustom(s, max);
    setCustomEnemy(c);
    saveCustomEnemy(c);
  };
  const chooseMode = (mode: 'ex' | 'custom') => {
    setEnemyMode(mode);
    if (mode === 'custom') {
      edit((s) => applyCustomTo(s, customEnemy));
      setEnemyMax({ dp: customEnemy.dp, hp: customEnemy.hp });
    } else if (exEnemies[0]) loadEx(exEnemies[0]);
  };
  const loadEx = (rec: EnemyRecord) => {
    edit((s) => {
      s.enemy = { ...s.enemy, name: rec.name, stat: rec.stat, dp: rec.dp, hp: rec.hp, dr: rec.dr, destructionCap: rec.destructionCap,
        destruction: rec.initialDestruction ?? 1, affinity: { ...rec.affinity }, threshold: rec.threshold ?? 1000, ratio: rec.ratioMaxMin ?? 10 };
    });
    setEnemyMax({ dp: rec.dp, hp: rec.hp });
  };
  const resetEnemyHp = () => edit((s) => { s.enemy.dp = enemyMax.dp; s.enemy.hp = enemyMax.hp; s.enemy.destruction = 1; });

  // ── スキル ──
  const skills = useMemo(() => {
    const all = Array.from(catalog.skills.values());
    const q = query.trim();
    return all
      .filter((s) => (q ? s.name.includes(q) || (s.user ?? '').includes(q) : true))
      .filter((s) => (onlyUser && caster?.character ? s.user === caster.character : true))
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'))
      .slice(0, 300);
  }, [query, onlyUser, caster?.character]);
  const picked = catalog.skills.get(skillName);
  const odMax = maxOdLevel(state.od.gauge);
  const needsAlly = !!picked?.effects?.some((e) => e.kind === 'sp' && (e.target.t === 'single' || e.target.t === 'singleOther'));

  const cast = () =>
    guard(() => {
      if (!caster) throw new Error('行動するキャラがいません');
      const { state: next, result } = castSkill(state, { casterId: caster.id, skill: skillName, skillLevel, orbEnhance, crit, debuffFirst, allyTargetId: allyId || undefined }, catalog);
      commit(next, { skill: skillName, caster: caster.name, crit, r: result });
    });
  const attack = () =>
    guard(() => {
      const { state: next, results } = enemyAttack(state, { kind: atkKind, targetId: atkTarget, power: atkPower });
      commit(next); setTaken(results);
    });

  // ── 編成 ──
  const slots = Array.from({ length: 6 }, (_, i) => state.members[i] ?? null);
  const changeCharacter = (m: Member, ch: string) => edit((s) => {
    const t = s.members.find((x) => x.id === m.id)!;
    setCharacter(t, ch || null, settings, slotLabel(s.members.indexOf(t)));
  });
  const changeStyle = (m: Member, id: string) => edit((s) => { setStyle(s.members.find((x) => x.id === m.id)!, id || null, settings); });
  const addMember = () => edit((s) => {
    const id = `m${Date.now() % 1_000_000}`;
    s.members.push(syncSettings({ ...s, members: [blankMember(id, `キャラ${s.members.length + 1}`)] }, settings).members[0]);
  });
  const removeMember = (id: string) => edit((s) => { s.members = s.members.filter((x) => x.id !== id); });

  const allActed = front.length > 0 && front.every((m) => m.acted || m.hp <= 0);

  return (
    <div>
      <div className="battle-tools">
        <button onClick={loadCase} title="HBR計算機Ver.4.36.13の入力条件を読み込む。平均ダメージが10,081,021になる">検証ケースを読み込む</button>
        <button onClick={loadEmpty}>前衛3・後衛3の空の編成から始める</button>
        <button disabled={!history.length} onClick={undo}>ひとつ戻す</button>
      </div>

      {/* ステータス帯 */}
      <section className="strip" aria-label="戦況">
        <div className="strip-cell"><span className="k">ターン</span><b className="big">{state.turn}</b></div>
        <div className="strip-cell">
          <span className="k">バトル開始時</span>
          {state.started
            ? <b className="started">適用済み</b>
            : <button onClick={() => guard(() => commit(startBattle(state)))} title="「バトル開始時」「初戦開始時」のアビリティ(SP・ODゲージ・期間つきバフ)を適用する。編成を決めてから1回押す">アビリティを適用</button>}
        </div>
        <div className="strip-cell od-cell">
          <span className="k">ODゲージ {state.od.active && <em className="od-on">OD{state.od.level}中 残り行動{state.od.actionsLeft}</em>}</span>
          <div className="od" role="img" aria-label={`ODゲージ ${state.od.gauge.toFixed(1)}%`}>
            {[0, 1, 2].map((i) => {
              const fill = Math.max(0, Math.min(100, state.od.gauge - i * 100));
              return <div key={i} className="od-seg"><i style={{ width: `${fill}%` }} /><span>{i + 1}</span></div>;
            })}
          </div>
          <b className="od-num">{state.od.gauge.toFixed(1)}%</b>
        </div>
        <div className="strip-cell turn-ctl">
          <button onClick={() => commit(startTurn(state))} title={`前衛のSP +${state.config.spPerTurn}(アビリティぶんは上乗せ)。OD中は回復しない。「ターン開始時」のアビリティも発動する`}>ターン開始</button>
          <button onClick={() => commit(endTurn(state))} title="バフ・デバフの残りターンが1減り、前衛が再び行動できる(OD中は何も起きない)">ターン終了</button>
        </div>
      </section>

      {error && <p className="error" role="alert">{error}</p>}

      <main className="cols">
        {/* ── 編成 ── */}
        <section className="col" aria-label="編成">
          <h2>編成</h2>
          {slots.map((m, i) => (
            <div key={m?.id ?? `empty${i}`}>
              {i === 0 && <h3 className="row-title">前衛(1ターンに各1行動・被弾する)</h3>}
              {i === FRONT_SIZE && <h3 className="row-title">後衛(行動も被弾もしない)</h3>}
              {m ? (
                <article className={`card member ${i < FRONT_SIZE ? 'front' : 'back'} ${m.id === casterId ? 'selected' : ''}`}>
                  <div className="card-head">
                    <span className="slot">{slotLabel(i)}</span>
                    {i < FRONT_SIZE && <span className={`badge ${m.acted ? 'done' : 'ready'}`}>{m.hp <= 0 ? '戦闘不能' : m.acted ? '行動済み' : '未行動'}</span>}
                    <span className="spacer" />
                    <select className="swap" aria-label={`${slotLabel(i)}の入れ替え`} value="" onChange={(e) => e.target.value && guard(() => commit(swapMembers(state, m.id, e.target.value)))}>
                      <option value="">入れ替え…</option>
                      {state.members.filter((x) => x.id !== m.id).map((x) => <option key={x.id} value={x.id}>{slotLabel(state.members.indexOf(x))} {x.name}</option>)}
                    </select>
                    {state.members.length > 1 && <button className="ghost" aria-label={`${m.name}を外す`} onClick={() => removeMember(m.id)}>外す</button>}
                  </div>
                  <div className="pick">
                    <label>キャラ
                      <select value={m.character ?? ''} onChange={(e) => changeCharacter(m, e.target.value)}>
                        <option value="">(未選択)</option>
                        {characters.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </label>
                    <label>スタイル
                      <select value={m.styleId ?? ''} disabled={!m.character} onChange={(e) => changeStyle(m, e.target.value)}>
                        {!m.character && <option value="">先にキャラを選択</option>}
                        {m.character && stylesOf(m.character).map((s) => <option key={s.id} value={s.id}>{s.display}</option>)}
                      </select>
                    </label>
                  </div>
                  <div className="sp-line">
                    <span className="k">SP</span><b className="sp">{m.sp}</b><small>/{m.spCap}</small>
                    <span className="stepper">
                      <button aria-label={`${m.name}のSPを1減らす`} onClick={() => edit((s) => { s.members.find((x) => x.id === m.id)!.sp -= 1; })}>−</button>
                      <button aria-label={`${m.name}のSPを1増やす`} onClick={() => edit((s) => { const t = s.members.find((x) => x.id === m.id)!; t.sp = Math.min(t.spCap, t.sp + 1); })}>＋</button>
                    </span>
                    {m.element && <span className="badge">{m.element}属性</span>}
                  </div>
                  <p className="stat-line">
                    {STAT_SHORT.map(([k, label]) => <span key={k}>{label}<b>{m.stats[k]}</b></span>)}
                  </p>
                  {equipSummary(m) && <p className="note equip-line">装備: {equipSummary(m)}</p>}
                  <div className="meter"><span>DP</span><Bar value={m.dp} max={m.maxDp} tone="dp" /><b>{yen(m.dp)}</b></div>
                  <div className="meter"><span>HP</span><Bar value={m.hp} max={m.maxHp} tone="hp" /><b>{yen(m.hp)}</b></div>
                  <details className="abilities">
                    <summary>アビリティ(反映中の効果 {m.abilities.length}件)</summary>
                    <AbilityList entries={[...styleEntries(m.styleId), ...masterEntries(m.character)]} limitBreak={settingFor(settings, m.styleId).limitBreak} />
                  </details>
                  <Chips pool={m.pool} tone="buff" />
                </article>
              ) : (
                <article className="card empty-slot">
                  <span className="slot">{slotLabel(i)}</span>
                  <button className="wide" disabled={i !== state.members.length} onClick={addMember}>{i === state.members.length ? 'キャラを追加' : '空き'}</button>
                </article>
              )}
            </div>
          ))}
          <p className="note">能力値・HP/DPは「スタイル設定」ページで管理します。</p>
        </section>

        {/* ── 行動・結果 ── */}
        <section className="col center" aria-label="行動と結果">
          <h2>行動</h2>
          <div className="card">
            <div className="actors" role="radiogroup" aria-label="行動するキャラ">
              {front.map((m, i) => (
                <button key={m.id} role="radio" aria-checked={m.id === casterId} disabled={m.acted || m.hp <= 0}
                  className={`actor ${m.id === casterId ? 'on' : ''}`} onClick={() => setCasterId(m.id)}>
                  <small>{slotLabel(i)}　SP{m.sp}</small>{m.name}{m.acted ? '(済)' : ''}
                </button>
              ))}
            </div>
            {allActed && <p className="note">前衛の行動が終わりました。敵の攻撃を受けて「ターン終了」へ進めます。ODゲージがあれば、OD発動で前衛がもう一度行動できます。</p>}
            <div className="row">
              <label className="grow">スキルを探す
                <input value={query} placeholder="スキル名・使用者名の一部" onChange={(e) => setQuery(e.target.value)} />
              </label>
              <label className="check"><input type="checkbox" checked={onlyUser} onChange={(e) => setOnlyUser(e.target.checked)} />使用者のスキルだけ</label>
            </div>
            <select size={8} className="skill-list" value={skillName} aria-label="スキル一覧" onChange={(e) => setSkillName(e.target.value)}>
              {skills.map((s) => (
                <option key={s.name} value={s.name}>{s.name}　SP{s.sp}{s.spDerived ? '(推定)' : ''}{s.hitWeights.length ? `　${s.hits}hit` : ''}</option>
              ))}
              {!skills.some((s) => s.name === skillName) && picked && <option value={picked.name}>{picked.name}　SP{picked.sp}</option>}
            </select>
            {picked && (
              <p className="note">
                {picked.user ?? '使用者不明'}　消費SP {picked.sp}{picked.spDerived ? '(閾値からの推定値)' : `(相当値 ${picked.spEquiv})`}
                {picked.note && picked.note !== 'なし' ? `　${picked.note}` : ''}
                {(catalog.grants.get(picked.name) ?? []).length > 0 && `　付与: ${(catalog.grants.get(picked.name) ?? []).map((g) => LABEL[g.icon] ?? g.icon).join('・')}`}
                {picked.effects && picked.effects.length > 0 && '　SP・ODゲージの効果あり'}
                {picked.minSp !== undefined && `　SP${picked.minSp}以上で使用可`}
                {picked.usesMax !== undefined && `　使用回数${picked.usesMax}回まで`}
              </p>
            )}
            {needsAlly && (
              <div className="row">
                <label>SPを上げる味方
                  <select value={allyId} onChange={(e) => setAllyId(e.target.value)}>
                    <option value="">(選んでください)</option>
                    {state.members.map((m, i) => <option key={m.id} value={m.id}>{slotLabel(i)} {m.name}(SP{m.sp})</option>)}
                  </select>
                </label>
              </div>
            )}
            <div className="row">
              <label>スキルLv<Num value={skillLevel} onChange={(v) => setSkillLevel(Math.max(1, Math.min(10, v)))} width={64} /></label>
              <label>宝珠強化<Num value={orbEnhance} onChange={(v) => setOrbEnhance(Math.max(0, Math.min(5, v)))} width={64} /></label>
              <label className="check"><input type="checkbox" checked={crit} onChange={(e) => setCrit(e.target.checked)} />クリティカル</label>
              <label className="check" title="「敵の防御力を下げ攻撃」型ならオン。「攻撃し、さらに下げる」型ならオフ"><input type="checkbox" checked={debuffFirst} onChange={(e) => setDebuffFirst(e.target.checked)} />デバフを攻撃の前に処理</label>
            </div>
            <div className="row">
              <button className="primary" disabled={!caster} onClick={cast}>{caster ? `${caster.name}がスキルを使う` : 'スキルを使う'}</button>
              <button disabled={!caster} onClick={() => guard(() => {
                if (!caster) return;
                const s = cloneState(state);
                const m = s.members.find((x) => x.id === caster.id)!;
                if (s.members.indexOf(m) >= FRONT_SIZE) throw new Error(`${m.name}は後衛のため行動できません`);
                if (m.acted) throw new Error(`${m.name}は今回の行動ターンに行動済みです`);
                m.acted = true;
                commit(normalAttack(s, true));
              })} title="ダメージ計算は未対応。ODゲージだけ+7.5%">通常攻撃(OD+7.5%)</button>
            </div>
          </div>

          <div className="card">
            <div className="row">
              <b>OD発動</b>
              {[1, 2, 3].map((lv) => (
                <button key={lv} disabled={state.od.active || odMax < lv} onClick={() => guard(() => commit(activateOd(state, odInterrupt, lv as 1 | 2 | 3)))}>
                  OD{lv}　−{lv * 100}%
                </button>
              ))}
              <label className="check"><input type="checkbox" checked={odInterrupt} onChange={(e) => setOdInterrupt(e.target.checked)} />行動中に割り込む(OD後は敵ターン)</label>
              <button disabled={!state.od.active} onClick={() => commit(endOdAction(state))}>OD中の1行動ターンを終える</button>
            </div>
            <p className="note">OD中は前衛3人が各1行動できます。「行動前に発動」なら、OD後にもう一度味方ターンになります。</p>
          </div>

          {last && (
            <div className="card result" aria-live="polite">
              <p className="who">{last.caster}　{last.skill}{last.crit ? '　クリティカル' : ''}</p>
              {last.r.breakdown ? (
                <>
                  <p className="dmg"><b>{yen(last.r.damage)}</b><span>ダメージ(ブレ幅1.0の平均)</span></p>
                  <p className="split">DP {yen(last.r.dpDamage)}　HP {yen(last.r.hpDamage)}　OD +{last.r.odGain.toFixed(1)}%　{last.r.broke ? 'DPブレイク' : ''}</p>
                  <table className="ladder">
                    <tbody>
                      <tr><th>スキル効果値</th><td>{last.r.breakdown.skillPower.toFixed(1)}</td></tr>
                      <tr><th>宝珠分</th><td>+{last.r.breakdown.orb.toFixed(1)}</td></tr>
                      <tr><th>耐性/弱点</th><td>×{last.r.affinity.toFixed(3)}</td></tr>
                      <tr><th>OD倍率</th><td>×{last.r.breakdown.odMult}</td></tr>
                      <tr><th>攻撃バフ枠{last.r.breakdown.equipAtk > 0 && <small>(装備+{pct(last.r.breakdown.equipAtk, 0)}を含む)</small>}</th><td>×{last.r.breakdown.atkFrame.toFixed(4)}</td></tr>
                      {(last.r.breakdown.pierceDp > 0 || last.r.breakdown.pierceHp > 0) && (
                        <tr><th>ピアス(攻撃)</th><td>DP中 +{pct(last.r.breakdown.pierceDp)} / HP中 +{pct(last.r.breakdown.pierceHp)}</td></tr>
                      )}
                      {last.crit && <tr><th>クリティカル</th><td>×{last.r.breakdown.critMult.toFixed(3)}</td></tr>}
                      <tr><th>防御デバフ+脆弱</th><td>×{(1 + last.r.breakdown.defDebuff).toFixed(4)}</td></tr>
                      <tr><th>連撃<small>(追加ヒットを含め全{last.r.breakdown.totalHits}hit)</small></th><td>×{(1 + last.r.breakdown.combo).toFixed(2)}</td></tr>
                      <tr><th>OD増加<small>({last.r.breakdown.totalHits}hit × {last.r.breakdown.odPerHit.toFixed(2)}%{last.r.breakdown.drive > 0 ? `、ドライブ+${pct(last.r.breakdown.drive)}を含む` : ''})</small></th><td>+{last.r.odGain.toFixed(2)}%</td></tr>
                      <tr><th>スキルの破壊率{(last.r.breakdown.blast > 0 || last.r.breakdown.chain > 0) && <small>(ブラスト+{pct(last.r.breakdown.blast)} チェーン+{pct(last.r.breakdown.chain)}を含む)</small>}</th><td>{pct(last.r.breakdown.skillDestruction)}</td></tr>
                    </tbody>
                  </table>
                  <details>
                    <summary>ヒットごとのダメージ({last.r.breakdown.perHit.length}hit)</summary>
                    <table className="hits">
                      <thead><tr><th>#</th><th>ダメージ</th><th>DP破壊</th><th>破壊率</th></tr></thead>
                      <tbody>
                        {last.r.breakdown.perHit.map((h, i) => (
                          <tr key={i}><td>{i + 1}</td><td>{yen(h.damage)}</td><td>{h.broken ? '済' : '—'}</td><td>{pct(h.destruction, 1)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                  {last.skill === CSV_CASE.skill && last.r.damage > 0 && (
                    <p className="check-line">HBR計算機の値 {yen(CSV_CASE.expectedAverage)} との差 {pct(last.r.damage / CSV_CASE.expectedAverage - 1, 2)}。OD増加量はHBR計算機の32.50%と一致するはずです(検証ケース読み込み直後の条件のとき)</p>
                  )}
                </>
              ) : <p className="split">攻撃を伴わないスキルです。</p>}
              {last.r.notes.length > 0 && (
                <ul className="notes">{last.r.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              )}
              {last.r.grants.length > 0 && (
                <p className="grants">
                  付与:{' '}
                  {last.r.grants.map((g, i) => (
                    <span key={i} className={`chip ${g.side === 'enemy' ? 'debuff' : 'buff'}`}><span>{LABEL[g.icon] ?? g.icon}</span><b>{pct(g.value)}</b></span>
                  ))}
                </p>
              )}
            </div>
          )}

          <div className="card">
            <h3>敵の攻撃(前衛が受ける)</h3>
            <div className="row">
              <label>種類
                <select value={atkKind} onChange={(e) => setAtkKind(e.target.value as 'single' | 'all')}>
                  <option value="single">単体(前衛の1人)</option>
                  <option value="all">全体(前衛3人)</option>
                </select>
              </label>
              {atkKind === 'single' && (
                <label>対象
                  <select value={atkTarget} onChange={(e) => setAtkTarget(e.target.value)}>
                    {front.map((m, i) => <option key={m.id} value={m.id}>{slotLabel(i)} {m.name}</option>)}
                  </select>
                </label>
              )}
              <label>攻撃倍率<Num value={atkPower} step={0.1} width={72} onChange={setAtkPower} /></label>
              <button onClick={attack}>敵が攻撃する</button>
            </div>
            <p className="note">防御は 単体=(体力×2+精神)/3、全体=(体力+精神×2)/3。ダメージの基準値と閾値は敵の欄で設定します。</p>
            {taken && (
              <table className="hits taken">
                <thead><tr><th>対象</th><th>防御値</th><th>被ダメ倍率</th><th>ダメージ</th><th>DP</th><th>HP</th></tr></thead>
                <tbody>
                  {taken.map((r) => (
                    <tr key={r.id}><td>{r.name}</td><td>{r.defStat.toFixed(0)}</td><td>{r.fixedOne ? '1固定' : `×${r.multiplier.toFixed(2)}`}</td><td>{yen(r.damage)}</td><td>{yen(r.dpDamage)}</td><td>{yen(r.hpDamage)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="card">
            <h3>効果を手動で追加</h3>
            <div className="row">
              <label>対象
                <select value={addTarget} onChange={(e) => { setAddTarget(e.target.value); setAddIcon(e.target.value === 'enemy' ? 'defDown' : 'skillAtk'); }}>
                  <option value="enemy">敵</option>
                  {state.members.map((m, i) => <option key={m.id} value={m.id}>{slotLabel(i)} {m.name}</option>)}
                </select>
              </label>
              <label>種類
                <select value={addIcon} onChange={(e) => setAddIcon(e.target.value)}>
                  {(addTarget === 'enemy' ? ENEMY_ICONS : ALLY_ICONS).map((k) => <option key={k} value={k}>{LABEL[k]}</option>)}
                </select>
              </label>
              <label>{addIcon === 'jinx' || addIcon === 'hacking' ? '能力値の低下量' : '効果値%'}<Num value={addValue} onChange={setAddValue} width={72} /></label>
              <label>ターン(0=永続)<Num value={addTurns} onChange={setAddTurns} width={64} /></label>
              <button onClick={() => edit((s) => {
                const e = { id: `man${Date.now()}`, icon: addIcon, value: addIcon === 'jinx' || addIcon === 'hacking' ? addValue : addValue / 100, turns: addTurns > 0 ? addTurns : null };
                if (addTarget === 'enemy') s.enemy.pool.add(e);
                else s.members.find((m) => m.id === addTarget)?.pool.add(e);
              })}>追加</button>
            </div>
          </div>

          <div className="card">
            <h3>ログ</h3>
            {state.log.length === 0 ? <p className="empty">まだ行動していません</p> : (
              <ol className="log">{[...state.log].reverse().map((l, i) => <li key={i}>{l}</li>)}</ol>
            )}
          </div>
        </section>

        {/* ── 敵 ── */}
        <section className="col" aria-label="敵">
          <h2>敵</h2>
          <article className="card enemy">
            <div className="tabs" role="tablist" aria-label="敵の種類">
              <button role="tab" aria-selected={enemyMode === 'ex'} className={enemyMode === 'ex' ? 'on' : ''} onClick={() => chooseMode('ex')}>異時層EX</button>
              <button role="tab" aria-selected={enemyMode === 'custom'} className={enemyMode === 'custom' ? 'on' : ''} onClick={() => chooseMode('custom')}>仮想敵(自由設定)</button>
            </div>

            {enemyMode === 'ex' && (
              <>
                <select size={6} className="skill-list" aria-label="異時層EXの敵" value={state.enemy.name} onChange={(e) => { const r = exEnemies.find((x) => x.name === e.target.value); if (r) loadEx(r); }}>
                  {exEnemies.map((e) => <option key={e.name} value={e.name}>{e.name}</option>)}
                </select>
                <p className="note">数値を変えたいときは「仮想敵にコピー」で自由設定に移せます。</p>
                <button onClick={() => { const c = toCustom(state); setCustomEnemy(c); saveCustomEnemy(c); setEnemyMode('custom'); }}>この敵を仮想敵にコピー</button>
              </>
            )}

            <p className="note">{state.enemy.name}</p>
            <div className="meter"><span>DP</span><Bar value={state.enemy.dp} max={enemyMax.dp} tone="dp" /><b>{yen(state.enemy.dp)}</b></div>
            <div className="meter"><span>HP</span><Bar value={state.enemy.hp} max={enemyMax.hp} tone="hp" /><b>{yen(state.enemy.hp)}</b></div>
            <p className="note">破壊率 {pct(state.enemy.destruction, 1)}(上限 {pct(state.enemy.destructionCap, 0)})　<button className="ghost" onClick={resetEnemyHp}>DP・HP・破壊率を戻す</button></p>

            {enemyMode === 'custom' ? (
              <>
                <label className="block">名前<input value={state.enemy.name} onChange={(e) => editCustom((s) => { s.enemy.name = e.target.value; })} /></label>
                <div className="stats two">
                  <label>能力値<Num value={state.enemy.stat} onChange={(v) => editCustom((s) => { s.enemy.stat = v; })} /></label>
                  <label title="敵の破壊率係数。スキルの破壊率 = 消費SP相当値×係数(大/特大など)×この値%">破壊率係数<Num value={state.enemy.dr} onChange={(v) => editCustom((s) => { s.enemy.dr = v; })} /></label>
                  <label>DP(最大)<Num value={enemyMax.dp} step={100000} onChange={(v) => { const m = { ...enemyMax, dp: v }; setEnemyMax(m); editCustom((s) => { s.enemy.dp = v; }, m); }} /></label>
                  <label>HP(最大)<Num value={enemyMax.hp} step={1000000} onChange={(v) => { const m = { ...enemyMax, hp: v }; setEnemyMax(m); editCustom((s) => { s.enemy.hp = v; }, m); }} /></label>
                  <label>破壊率上限<Num value={state.enemy.destructionCap} step={0.5} onChange={(v) => editCustom((s) => { s.enemy.destructionCap = v; })} /></label>
                </div>
                <h3>弱点・耐性の倍率</h3>
                <div className="stats aff">
                  {AFFINITY_KEYS.map((k) => (
                    <label key={k}>{k}<Num value={state.enemy.affinity[k] ?? 1} step={0.25} onChange={(v) => editCustom((s) => { s.enemy.affinity[k] = v; })} /></label>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p className="note">
                  能力値 {state.enemy.stat}　破壊率係数 {state.enemy.dr}　弱点・耐性 {AFFINITY_KEYS.map((k) => `${k}${state.enemy.affinity[k] ?? 1}`).join(' ')}
                </p>
              </>
            )}

            <h3>敵の攻撃の設定</h3>
            <div className="stats two">
              <label title="能力値の差がこの値に達すると、被ダメージが最大/1固定になる">閾値<Num value={state.enemy.threshold} onChange={(v) => (enemyMode === 'custom' ? editCustom : edit)((s) => { s.enemy.threshold = v; })} /></label>
              <label title="敵の最大ダメージ ÷ 最低ダメージ">最大/最低の倍率<Num value={state.enemy.ratio} onChange={(v) => (enemyMode === 'custom' ? editCustom : edit)((s) => { s.enemy.ratio = v; })} /></label>
              <label title="被ダメ倍率が1倍のときのダメージ。データに無いので手入力">基準ダメージ<Num value={state.enemy.baseDamage} step={100} onChange={(v) => (enemyMode === 'custom' ? editCustom : edit)((s) => { s.enemy.baseDamage = v; })} /></label>
            </div>

            <h3>敵にかかっている効果</h3>
            <Chips pool={state.enemy.pool} tone="debuff" />
          </article>

          <article className="card settings">
            <h3>設定</h3>
            <div className="stats">
              <label title="前衛がターン開始時に回復するSP(アビリティの上乗せは別)">SP回復/ターン(前衛)<Num value={state.config.spPerTurn} onChange={(v) => edit((s) => { s.config.spPerTurn = v; })} /></label>
              <label title="後衛がターン開始時に回復するSP。「後衛のSPを毎ターン+1」というアビリティがあるため、既定は0">SP回復/ターン(後衛)<Num value={state.config.spPerTurnBack} onChange={(v) => edit((s) => { s.config.spPerTurnBack = v; })} /></label>
              <label title="「確率で」発動するアビリティやスキル効果を、発動させるか">確率で発動する効果
                <select value={state.config.chanceMode} onChange={(e) => edit((s) => { s.config.chanceMode = e.target.value as 'never' | 'always'; })}>
                  <option value="never">発動しない</option>
                  <option value="always">必ず発動する</option>
                </select>
              </label>
              <label title="データに持続ターンが無いため、付与時の既定値">効果の持続T<Num value={state.config.defaultTurns} onChange={(v) => edit((s) => { s.config.defaultTurns = v; })} /></label>
              <label>戦闘の種類
                <select value={state.config.battleType} onChange={(e) => edit((s) => { s.config.battleType = e.target.value as 'scoreAttackEx' | 'other'; })}>
                  <option value="other">通常</option>
                  <option value="scoreAttackEx">スコアタEX</option>
                </select>
              </label>
            </div>
          </article>
        </section>
      </main>
    </div>
  );
}
