import { useEffect, useMemo, useState } from 'react';
import { catalog, characters, exEnemies, masterEntries, styleById, styleEntries, stylesOf } from '../data/index.ts';
import type { EnemyRecord } from '../data/index.ts';
import {
  FRONT_SIZE, activateOd, cloneState, maxOdLevel, moveMember, orderPlans, runRound, startBattle, startTurn, swapMembers,
} from '../engine/battle.ts';
import { resonanceEffects, resonanceList, spToOd, attackUsesBonus } from '../engine/resonance.ts';
import { MOTIVATION } from '../engine/states.ts';
import { scopeOf } from '../engine/targets.ts';
import { isLocked } from '../engine/linking.ts';
import BurstEstimate from './BurstEstimate.tsx';
import Optimizer from './Optimizer.tsx';
import PartySets from './PartySets.tsx';
import type { PartySet } from './PartySets.tsx';
import PartyBoard from './PartyBoard.tsx';
import Records from './Records.tsx';
import { resonanceMatch } from '../resonanceMatch.ts';
import { MODE_OWNER, activateMode, deactivateMode, setTactics } from '../engine/battle.ts';
import type { BattleState, EnemyPlan, Member, Plan, RoundEntry, SkillResult, TakenResult } from '../engine/battle.ts';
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
  if (e.destructionBuff > 0) parts.push(`チェーン等の破壊率+${+(e.destructionBuff * 100).toFixed(1)}%`);
  return parts.join(' / ');
};

const slotLabel = (i: number) => (i < FRONT_SIZE ? `前衛${i + 1}` : `後衛${i - FRONT_SIZE + 1}`);
const planLabel = (p: Plan) => (p.kind === 'pass' ? '行動しない' : p.kind === 'normal' ? '通常攻撃' : p.skill ?? '');

interface Props {
  settings: SettingsMap;
  onPartyChange: (styleIds: string[]) => void;
}

/** 1つのスキル使用の結果(ダメージ・内訳・ヒットごとの経過) */
function ResultView({ e }: { e: RoundEntry }) {
  const r: SkillResult | undefined = e.result;
  return (
    <div className="result-entry">
      <p className="who">{e.name}　{e.label}</p>
      {!r ? <p className="split">{e.label === '通常攻撃' ? 'ODゲージ +7.5%(ダメージ計算は未対応)' : '行動しました'}</p> : r.breakdown ? (
        <>
          <p className="dmg"><b>{yen(r.damage)}</b><span>ダメージ(ブレ幅1.0の平均)</span></p>
          <p className="split">DP {yen(r.dpDamage)}　HP {yen(r.hpDamage)}　OD +{r.odGain.toFixed(1)}%　{r.broke ? 'DPブレイク' : ''}</p>
          <details>
            <summary>内訳・ヒットごとのダメージ({r.breakdown.perHit.length}hit)</summary>
            <table className="ladder">
              <tbody>
                <tr><th>スキル効果値</th><td>{r.breakdown.skillPower.toFixed(1)}</td></tr>
                <tr><th>宝珠分</th><td>+{r.breakdown.orb.toFixed(1)}</td></tr>
                <tr><th>耐性/弱点</th><td>×{r.affinity.toFixed(3)}</td></tr>
                <tr><th>OD倍率</th><td>×{r.breakdown.odMult}</td></tr>
                <tr><th>攻撃バフ枠{(r.breakdown.equipAtk > 0 || r.breakdown.abilityAtk > 0) && <small>(装備+{pct(r.breakdown.equipAtk, 0)}・アビリティ+{pct(r.breakdown.abilityAtk, 0)}を含む)</small>}</th><td>×{r.breakdown.atkFrame.toFixed(4)}</td></tr>
                {(r.breakdown.pierceDp > 0 || r.breakdown.pierceHp > 0) && <tr><th>ピアス(攻撃)</th><td>DP中 +{pct(r.breakdown.pierceDp)} / HP中 +{pct(r.breakdown.pierceHp)}</td></tr>}
                <tr><th>消費SP<small>(消費SP軽減のアビリティ後)</small></th><td>{r.breakdown.spCost}</td></tr>
                <tr><th>クリティカル率<small>(表示用)</small></th><td>{r.breakdown.critRate.toFixed(1)}%</td></tr>
                <tr><th>防御デバフ+脆弱</th><td>×{(1 + r.breakdown.defDebuff).toFixed(4)}</td></tr>
                <tr><th>連撃<small>(追加ヒットを含め全{r.breakdown.totalHits}hit)</small></th><td>×{(1 + r.breakdown.combo).toFixed(2)}</td></tr>
                <tr><th>OD増加<small>({r.breakdown.totalHits}hit × {r.breakdown.odPerHit.toFixed(2)}%{r.breakdown.drive > 0 ? `、ドライブ+${pct(r.breakdown.drive)}を含む` : ''})</small></th><td>+{r.odGain.toFixed(2)}%</td></tr>
                <tr><th>スキルの破壊率{(r.breakdown.blast > 0 || r.breakdown.chain > 0 || r.breakdown.abilityDestruction > 0) && <small>(ブラスト+{pct(r.breakdown.blast)} チェーン+{pct(r.breakdown.chain)} アビリティ+{pct(r.breakdown.abilityDestruction)}を含む)</small>}</th><td>{pct(r.breakdown.skillDestruction)}</td></tr>
              </tbody>
            </table>
            <table className="hits">
              <thead><tr><th>#</th><th>ダメージ</th><th>DP破壊</th><th>破壊率</th></tr></thead>
              <tbody>
                {r.breakdown.perHit.map((h, i) => <tr key={i}><td>{i + 1}</td><td>{yen(h.damage)}</td><td>{h.broken ? '済' : '—'}</td><td>{pct(h.destruction, 1)}</td></tr>)}
              </tbody>
            </table>
          </details>
          {e.label === CSV_CASE.skill && r.damage > 0 && (
            <p className="check-line">HBR計算機の値 {yen(CSV_CASE.expectedAverage)} との差 {pct(r.damage / CSV_CASE.expectedAverage - 1, 2)}(検証ケースの条件のとき)</p>
          )}
        </>
      ) : <p className="split">攻撃を伴わないスキルです。</p>}
      {r && r.notes.length > 0 && <ul className="notes">{r.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      {r && r.grants.length > 0 && (
        <p className="grants">
          付与:{' '}
          {r.grants.map((g, i) => <span key={i} className={`chip ${g.side === 'enemy' ? 'debuff' : 'buff'}`}><span>{LABEL[g.icon] ?? g.icon}</span><b>{pct(g.value)}</b></span>)}
        </p>
      )}
    </div>
  );
}

export default function Battle({ settings, onPartyChange }: Props) {
  const [state, setState] = useState<BattleState>(() => csvCase());
  const [history, setHistory] = useState<BattleState[]>([]);
  const [round, setRound] = useState<{ entries: RoundEntry[]; taken: TakenResult[] | null; notes: string[]; turnEnded: boolean; turn: number } | null>(null);
  const [error, setError] = useState('');
  const [showRecords, setShowRecords] = useState(false);
  const [generalized, setGeneralized] = useState(false); // 別スタイルの専用も選べるようにする
  const [enemyMax, setEnemyMax] = useState({ dp: 55_000_000, hp: 1_000_000_000 });
  const [enemyMode, setEnemyMode] = useState<'ex' | 'custom'>('custom');
  const [customEnemy, setCustomEnemy] = useState<CustomEnemy>(() => loadCustomEnemy());

  // 今のターンの行動の予定(キャラのID → 予定)。「行動開始」で実行される
  const [plans, setPlans] = useState<Record<string, Plan>>({});
  const [enemyPlan, setEnemyPlan] = useState<EnemyPlan>({ attack: true, kind: 'single', power: 1 });
  const [casterId, setCasterId] = useState('m1');
  const [skillName, setSkillName] = useState(CSV_CASE.skill);
  const [query, setQuery] = useState('');
  const [onlyUser, setOnlyUser] = useState(false);
  const [skillLevel, setSkillLevel] = useState(CSV_CASE.skillLevel);
  const [orbEnhance, setOrbEnhance] = useState(CSV_CASE.orbEnhance);
  const [crit, setCrit] = useState(false);
  const [allyId, setAllyId] = useState('');
  const [debuffFirst, setDebuffFirst] = useState(true);
  const [addTarget, setAddTarget] = useState('enemy');
  const [addIcon, setAddIcon] = useState('defDown');
  const [addValue, setAddValue] = useState(30);
  const [addTurns, setAddTurns] = useState(3);

  // 設定画面の変更を編成中のキャラに反映する
  useEffect(() => { setState((s) => syncSettings(s, settings)); }, [settings]);
  useEffect(() => { onPartyChange(state.members.map((m) => m.styleId).filter((x): x is string => !!x)); }, [state.members, onPartyChange]);

  const front = state.members.slice(0, FRONT_SIZE);
  useEffect(() => {
    if (!state.members.some((m) => m.id === casterId)) setCasterId(front[0]?.id ?? '');
    setPlans((p) => Object.fromEntries(Object.entries(p).filter(([id]) => state.members.some((m) => m.id === id)))); // 外したキャラの予定は消す
  }, [state.members]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setEnemyPlan((e) => (front.some((m) => m.id === e.targetId) ? e : { ...e, targetId: front[0]?.id }));
  }, [state.members]); // eslint-disable-line react-hooks/exhaustive-deps

  const caster = state.members.find((m) => m.id === casterId);
  const casterIdx = caster ? state.members.indexOf(caster) : -1;
  const commit = (next: BattleState) => {
    setHistory((h) => [...h.slice(-49), state]);
    setState(next);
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
  const undo = () => { setState(history[history.length - 1]); setHistory((h) => h.slice(0, -1)); setRound(null); setPlans({}); };

  const loadCase = () => {
    setState(csvCase()); setHistory([]); setRound(null); setPlans({}); setError(''); setEnemyMode('custom');
    setCasterId('m1'); setSkillName(CSV_CASE.skill); setSkillLevel(CSV_CASE.skillLevel); setOrbEnhance(CSV_CASE.orbEnhance); setCrit(false);
    setEnemyMax({ dp: 55_000_000, hp: 1_000_000_000 });
  };
  const loadEmpty = () => {
    const s = syncSettings(emptyBattle(), settings);
    applyCustomTo(s, customEnemy);
    setState(s); setHistory([]); setRound(null); setPlans({}); setError(''); setEnemyMode('custom'); setCasterId('m1');
    setEnemyMax({ dp: customEnemy.dp, hp: customEnemy.hp });
  };

  // 編成セットを呼び出すと戦闘は最初から。敵と戦闘の設定は今のものを引き継ぐ
  const loadParty = (set: PartySet) => guard(() => {
    if (state.records?.length && !window.confirm('今の戦闘を終了して、この編成で始め直しますか')) return;
    const s = syncSettings(emptyBattle(), settings);
    s.enemy = { ...cloneState(state).enemy, dp: enemyMax.dp, hp: enemyMax.hp, destruction: 1 };
    s.enemy.pool = emptyBattle().enemy.pool;
    s.config = { ...state.config };
    s.members = set.slots.map((slot, i) => {
      const m = syncSettings({ ...s, members: [blankMember(`m${i + 1}`, slot.name)] }, settings).members[0];
      if (slot.character) setCharacter(m, slot.character, settings, slotLabel(i));
      if (slot.styleId) setStyle(m, slot.styleId, settings);
      m.resonance = slot.resonance;
      m.orb = slot.orb;
      return m;
    });
    setState(set.tactics ? setTactics(s, set.tactics) : s);
    setHistory([]); setRound(null); setPlans({}); setError(''); setCasterId('m1');
  });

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
    const isBack = casterIdx >= FRONT_SIZE;
    return all
      .filter((s) => (q ? s.name.includes(q) || (s.user ?? '').includes(q) : true))
      .filter((s) => (onlyUser && caster?.character ? s.user === caster.character || !!s.orb : true) && (generalized || !caster || !isLocked(s.name, caster)))
      .filter((s) => !isBack || s.allowBack) // 後衛は、追撃でしか発動しないスキルだけ
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'))
      .slice(0, 300);
  }, [query, onlyUser, caster?.character, casterIdx, generalized]);
  const picked = catalog.skills.get(skillName);
  const odMax = maxOdLevel(state.od.gauge);
  const needsAlly = !!(picked && !picked.orb && catalog.grants.get(picked.name)?.some((g) => g.side !== 'enemy' && ['single', 'selfSingle'].includes(scopeOf(picked.name, g.icon) ?? ''))) || !!picked?.orb?.ally || !!picked?.allyPick || /ごきげんダンス/.test(picked?.name ?? '') || !!picked?.effects?.some((e) => e.kind === 'sp' && (e.target.t === 'single' || e.target.t === 'singleOther'));

  // ── 行動の予定 ──
  const nextUnplanned = (afterId: string) => {
    const order = state.members.slice(0, FRONT_SIZE).filter((m) => m.hp > 0);
    const rest = order.filter((m) => m.id !== afterId && !plans[m.id]);
    return rest[0]?.id;
  };
  const setPlan = (p: Plan) => {
    setPlans((cur) => ({ ...cur, [p.casterId]: p }));
    const nx = nextUnplanned(p.casterId);
    if (nx) setCasterId(nx);
    setError('');
  };
  const planSkill = () => guard(() => {
    if (!caster) throw new Error('行動するキャラがいません');
    const rec = catalog.skills.get(skillName);
    if (!rec) throw new Error('スキルを選んでください');
    if (casterIdx >= FRONT_SIZE && !rec.allowBack) throw new Error(`${caster.name}は後衛のため、このスキルは使えません`);
    if (needsAlly && !allyId) throw new Error('対象の味方を選んでください');
    setPlan({ casterId: caster.id, kind: 'skill', skill: skillName, skillLevel, orbEnhance, crit, debuffFirst, allyTargetId: allyId || undefined, odAfter: plans[caster.id]?.odAfter });
  });
  const clearPlan = (id: string) => setPlans((cur) => { const n = { ...cur }; delete n[id]; return n; });

  // 実行順(攻撃を伴わないスキルが先、そのあと左から)。予定のないキャラ・何もしないキャラは含めない
  const planList = Object.values(plans);
  const ordered = orderPlans(state, planList, catalog);
  const extraPhase = state.members.some((m) => m.extra && !m.acted);
  const needPlan = front.filter((m) => m.hp > 0 && !plans[m.id] && (!extraPhase || m.extra));
  const isSupport = (p: Plan) => p.kind === 'skill' && !!p.skill && !!catalog.skills.get(p.skill) && !(catalog.skills.get(p.skill)!.hitWeights.length > 0);
  const startRound = () => guard(() => {
    const { state: next, round: r } = runRound(state, planList, enemyPlan, catalog);
    commit(next);
    setRound({ ...r, turn: state.turn });
    setPlans({});
    if (r.turnEnded) setCasterId(next.members[0]?.id ?? '');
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

  return (
    <div>
      <div className="battle-tools">
        <button onClick={loadCase} title="HBR計算機Ver.4.36.13の入力条件を読み込む。1ターン目の行動を選んで「行動開始」すると、平均ダメージが10,081,021前後になる">検証ケースを読み込む</button>
        <button onClick={loadEmpty}>前衛3・後衛3の空の編成から始める</button>
        <button disabled={!history.length} onClick={undo}>ひとつ戻す</button>
        <button onClick={() => setShowRecords((v) => !v)}>{showRecords ? '行動記録を閉じる' : `行動記録・保存(${state.records?.length ?? 0})`}</button>
      </div>

      <PartySets
        current={{ slots: state.members.map((m) => ({ name: m.name, character: m.character ?? null, styleId: m.styleId ?? null, resonance: m.resonance, orb: m.orb })), tactics: state.tactics }}
        onLoad={loadParty}
      />

      <Optimizer state={state} catalog={catalog} />
      <BurstEstimate state={state} catalog={catalog} />

      {showRecords && (
        <Records
          current={{
            enemy: `${state.enemy.name}(DP ${enemyMax.dp.toLocaleString('ja-JP')} / HP ${enemyMax.hp.toLocaleString('ja-JP')})`,
            formation: state.members.map((m, i) => [
              `${i < 3 ? '前' : '後'} ${m.name}`, m.styleId && `${m.styleId} ${settingFor(settings, m.styleId).limitBreak}凸`,
              m.resonance && `共鳴:${m.resonance.name} ${m.resonance.level}凸`,
              m.orb?.defBoost && 'ディフェンスブースト', m.orb?.limiter && 'ダメージリミッター',
            ].filter(Boolean).join(' / ')),
            records: state.records ?? [],
          }}
        />
      )}

      {/* ステータス帯 */}
      <section className="strip" aria-label="戦況">
        <div className="strip-cell"><span className="k">ターン</span><b className="big">{state.turn}</b></div>
        <div className="strip-cell">
          <span className="k">開始の手順</span>
          <span className="steps">
            <button disabled={state.started} onClick={() => guard(() => commit(startBattle(state)))} title="「バトル開始時」「初戦開始時」のアビリティ(SP・ODゲージ・期間つきバフ)を適用する。編成を決めてから1回押す">{state.started ? 'バトル開始済み' : 'バトル開始'}</button>
            <button disabled={state.turnStarted || state.od.active} onClick={() => guard(() => commit(startTurn(state)))} title={`全員のSP回復(前衛+${state.config.spPerTurn}、後衛+${state.config.spPerTurnBack}。アビリティの上乗せは別)と「ターン開始時」のアビリティ。行動開始のあと、次のターンは自動で開始されます`}>{state.turnStarted ? 'ターン開始済み' : 'ターン開始'}</button>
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
      </section>

      {error && <p className="error" role="alert">{error}</p>}

      <section className="turn-panel" aria-label="このターンの行動">
        <PartyBoard
          members={state.members.map((m, i) => ({ id: m.id, slot: slotLabel(i), name: m.name, sp: m.sp, front: i < FRONT_SIZE, down: m.hp <= 0, planned: !!plans[m.id], action: plans[m.id] ? planLabel(plans[m.id]) : i < FRONT_SIZE ? '未選択' : '後衛' }))}
          selected={casterId}
          onSelect={setCasterId}
          onSwap={(x, y) => guard(() => commit(swapMembers(state, x, y)))}
        />
          {state.members.map((m) => {
            const t = (Object.keys(MODE_OWNER) as (keyof typeof MODE_OWNER)[]).find((k) => MODE_OWNER[k] === m.character);
            const run = (el?: string) => { try { commit(activateMode(state, m.id, t!, el)); } catch (e) { setError((e as Error).message); } };
            const badges = [
              m.extra && '追加ターン', m.extraQ && `追加ターン予約×${m.extraQ}`, m.stun && '行動不能',
              m.shadow && `影分身×${m.shadow}`, m.ogya && `オギャり 残${m.ogya}T`, m.ouka && '桜花の矢', (m.shimobe || m.resonance?.name === '忠義') && 'しもべ', m.motivation && `やる気:${m.motivation}`, m.omen && (m.omen === 'strong' ? '吉兆強化' : '吉兆'), ...(state.seals ?? []).filter((e) => m.element?.includes(e)).map((e) => `${e}の印Lv${state.members.filter((x) => x.element?.includes(e)).length}`), m.utahime && `歌姫の加護 残${m.utahime}T`,
              m.ep !== undefined && `EP${m.ep}`, m.tokens && `トークン${m.tokens}`, m.morale > 0 && `士気Lv${m.morale}`,
              m.mode && `${{ kishin: '鬼神', botsunyu: `没入(${m.mode.element ?? ''})`, kamui: '神威' }[m.mode.t]}${m.mode.turns ? ` 残${m.mode.turns}T` : ''}`,
            ].filter(Boolean) as string[];
            if (!t && !badges.length) return null;
            return (
              <div key={m.id}>
                {m.name}{badges.map((b) => <span key={b} style={{ marginLeft: 6, padding: '0 6px', border: '1px solid currentColor', borderRadius: 8, fontSize: '0.8em' }}>{b}</span>)}{' '}
                {t && m.mode && <button onClick={() => commit(deactivateMode(state, m.id))}>解除(OFF)</button>}
                {t === 'kishin' && <button onClick={() => run()}>鬼神化</button>}
                {t === 'botsunyu' && ['雷', '光', '闇'].map((el) => <button key={el} onClick={() => run(el)}>没入({el})</button>)}
                {t === 'kamui' && <><label>トークン<input type="number" min={0} max={10} value={m.tokens ?? 0} onChange={(e) => commit({ ...state, members: state.members.map((x) => (x.id === m.id ? { ...x, tokens: Number(e.target.value) } : x)) })} /></label><button onClick={() => run()}>神威化</button></>}
              </div>
            );
          })}

          <div className="card">
            <h3>{caster ? `${caster.name}の行動を選ぶ` : '行動を選ぶ'}</h3>
            {casterIdx >= FRONT_SIZE && <p className="note">後衛は行動できません。「追撃でのみ発動可能」なスキル(ネコジェット・シャテキなど)だけ、後衛でも選べます。</p>}
            <div className="row">
              <label className="grow">スキルを探す
                <input value={query} placeholder="スキル名・使用者名の一部" onChange={(e) => setQuery(e.target.value)} />
              </label>
              <label className="check"><input type="checkbox" checked={onlyUser} onChange={(e) => setOnlyUser(e.target.checked)} />使用者のスキルだけ</label>
              <label className="check"><input type="checkbox" checked={generalized} onChange={(e) => setGeneralized(e.target.checked)} />他スタイルの専用も表示(ジェネライズ用)</label>
            </div>
            <select size={8} className="skill-list" value={skillName} aria-label="スキル一覧" onChange={(e) => setSkillName(e.target.value)}>
              {skills.map((s) => (
                <option key={s.name} value={s.name}>{s.name}　SP{s.sp}{s.spDerived ? '(推定)' : ''}{s.hitWeights.length ? `　${s.hits}hit` : ''}</option>
              ))}
              {!skills.some((s) => s.name === skillName) && picked && casterIdx < FRONT_SIZE && <option value={picked.name}>{picked.name}　SP{picked.sp}</option>}
            </select>
            {picked && (
              <p className="note">
                {picked.user ?? '使用者不明'}　消費SP {picked.sp}{picked.spDerived ? '(閾値からの推定値)' : `(相当値 ${picked.spEquiv})`}
                {picked.note && picked.note !== 'なし' ? `　${picked.note}` : ''}
                {(catalog.grants.get(picked.name) ?? []).length > 0 && `　付与: ${(catalog.grants.get(picked.name) ?? []).map((g) => LABEL[g.icon] ?? g.icon).join('・')}`}
                {picked.effects && picked.effects.length > 0 && '　SP・ODゲージの効果あり'}
                {picked.minSp !== undefined && `　SP${picked.minSp}以上で使用可`}
                {picked.usesMax !== undefined && `　使用回数${picked.usesMax}回まで`}
                {picked.hitWeights.length === 0 && '　攻撃を伴わない(攻撃より先に発動)'}
              </p>
            )}
            {caster && (
              <div className="row">
                {([['defBoost', 'ディフェンスブースト'], ['limiter', 'ダメージリミッター']] as const).map(([k, label]) => (
                  <label key={k} className="check"><input type="checkbox" checked={!!caster.orb?.[k]} onChange={(e) => edit((s) => { const x = s.members.find((y) => y.id === caster.id)!; x.orb = { ...x.orb, [k]: e.target.checked }; })} />{label}</label>
                ))}
              </div>
            )}
            {caster && (
              <div className="row">
                <label>共鳴(サポート枠)
                  <select value={caster.resonance?.name ?? ''} onChange={(e) => edit((s) => { s.members.find((y) => y.id === caster.id)!.resonance = e.target.value ? { name: e.target.value, level: caster.resonance?.level ?? 0 } : undefined; })}>
                    <option value="">なし</option>
                    {resonanceList.map((r) => { const v = { name: r.name, level: 0 }; return <option key={r.name} value={r.name}>{r.name}{r.name === '忠義' || resonanceEffects(v).length || spToOd(v) || attackUsesBonus(v) ? '' : '(効果は未反映)'}</option>; })}
                  </select>
                </label>
                {caster.resonance && <label>凸<Num value={caster.resonance.level} onChange={(v) => edit((s) => { s.members.find((y) => y.id === caster.id)!.resonance = { name: caster.resonance!.name, level: Math.max(0, Math.min(4, Math.round(v))) }; })} width={48} /></label>}
              </div>
            )}
            {caster?.resonance && (() => {
              const res = caster.resonance!;
              const info = resonanceMatch(res.name, caster.element ?? null);
              const elements = info.holders.map((h) => `${h.label}: ${h.element ?? '不明'}`).join(' / ');
              return (
                <div>
                  <p>効果({res.level ? `${res.level}凸` : '無凸'}): {resonanceList.find((r) => r.name === res.name)?.levels[res.level]}</p>
                  {info.status === 'ok' && <p>属性一致: {info.matched.map((h) => h.label).join(' / ')}</p>}
                  {info.status === 'ng' && <p className="error">⚠ 属性が一致しません(本体: {caster.element} / {elements})</p>}
                  {info.status === 'unknown' && <p>属性を確認できません(本体のスタイルを選んでください)</p>}
                </div>
              );
            })()}
            {caster && (
              <div className="row">
                <label className="check"><input type="checkbox" checked={!!caster.shimobe} onChange={(e) => edit((s) => { s.members.find((y) => y.id === caster.id)!.shimobe = e.target.checked; })} />しもべ</label>
                <label>やる気
                  <select value={caster.motivation ?? ''} onChange={(e) => edit((s) => { s.members.find((y) => y.id === caster.id)!.motivation = (e.target.value || undefined) as keyof typeof MOTIVATION | undefined; })}>
                    <option value="">なし</option>
                    {Object.keys(MOTIVATION).map((k) => <option key={k}>{k}</option>)}
                  </select>
                </label>
                <label>吉兆
                  <select value={caster.omen ?? ''} onChange={(e) => edit((s) => { s.members.find((y) => y.id === caster.id)!.omen = (e.target.value || undefined) as 'normal' | 'strong' | undefined; })}>
                    <option value="">なし</option><option value="normal">吉兆</option><option value="strong">吉兆強化</option>
                  </select>
                </label>
              </div>
            )}
            {caster && picked?.stages && <p>今回は{(caster.uses[picked.name] ?? 0) + 1}回目の効果になります</p>}
            {needsAlly && (
              <div className="row">
                <label>対象の味方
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
              <button className="primary" disabled={!caster} onClick={planSkill}>{caster ? `${caster.name}の行動にする` : '行動にする'}</button>
              <button disabled={!caster || casterIdx >= FRONT_SIZE} onClick={() => caster && setPlan({ casterId: caster.id, kind: 'normal', odAfter: plans[caster.id]?.odAfter })} title="ダメージ計算は未対応。ODゲージ+7.5%">通常攻撃にする</button>
              <button disabled={!caster} onClick={() => caster && setPlan({ casterId: caster.id, kind: 'pass' })}>行動しない</button>
            </div>
          </div>

          <div className="card">
            <h3>2. 行動順を確かめて、行動開始</h3>
            <p className="note">上の行動欄の左から順に行動します。攻撃を伴わないスキルは、ダメージを与える行動より先に発動します。並び順と前衛・後衛は、行動開始まで、上の行動欄でドラッグか「入れ替え」で変えられます。</p>
            {planList.length === 0 ? <p className="empty">まだ行動が選ばれていません</p> : (
              <div className="scroll-x"><table className="hits order">
                <thead><tr><th>順</th><th>キャラ</th><th>行動</th><th></th><th>ODを割り込ませる</th><th></th></tr></thead>
                <tbody>
                  {[...ordered, ...planList.filter((p) => p.kind === 'pass')].map((p, n) => {
                    const idx = state.members.findIndex((m) => m.id === p.casterId);
                    const m = state.members[idx];
                    const back = idx >= FRONT_SIZE && !(p.skill && catalog.skills.get(p.skill)?.allowBack);
                    return (
                      <tr key={p.casterId} className={back ? 'bad' : ''}>
                        <td>{p.kind === 'pass' ? '—' : n + 1}</td>
                        <td>{slotLabel(idx)} {m?.name}</td>
                        <td>{planLabel(p)}{back && <small className="warn">　後衛のため実行できません</small>}</td>
                        <td>{p.kind === 'pass' ? '' : isSupport(p) ? <span className="pill ok">先行</span> : ''}</td>
                        <td>
                          {p.kind !== 'pass' && (
                            <select aria-label={`${m?.name}の行動のあとのOD`} value={p.odAfter ?? 0} disabled={state.od.active}
                              onChange={(e) => setPlans((cur) => ({ ...cur, [p.casterId]: { ...p, odAfter: (Number(e.target.value) || undefined) as 1 | 2 | 3 | undefined } }))}>
                              <option value={0}>なし</option>
                              {[1, 2, 3].map((lv) => <option key={lv} value={lv} disabled={odMax < lv}>OD{lv}</option>)}
                            </select>
                          )}
                        </td>
                        <td><button className="ghost" onClick={() => clearPlan(p.casterId)}>取り消す</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table></div>
            )}
            {!state.od.active && (
              <div className="enemy-plan">
                <b>敵の行動</b>
                <label className="check"><input type="checkbox" checked={enemyPlan.attack} onChange={(e) => setEnemyPlan({ ...enemyPlan, attack: e.target.checked })} />前衛を攻撃する</label>
                {enemyPlan.attack && (
                  <>
                    <label>種類
                      <select value={enemyPlan.kind} onChange={(e) => setEnemyPlan({ ...enemyPlan, kind: e.target.value as 'single' | 'all' })}>
                        <option value="single">単体(前衛の1人)</option>
                        <option value="all">全体(前衛3人)</option>
                      </select>
                    </label>
                    {enemyPlan.kind === 'single' && (
                      <label>対象
                        <select value={enemyPlan.targetId ?? ''} onChange={(e) => setEnemyPlan({ ...enemyPlan, targetId: e.target.value })}>
                          {front.map((m, i) => <option key={m.id} value={m.id}>{slotLabel(i)} {m.name}</option>)}
                        </select>
                      </label>
                    )}
                    <label>攻撃倍率<Num value={enemyPlan.power} step={0.1} width={72} onChange={(v) => setEnemyPlan({ ...enemyPlan, power: v })} /></label>
                  </>
                )}
              </div>
            )}
            <div className="row">
              <button className="primary" disabled={needPlan.length > 0 || (!state.od.active && !state.turnStarted)} onClick={startRound}>行動開始</button>
              {!state.od.active && !state.turnStarted && <span className="note">先に上の「ターン開始」を押してください(SPが回復します)</span>}
              {needPlan.length > 0 && <span className="note">行動が未選択: {needPlan.map((m) => m.name).join('、')}</span>}
            </div>
          </div>

          <div className="card">
            <div className="row">
              <b>OD発動(行動前)</b>
              {[1, 2, 3].map((lv) => (
                <button key={lv} disabled={state.od.active || !state.turnStarted || odMax < lv} onClick={() => guard(() => { commit(activateOd(state, false, lv as 1 | 2 | 3)); setPlans({}); })}>
                  OD{lv}　−{lv * 100}%
                </button>
              ))}
            </div>
            <p className="note">行動前に発動すると、前衛が追加で行動でき(「行動開始」を1回押すごとに1行動ターン)、終わるともう一度通常の行動選択に戻ります。行動の途中で割り込ませたいときは、上の表の「ODを割り込ませる」で選びます(その行動のあとに発動し、残りの味方の行動は行われず、OD後に敵が行動します)。</p>
          </div>

      </section>

      <main className="cols">
        {/* ── 編成 ── */}
        <section className="col" aria-label="編成">
          <h2>編成</h2>
          <label>タクティクス{' '}
            <select value={state.tactics?.t === 'transcend' ? `t:${state.tactics.element}` : state.tactics?.t === 'sync' ? `s:${state.tactics.unit}:${state.tactics.level}` : ''}
              onChange={(e) => { const [t, v, lv] = e.target.value.split(':'); commit(setTactics(state, t === 't' ? { t: 'transcend', element: v } : t === 's' ? { t: 'sync', unit: v, level: Number(lv) as 1 | 2 | 3 } : { t: 'none' })); }}>
              <option value="">なし</option>
              {['火', '氷', '雷', '光', '闇'].map((x) => <option key={x} value={`t:${x}`}>超越({x})</option>)}
              {[...new Set(state.members.map((m) => m.unit).filter(Boolean))].flatMap((u) => [1, 2, 3].map((n) => <option key={`${u}${n}`} value={`s:${u}:${n}`}>シンクロ {u} Lv{n}</option>))}
            </select>
            {state.tactics && state.tactics.t !== 'none' && (() => {
              const max = state.tactics.t === 'sync' ? 1000 : 100;
              const g = Math.min(max, state.gauge ?? 0);
              return (
                <span style={{ marginLeft: 8, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 160, height: 10, border: '1px solid currentColor', borderRadius: 5, overflow: 'hidden', display: 'inline-block' }}>
                    <span style={{ display: 'block', width: `${(g / max) * 100}%`, height: '100%', background: g >= max ? '#e0a020' : '#4a90d9' }} />
                  </span>
                  <small>{state.tactics.t === 'sync' ? 'シンクロ率' : '超越'} {Math.floor(g)}% / {max}%{g >= max ? '【バースト】' : ''}{state.tactics.t === 'sync' && state.syncBackOk ? ' 後衛行動可' : ''}</small>
                </span>
              );
            })()}
          </label>
          <label><input type="checkbox" checked={!!state.enemy.strongBreak} onChange={(e) => commit({ ...state, enemy: { ...state.enemy, strongBreak: e.target.checked } })} />敵が強ブレイク</label>
          {slots.map((m, i) => (
            <div key={m?.id ?? `empty${i}`}>
              {i === 0 && <h3 className="row-title">前衛(左から順に行動する・被弾する)</h3>}
              {i === FRONT_SIZE && <h3 className="row-title">後衛(行動も被弾もしない)</h3>}
              {m ? (
                <article className={`card member ${i < FRONT_SIZE ? 'front' : 'back'} ${m.id === casterId ? 'selected' : ''}`}>
                  <div className="card-head">
                    <span className="slot">{slotLabel(i)}</span>
                    {m.hp <= 0 ? <span className="badge done">戦闘不能</span> : plans[m.id] ? <span className="badge ready">{planLabel(plans[m.id])}</span> : i < FRONT_SIZE ? <span className="badge">行動未選択</span> : null}
                    <span className="spacer" />
                    <span className="movers">
                      <button className="ghost" aria-label={`${m.name}を左へ`} disabled={i === 0} onClick={() => guard(() => commit(moveMember(state, m.id, -1)))}>←</button>
                      <button className="ghost" aria-label={`${m.name}を右へ`} disabled={i >= state.members.length - 1} onClick={() => guard(() => commit(moveMember(state, m.id, 1)))}>→</button>
                    </span>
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
                    <span className="k" title="1レベルごとにスキル攻撃力+5%(最大Lv10で+50%)">士気</span><b>{m.morale}</b>
                    <span className="stepper">
                      <button aria-label={`${m.name}の士気を1減らす`} onClick={() => edit((s) => { const t = s.members.find((x) => x.id === m.id)!; t.morale = Math.max(0, t.morale - 1); })}>−</button>
                      <button aria-label={`${m.name}の士気を1増やす`} onClick={() => edit((s) => { const t = s.members.find((x) => x.id === m.id)!; t.morale = Math.min(10, t.morale + 1); })}>＋</button>
                    </span>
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
        <section className="col center" aria-label="結果">
          <h2>結果 <small className="turn-hint">{state.od.active ? `OD${state.od.level}の追加行動(残り${state.od.actionsLeft}) — 敵は行動せず、ターンも進みません` : `ターン${state.turn}`}</small></h2>
          {round && (
            <div className="card result" aria-live="polite">
              <h3>ターン{round.turn}の行動結果{round.turnEnded ? '' : '(まだ続きます)'}</h3>
              {round.notes.map((n, i) => <p key={i} className="note">{n}</p>)}
              {round.entries.map((e, i) => <ResultView key={i} e={e} />)}
              {round.taken && (
                <>
                  <h3>敵の攻撃</h3>
                  <table className="hits taken">
                    <thead><tr><th>対象</th><th>防御値</th><th>被ダメ倍率</th><th>ダメージ</th><th>DP</th><th>HP</th></tr></thead>
                    <tbody>
                      {round.taken.map((r) => (
                        <tr key={r.id}><td>{r.name}</td><td>{r.defStat.toFixed(0)}</td><td>{r.fixedOne ? '1固定' : `×${r.multiplier.toFixed(2)}`}</td><td>{yen(r.damage)}</td><td>{yen(r.dpDamage)}</td><td>{yen(r.hpDamage)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
          )}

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
