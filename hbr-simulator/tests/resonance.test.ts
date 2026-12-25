import assert from 'node:assert';
import { loadCatalog } from './helpers.ts';
import { resonanceList, resonanceEffects, spToOd, attackUsesBonus } from '../src/engine/resonance.ts';
import { createBattle, createEnemy, createMember, startBattle, startTurn, useSkill } from '../src/engine/battle.ts';

const ok = resonanceList.filter((r) => { const v = { name: r.name, level: 4 }; return resonanceEffects(v).length || spToOd(v) || attackUsesBonus(v); });
assert.equal(ok.length, 18);
assert.equal(resonanceEffects({ name: 'Faith', level: 0 })[0].kind, 'morale');

const cat = loadCatalog(true);
const stats = { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 };
const members = ['蔵里見', '室伏理沙'].map((id) => createMember({ id, name: id, character: id, stats, sp: 20 }));
members[1].resonance = { name: 'Faith', level: 4 };
let s = startBattle(createBattle({ members, enemy: createEnemy({ name: 'e', stat: 500, dp: 1e7, hp: 1e8 }) }));
assert.equal(s.members[1].pool.total('elemField'), 0.55);
assert.equal(s.members[1].morale, 5);
s = useSkill(startTurn(s), { casterId: '室伏理沙', skill: 'バウンシー・ブルーミー' }, cat).state;
assert.equal(s.members[0].ogya, 3);
assert.equal(s.members[1].ogya, undefined);
assert.equal(s.members[1].pool.total('skillAtk'), 0);
console.log('resonance tests passed');

const { resonanceMatch } = await import('../src/resonanceMatch.ts');
assert.equal(resonanceMatch('つめとぎ', '氷').status, 'ok');
assert.equal(resonanceMatch('つめとぎ', '火').status, 'ng');
assert.equal(resonanceMatch('エスプレッソ', '光').status, 'ok');
