import assert from 'node:assert';
import { loadCatalog } from './helpers.ts';
import { createBattle, createEnemy, createMember, startTurn, useSkill } from '../src/engine/battle.ts';

const cat = loadCatalog(true);
const stats = { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 };
const run = (skill: string, shimobe: number, mood?: '好調' | '絶好調') => {
  const members = Array.from({ length: 6 }, (_, i) => createMember({ id: `m${i}`, name: `m${i}`, stats, sp: 20, shimobe: i < shimobe, motivation: mood }));
  const s = startTurn(createBattle({ members, enemy: createEnemy({ name: 'e', stat: 500, dp: 1e9, hp: 1e9 }) }));
  const n = useSkill(s, { casterId: 'm0', skill }, cat).state;
  return { spent: s.members[0].sp - n.members[0].sp, n };
};
assert.equal(run('メガデストロイヤー', 2).spent, 16);
assert.equal(run('メガデストロイヤー', 3).spent, 8);
assert.equal(run('燃やせ青春！マリンボール！', 0, '好調').n.enemy.pool.values('defDown').length, 2);
assert.equal(run('燃やせ青春！マリンボール！', 0, '絶好調').spent, 8);
console.log('scaling tests passed');
