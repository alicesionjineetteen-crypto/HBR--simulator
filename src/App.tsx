import { useMemo, useState } from 'react';
import { catalog, enemyList } from './data/index.ts';
import {
  activateOd, cloneState, createMember, endOdAction, endTurn, maxOdLevel, normalAttack, startTurn, useSkill as castSkill,
} from './engine/battle.ts';
import type { BattleState, Member, SkillResult, Stats } from './engine/battle.ts';
import { CSV_CASE, csvCase, emptyBattle } from './presets.ts';

// ───────── 表示用の定義 ─────────

const LABEL: Record<string, string> = {
  skillAtk: 'スキル攻撃バフ', elemAtk: '属性スキル攻撃バフ', charge: 'チャージ', elemField: '属性フィールド',
  shingan: '心眼', critPower: 'クリ威力', elemCritPower: '属性クリ威力', critRate: 'クリ確率', combo: '連撃',
  token: 'トークン', buffEnhance: 'バフ強化', debuffEnhance: 'デバフ強化',
  defDown: '防御ダウン', defDownPerm: '防御ダウン(永続)', elemDefDown: '属性防御ダウン', elemDefDownPerm: '属性防御ダウン(永続)',
  dpDefDown: 'DP防御ダウン', weak: '脆弱', weakPerm: '脆弱(永続)', resistDown: '耐性ダウン', resistDownShort: '耐性ダウン(短期)',
  jinx: '厄(能力値−20)', hacking: 'ハッキング(能力値−100)',
};
const ALLY_ICONS = ['skillAtk', 'elemAtk', 'charge', 'elemField', 'shingan', 'critPower', 'elemCritPower', 'critRate', 'combo', 'token', 'buffEnhance', 'debuffEnhance'];
const ENEMY_ICONS = ['defDown', 'defDownPerm', 'elemDefDown', 'elemDefDownPerm', 'dpDefDown', 'weak', 'weakPerm', 'resistDown', 'resistDownShort', 'jinx', 'hacking'];
const STAT_LABEL: [keyof Stats, string][] = [['power', '力'], ['dex', '器用'], ['vit', '体力'], ['spi', '精神'], ['int', '知性'], ['luck', '運']];
const AFFINITY_KEYS = ['斬', '突', '打', '火', '氷', '雷', '光', '闇', '無'];

const yen = (n: number) => Math.round(n).toLocaleString('ja-JP');
const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;
const fmtEffect = (icon: string, v: number) => (icon === 'jinx' || icon === 'hacking' ? `−${v}` : pct(v));

// ───────── 小さな部品 ─────────

function Num({ value, onChange, step = 1, width }: { value: number; onChange: (v: number) => void; step?: number; width?: number }) {
  return (
    <input
      type="number" className="num" step={step} value={Number.isFinite(value) ? value : 0} style={width ? { width } : undefined}
      onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
    />
  );
}

function Chips({ pool, tone }: { pool: Member['pool']; tone: 'buff' | 'debuff' }) {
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

function Bar({ value, max, tone }: { value: number; max: number; tone: string }) {
  const w = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={`bar ${tone}`} role="img" aria-label={`${yen(value)} / ${yen(max)}`}>
      <i style={{ width: `${w}%` }} />
    </div>
  );
}

// ───────── アプリ本体 ─────────

export default function App() {
  const [state, setState] = useState<BattleState>(() => csvCase());
  const [history, setHistory] = useState<BattleState[]>([]);
  const [last, setLast] = useState<{ skill: string; caster: string; crit: boolean; r: SkillResult } | null>(null);
  const [error, setError] = useState('');
  const [enemyMax, setEnemyMax] = useState({ dp: 55_000_000, hp: 1_000_000_000 });

  // 行動フォーム
  const [casterId, setCasterId] = useState('m1');
  const [skillName, setSkillName] = useState(CSV_CASE.skill);
  const [query, setQuery] = useState('');
  const [onlyUser, setOnlyUser] = useState(false);
  const [skillLevel, setSkillLevel] = useState(CSV_CASE.skillLevel);
  const [orbEnhance, setOrbEnhance] = useState(CSV_CASE.orbEnhance);
  const [crit, setCrit] = useState(false);
  const [debuffFirst, setDebuffFirst] = useState(true);
  const [odInterrupt, setOdInterrupt] = useState(true);
  // 効果の手動追加
  const [addTarget, setAddTarget] = useState('enemy');
  const [addIcon, setAddIcon] = useState('defDown');
  const [addValue, setAddValue] = useState(30);
  const [addTurns, setAddTurns] = useState(3);
  // 敵の検索
  const [enemyQuery, setEnemyQuery] = useState('');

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
  const loadCase = () => {
    setState(csvCase()); setHistory([]); setLast(null); setError('');
    setCasterId('m1'); setSkillName(CSV_CASE.skill); setSkillLevel(CSV_CASE.skillLevel); setOrbEnhance(CSV_CASE.orbEnhance); setCrit(false);
    setEnemyMax({ dp: 55_000_000, hp: 1_000_000_000 });
  };
  const loadEmpty = () => {
    const s = emptyBattle();
    setState(s); setHistory([]); setLast(null); setError(''); setCasterId('m1'); setEnemyMax({ dp: s.enemy.dp, hp: s.enemy.hp });
  };

  const caster = state.members.find((m) => m.id === casterId) ?? state.members[0];
  const skills = useMemo(() => {
    const all = Array.from(catalog.skills.values());
    const q = query.trim();
    return all
      .filter((s) => (q ? s.name.includes(q) || (s.user ?? '').includes(q) : true))
      .filter((s) => (onlyUser && caster ? s.user === caster.name : true))
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'))
      .slice(0, 300);
  }, [query, onlyUser, caster?.name]);
  const picked = catalog.skills.get(skillName);
  const odMax = maxOdLevel(state.od.gauge);
  const enemies = useMemo(() => {
    const q = enemyQuery.trim();
    return enemyList.filter((e) => (q ? e.name.includes(q) : true)).slice(0, 200);
  }, [enemyQuery]);

  const cast = () =>
    guard(() => {
      if (!caster) throw new Error('キャラがいません');
      const { state: next, result } = castSkill(state, {
        casterId: caster.id, skill: skillName, skillLevel, orbEnhance, crit, debuffFirst,
      }, catalog);
      commit(next, { skill: skillName, caster: caster.name, crit, r: result });
    });

  return (
    <div className="app">
      <header className="top">
        <h1>ヘブバン バトルシミュレータ</h1>
        <div className="top-actions">
          <button onClick={loadCase} title="HBR計算機Ver.4.36.13の入力条件を読み込む。平均ダメージが10,081,021になる">検証ケースを読み込む</button>
          <button onClick={loadEmpty}>空の状態から始める</button>
          <button disabled={!history.length} onClick={() => { setState(history[history.length - 1]); setHistory((h) => h.slice(0, -1)); setLast(null); }}>
            ひとつ戻す
          </button>
        </div>
      </header>

      {/* ステータス帯: ターン・SP・ODゲージ */}
      <section className="strip" aria-label="戦況">
        <div className="strip-cell">
          <span className="k">ターン</span>
          <b className="big">{state.turn}</b>
        </div>
        <div className="strip-cell">
          <span className="k">SP</span>
          <b className="big sp">{state.sp}</b>
          <span className="stepper">
            <button aria-label="SPを1減らす" onClick={() => edit((s) => { s.sp = Math.max(0, s.sp - 1); })}>−</button>
            <button aria-label="SPを1増やす" onClick={() => edit((s) => { s.sp = Math.min(s.config.spCap, s.sp + 1); })}>＋</button>
          </span>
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
          <button onClick={() => commit(startTurn(state))} title={`SP +${state.config.spPerTurn + state.members.reduce((a, m) => a + m.spRegenBonus, 0)}(OD中は回復しない)`}>ターン開始</button>
          <button onClick={() => commit(endTurn(state))} title="バフ・デバフの残りターンが1減る(OD中は減らない)">ターン終了</button>
        </div>
      </section>

      {error && <p className="error" role="alert">{error}</p>}

      <main className="cols">
        {/* ── 味方 ── */}
        <section className="col" aria-label="味方">
          <h2>味方</h2>
          {state.members.map((m) => (
            <article key={m.id} className={`card member ${m.id === casterId ? 'selected' : ''}`}>
              <div className="card-head">
                <input className="name" value={m.name} aria-label="キャラ名" onChange={(e) => edit((s) => { s.members.find((x) => x.id === m.id)!.name = e.target.value; })} />
                <button className="ghost" onClick={() => setCasterId(m.id)}>{m.id === casterId ? '行動中' : '行動させる'}</button>
                {state.members.length > 1 && (
                  <button className="ghost" aria-label={`${m.name}を外す`} onClick={() => { edit((s) => { s.members = s.members.filter((x) => x.id !== m.id); }); if (casterId === m.id) setCasterId(state.members.find((x) => x.id !== m.id)!.id); }}>外す</button>
                )}
              </div>
              <div className="stats">
                {STAT_LABEL.map(([k, label]) => (
                  <label key={k}>{label}<Num value={m.stats[k]} onChange={(v) => edit((s) => { s.members.find((x) => x.id === m.id)!.stats[k] = v; })} /></label>
                ))}
              </div>
              <div className="stats">
                <label title="アビリティ・アクセサリ等で攻撃バフ枠に直接加算される値">攻撃バフ(固定)%<Num value={+(m.passiveAtk * 100).toFixed(2)} onChange={(v) => edit((s) => { s.members.find((x) => x.id === m.id)!.passiveAtk = v / 100; })} /></label>
                <label title="ピアス等。スキルの破壊率に (1+値) で掛かる">破壊率バフ%<Num value={+(m.destructionBonus * 100).toFixed(2)} onChange={(v) => edit((s) => { s.members.find((x) => x.id === m.id)!.destructionBonus = v / 100; })} /></label>
                <label title="アビリティによるターン開始時のSP回復の上乗せ">SP回復+<Num value={m.spRegenBonus} onChange={(v) => edit((s) => { s.members.find((x) => x.id === m.id)!.spRegenBonus = v; })} /></label>
              </div>
              <Chips pool={m.pool} tone="buff" />
            </article>
          ))}
          {state.members.length < 6 && (
            <button className="wide" onClick={() => {
              const id = `m${Date.now() % 100000}`;
              edit((s) => { s.members.push(createMember({ id, name: `キャラ${s.members.length + 1}`, stats: { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 } })); });
            }}>キャラを追加</button>
          )}
        </section>

        {/* ── 行動・結果 ── */}
        <section className="col center" aria-label="行動と結果">
          <h2>行動</h2>
          <div className="card">
            <div className="row">
              <label>使用者
                <select value={caster?.id} onChange={(e) => setCasterId(e.target.value)}>
                  {state.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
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
              </p>
            )}
            <div className="row">
              <label>スキルLv<Num value={skillLevel} onChange={(v) => setSkillLevel(Math.max(1, Math.min(10, v)))} width={64} /></label>
              <label>宝珠強化<Num value={orbEnhance} onChange={(v) => setOrbEnhance(Math.max(0, Math.min(5, v)))} width={64} /></label>
              <label className="check"><input type="checkbox" checked={crit} onChange={(e) => setCrit(e.target.checked)} />クリティカル</label>
              <label className="check" title="「敵の防御力を下げ攻撃」型ならオン。「攻撃し、さらに下げる」型ならオフ"><input type="checkbox" checked={debuffFirst} onChange={(e) => setDebuffFirst(e.target.checked)} />デバフを攻撃の前に処理</label>
            </div>
            <div className="row">
              <button className="primary" onClick={cast}>スキルを使う</button>
              <button onClick={() => commit(normalAttack(state, true))} title="ダメージ計算は未対応。ODゲージだけ+7.5%">通常攻撃(OD+7.5%)</button>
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
              <button disabled={!state.od.active} onClick={() => commit(endOdAction(state))}>OD中の1行動を終える</button>
            </div>
          </div>

          {last && (
            <div className="card result" aria-live="polite">
              <p className="who">{last.caster}　{last.skill}{last.crit ? '　クリティカル' : ''}</p>
              {last.r.breakdown ? (
                <>
                  <p className="dmg"><b>{yen(last.r.damage)}</b><span>ダメージ(ブレ幅1.0の平均)</span></p>
                  <p className="split">
                    DP {yen(last.r.dpDamage)}　HP {yen(last.r.hpDamage)}　OD +{last.r.odGain.toFixed(1)}%　{last.r.broke ? 'DPブレイク' : ''}
                  </p>
                  <table className="ladder">
                    <tbody>
                      <tr><th>スキル効果値</th><td>{last.r.breakdown.skillPower.toFixed(1)}</td></tr>
                      <tr><th>宝珠分</th><td>+{last.r.breakdown.orb.toFixed(1)}</td></tr>
                      <tr><th>耐性/弱点</th><td>×{last.r.affinity.toFixed(3)}</td></tr>
                      <tr><th>OD倍率</th><td>×{last.r.breakdown.odMult}</td></tr>
                      <tr><th>攻撃バフ枠</th><td>×{last.r.breakdown.atkFrame.toFixed(4)}</td></tr>
                      {last.crit && <tr><th>クリティカル</th><td>×{last.r.breakdown.critMult.toFixed(3)}</td></tr>}
                      <tr><th>防御デバフ+脆弱</th><td>×{(1 + last.r.breakdown.defDebuff).toFixed(4)}</td></tr>
                      <tr><th>連撃</th><td>×{(1 + last.r.breakdown.combo).toFixed(2)}</td></tr>
                      <tr><th>スキルの破壊率</th><td>{pct(last.r.breakdown.skillDestruction)}</td></tr>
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
                    <p className="check-line">HBR計算機の値 {yen(CSV_CASE.expectedAverage)} との差 {pct(last.r.damage / CSV_CASE.expectedAverage - 1, 2)}(検証ケース読み込み直後の条件のとき)</p>
                  )}
                </>
              ) : (
                <p className="split">攻撃を伴わないスキルです。</p>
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
            <h3>効果を手動で追加</h3>
            <div className="row">
              <label>対象
                <select value={addTarget} onChange={(e) => { setAddTarget(e.target.value); setAddIcon(e.target.value === 'enemy' ? 'defDown' : 'skillAtk'); }}>
                  <option value="enemy">敵</option>
                  {state.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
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
            <div className="row">
              <input className="grow" value={enemyQuery} placeholder="敵を探す(名前の一部)" onChange={(e) => setEnemyQuery(e.target.value)} />
            </div>
            <select size={5} className="skill-list" aria-label="敵一覧" value={enemies.some((x) => x.name === state.enemy.name) ? state.enemy.name : ''} onChange={(e) => {
              const rec = enemyList.find((x) => x.name === e.target.value);
              if (!rec) return;
              edit((s) => {
                s.enemy = { ...s.enemy, name: rec.name, stat: rec.stat, dp: rec.dp, hp: rec.hp, dr: rec.dr, destructionCap: rec.destructionCap,
                  destruction: rec.initialDestruction ?? 1, affinity: { ...rec.affinity } };
              });
              setEnemyMax({ dp: rec.dp, hp: rec.hp });
            }}>
              {enemies.map((e) => <option key={e.name} value={e.name}>{e.name}</option>)}
            </select>
            <p className="note">{state.enemy.name}</p>
            <div className="meter"><span>DP</span><Bar value={state.enemy.dp} max={enemyMax.dp} tone="dp" /><b>{yen(state.enemy.dp)}</b></div>
            <div className="meter"><span>HP</span><Bar value={state.enemy.hp} max={enemyMax.hp} tone="hp" /><b>{yen(state.enemy.hp)}</b></div>
            <p className="note">破壊率 {pct(state.enemy.destruction, 1)}(上限 {pct(state.enemy.destructionCap, 0)})</p>
            <div className="stats two">
              <label>能力値<Num value={state.enemy.stat} onChange={(v) => edit((s) => { s.enemy.stat = v; })} /></label>
              <label>DP<Num value={state.enemy.dp} step={100000} onChange={(v) => { edit((s) => { s.enemy.dp = v; }); setEnemyMax((m) => ({ ...m, dp: Math.max(m.dp, v) })); }} /></label>
              <label>HP<Num value={state.enemy.hp} step={1000000} onChange={(v) => { edit((s) => { s.enemy.hp = v; }); setEnemyMax((m) => ({ ...m, hp: Math.max(m.hp, v) })); }} /></label>
              <label title="敵の破壊率係数。スキルの破壊率 = 消費SP相当値×係数(大/特大など)×この値%">破壊率係数<Num value={state.enemy.dr} onChange={(v) => edit((s) => { s.enemy.dr = v; })} /></label>
            </div>
            <h3>弱点・耐性の倍率</h3>
            <div className="stats aff">
              {AFFINITY_KEYS.map((k) => (
                <label key={k}>{k}<Num value={state.enemy.affinity[k] ?? 1} step={0.25} onChange={(v) => edit((s) => { s.enemy.affinity[k] = v; })} /></label>
              ))}
            </div>
            <h3>敵にかかっている効果</h3>
            <Chips pool={state.enemy.pool} tone="debuff" />
          </article>

          <article className="card settings">
            <h3>設定</h3>
            <div className="stats">
              <label title="ターン開始時の基本回復量">SP回復/ターン<Num value={state.config.spPerTurn} onChange={(v) => edit((s) => { s.config.spPerTurn = v; })} /></label>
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
