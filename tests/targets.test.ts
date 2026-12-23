import assert from 'node:assert';
import { loadCatalog } from './helpers.ts';
import { scopeOfText } from '../src/engine/targets.ts';
import { createBattle, createEnemy, createMember, startTurn, useSkill } from '../src/engine/battle.ts';

assert.equal(scopeOfText('味方全体のスキル攻撃力を上げ、心眼状態にする', 'shingan'), 'all');
assert.equal(scopeOfText('敵全体を攻撃。自身のスキル攻撃力を上げる', 'skillAtk'), 'self');
assert.equal(scopeOfText('後衛を心眼状態にする', 'shingan'), 'back');
const cat = loadCatalog(true);
const stats = { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 };
const s = startTurn(createBattle({ members: ['a', 'b', 'c', 'd'].map((id) => createMember({ id, name: id, stats, sp: 30 })), enemy: createEnemy({ name: 'e', stat: 500, dp: 1e9, hp: 1e9 }) }));
const atk = (skill: string, ally?: string) => useSkill(s, { casterId: 'a', skill, allyTargetId: ally }, cat).state.members.map((m) => (m.pool.total('skillAtk') > 0 ? 1 : 0)).join('');
assert.equal(atk('ガーデン・オブ・エデン'), '1111');
assert.equal(atk('クリャートヴァ', 'b'), '0100');
console.log('target tests passed');

const v = useSkill(s, { casterId: 'a', skill: '恍惚のヴァージンロード', allyTargetId: 'c' }, cat).state;
assert.deepEqual(v.members.map((m) => m.pool.total('skillAtk')), [1, 0, 1, 0]);
const low = { ...s, members: s.members.map((m) => ({ ...m, sp: 12 })) };
const w = useSkill(low, { casterId: 'a', skill: '恍惚のヴァージンロード', allyTargetId: 'c' }, cat).state;
assert.deepEqual(w.members.map((m) => m.sp), [7, 12, 17, 12]);
assert.ok(v.members[0].pool.list().active.every((e) => e.turns === null && !e.onUse));
console.log('stage spec tests passed');
