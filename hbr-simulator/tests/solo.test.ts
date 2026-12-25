import assert from 'node:assert';
import { EffectPool } from '../src/engine/engine.ts';
import { isSolo, soloIconsOfText } from '../src/engine/solo.ts';

const p = new EffectPool();
const add = (id: string, value: number, solo = false) => p.add({ id, icon: 'skillAtk', value, turns: null, onUse: true, solo });
add('a', 0.5); add('b', 0.6); add('s', 1.5, true);
assert.equal(p.total('skillAtk'), 1.5); // 合算せず最も高い1つ
p.consume([]);
assert.ok(Math.abs(p.total('skillAtk') - 1.1) < 1e-9); // 使わなかった通常バフは残る
assert.ok(isSolo('燃やせ青春！マリンボール！', 'skillAtk'));
assert.deepEqual(soloIconsOfText('スキル攻撃力を上げ(単独発動)、心眼状態にし(単独発動)'), ['skillAtk', 'shingan']);
const { loadCatalog } = await import('./helpers.ts');
const { createBattle, createEnemy, createMember, startTurn, useSkill } = await import('../src/engine/battle.ts');
const stats = { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 };
const s0 = startTurn(createBattle({ members: [createMember({ id: 'a', name: 'a', stats, sp: 20 })], enemy: createEnemy({ name: 'e', stat: 500, dp: 1e9, hp: 1e9 }) }));
const s1 = useSkill(s0, { casterId: 'a', skill: '燃やせ青春！マリンボール！' }, loadCatalog(true)).state;
assert.ok(s1.members[0].pool.total('skillAtk') >= 1.5); // 3ターンの単独発動は攻撃で消費しない
console.log('solo tests passed');

const { durationOfText } = await import('../src/engine/solo.ts');
const t = '光属性強化フィールド(大)を8ターン展開し前衛のクリティカル率、クリティカルダメージを上げる';
assert.equal(durationOfText(t, 'elemField'), 8);
assert.equal(durationOfText(t, 'critPower'), undefined);
assert.equal(durationOfText('前衛のクリティカル率&ダメージを5ターン著しく上げる', 'critRate'), 5);
assert.equal(durationOfText('闇属性スキル攻撃力を上げ、さらに防御力を2ターン高める', 'elemAtk'), undefined);
console.log('duration tests passed');

const s2 = useSkill(s0, { casterId: 'a', skill: '炯眼の構え' }, loadCatalog(true)).state.members[0].pool.list().active.filter((e) => e.icon === 'shingan');
assert.ok(s2.length > 0 && s2.every((e) => e.onUse && e.turns === null)); // 表記の無い心眼は1回
console.log('shingan tests passed');

const { durationOf } = await import('../src/engine/solo.ts');
assert.equal(durationOf('[単独発動]ガーデンオブエデン', 'shingan'), 5);
assert.equal(durationOf('[単独発動]クリャートヴァ[闇](宝珠なし)', 'elemAtk'), 3);
assert.equal(durationOf('トリック・カノン', 'elemField'), null);
assert.equal(durationOf('宙舞うハイテンション', 'shingan'), undefined);
console.log('given duration tests passed');
