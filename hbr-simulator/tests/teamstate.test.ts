import assert from 'node:assert';
import { loadCatalog } from './helpers.ts';
import { parseEffectText } from '../src/engine/abilities.ts';
import { createBattle, createEnemy, createMember, startBattle, startTurn, statBonus } from '../src/engine/battle.ts';

const stats = { power: 500, dex: 500, vit: 500, spi: 500, int: 500, luck: 500 };
const give = (text: string) => parseEffectText(text).effects;
const members = ['a', 'b'].map((id) => createMember({ id, name: id, stats, element: '火', sp: 0 }));
members[0].abilities = [...give('初戦開始時、火属性スタイルに火の印を付与する(ターン永続/解除不可)'), ...give('バトル開始時、味方全体に「やる気」状態を付与'), ...give('初戦開始時、自身を山脇様のしもべ状態にする'), ...give('ターン開始時、山脇様のしもべ状態の味方のSP+1')];
const s = startBattle(createBattle({ members, enemy: createEnemy({ name: 'e', stat: 500, dp: 1, hp: 1 }) }));
assert.deepEqual(s.seals, ['火']);
assert.equal(s.members[1].motivation, '普通');
assert.equal(statBonus(s, s.members[1]), 10);
const t = startTurn(s);
assert.equal(t.members[0].sp - t.members[1].sp, 1);
assert.equal(loadCatalog(true).skills.has('ごきげんダンス'), true);
console.log('team state tests passed');

const { useSkill } = await import('../src/engine/battle.ts');
const u = useSkill(startTurn(startBattle(createBattle({ members: ['a', 'b'].map((id) => createMember({ id, name: id, stats, sp: 20 })), enemy: createEnemy({ name: 'e', stat: 500, dp: 1, hp: 1 }) }))), { casterId: 'a', skill: '魔王の御前', allyTargetId: 'b' }, loadCatalog(true)).state;
assert.equal(u.members[1].shimobe, true);

// 山脇と豊後の+100%は別々に発動し、それぞれ出撃中1回
const od = give('ターン開始時に味方全体が山脇様のしもべ状態のとき、オーバードライブゲージ+100%');
const six = Array.from({ length: 6 }, (_, i) => createMember({ id: `s${i}`, name: `s${i}`, stats, shimobe: true }));
six[0].abilities = od.map((e) => ({ ...e, id: 'yamawaki' }));
six[1].abilities = od.map((e) => ({ ...e, id: 'bungo' }));
const first = startTurn(createBattle({ members: six, enemy: createEnemy({ name: 'e', stat: 500, dp: 1, hp: 1 }) }));
assert.equal(first.od.gauge, 200);
assert.equal(startTurn({ ...first, turnStarted: false }).od.gauge, 200);
