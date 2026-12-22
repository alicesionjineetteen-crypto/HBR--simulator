import assert from 'node:assert';
import { loadCatalog } from './helpers.ts';
import { createBattle, createEnemy, createMember, startTurn, useSkill } from '../src/engine/battle.ts';

const cat = loadCatalog(true);
assert.deepEqual([...cat.skills.keys()].filter((n) => /^\[(単独発動|同時発動|バフ)\]/.test(n)), []);
const stats = { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 };
const s = startTurn(createBattle({ members: ['a', 'b'].map((id) => createMember({ id, name: id, stats, sp: 30 })), enemy: createEnemy({ name: 'e', stat: 500, dp: 1e9, hp: 1e9 }) }));
for (const name of ['茜色', 'クリャートヴァ', '第七計 無中生有+']) {
  if (!cat.skills.has(name)) continue;
  const n = useSkill(s, { casterId: 'a', skill: name, allyTargetId: 'b' }, cat).state;
  for (const m of n.members) assert.ok(m.pool.list().active.filter((e) => e.icon === 'skillAtk').length <= 1, name);
}
console.log('merge tests passed');
