import assert from 'node:assert';
import { loadCatalog } from './helpers.ts';
import { createBattle, createEnemy, createMember, runRound, startTurn, activateOd, useSkill } from '../src/engine/battle.ts';

const cat = loadCatalog(true);
const stats = { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 };
const make = () => {
  const members = ['a', 'b', 'c'].map((id) => createMember({ id, name: id, stats, sp: 20, dp: 100, maxDp: 5000, hp: 1000, maxHp: 1000 }));
  return startTurn(createBattle({ members, enemy: createEnemy({ name: 'e', stat: 500, dp: 1e7, hp: 1e8, affinity: { 火: 2 } }) }));
};
const use = (s: ReturnType<typeof make>, skill: string, allyTargetId?: string) => useSkill(s, { casterId: 'a', skill, allyTargetId }, cat).state;

assert.equal([...cat.skills.values()].filter((r) => r.orb).length, 17);
for (const r of [...cat.skills.values()].filter((x) => x.orb)) use(make(), r.name, 'b'); // 全て使える
assert.equal(use(make(), 'ファイアグラビトン').enemy.hp, 1e8 - 500_000);
assert.equal(use(make(), 'アイスグラビトン').enemy.hp, 1e8);
assert.ok(use(make(), 'アタックライズ', 'b').members[1].pool.total('skillAtk') > 0.49);
assert.ok(use(make(), 'リペアライト').members[0].dp > 900);

// 追加ターン: 予約は重複しない
const c = loadCatalog(true);
c.skills.set('x', { name: 'x', weapon: null, element: null, target: null, hits: 0, sp: 0, spEquiv: 0, note: null, hitWeights: [], extraTurn: 'front' });
let s = useSkill(make(), { casterId: 'a', skill: 'x' }, c).state;
s = useSkill(s, { casterId: 'b', skill: 'x' }, c).state;
assert.equal(s.members[2].extraQ, 1);

// OD中の追加ターンは、OD行動の消化より先
let o = make();
o.od.gauge = 100;
o = activateOd(o, false, 1);
const idle = { attack: false, kind: 'all' as const, power: 1 };
o = runRound(o, [{ casterId: 'a', kind: 'skill', skill: 'x' }], idle, c).state;
assert.ok(o.od.active && o.members[0].extra);
o = runRound(o, [{ casterId: 'a', kind: 'normal' }], idle, c).state;
assert.ok(!o.members[0].extra);
console.log('orb tests passed');
