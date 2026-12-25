import assert from 'node:assert';
import { createBattle, createEnemy, createMember, performNormalAttack, startTurn } from '../src/engine/battle.ts';

const stats = { power: 500, dex: 500, vit: 500, spi: 500, int: 500, luck: 500 };
const s = startTurn(createBattle({ members: [createMember({ id: 'a', name: 'a', stats })], enemy: createEnemy({ name: 'e', stat: 500, dp: 1, hp: 1 }) }));
const n = performNormalAttack(s, 'a');
assert.equal(n.records?.length, 1);
assert.equal(n.records?.[0].odAfter, 7.5);
assert.equal(s.records?.length ?? 0, 0); // 「ひとつ戻す」で記録も戻る
console.log('record tests passed');
