import assert from 'node:assert';
import { loadCatalog } from './helpers.ts';
import { createBattle, createEnemy, createMember, startTurn, useSkill } from '../src/engine/battle.ts';

const cat = loadCatalog(true);
assert.deepEqual([...cat.skills.keys()].filter((n) => /ディザスター\(|星天の帳\(|レイス・カース・ダンス\(/.test(n)), []);
const stats = { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 };
let s = startTurn(createBattle({ members: [createMember({ id: 'a', name: 'a', stats, sp: 20, element: '闇' })], enemy: createEnemy({ name: 'e', stat: 500, dp: 1e9, hp: 1e9 }) }));
const seen: string[] = [];
for (let i = 0; i < 3; i++) {
  s = useSkill(s, { casterId: 'a', skill: 'フレア・オブ・ディザスター' }, cat).state;
  const p = s.members[0].pool;
  seen.push(['critRate', 'elemAtk', 'elemCritPower'].map((x) => (p.total(x) > 0 ? 1 : 0)).join(''));
  s = { ...s, members: s.members.map((m) => ({ ...m, acted: false, sp: 20 })) };
}
assert.deepEqual(seen, ['100', '110', '111']);
console.log('stages tests passed');

const fresh = () => startTurn(createBattle({ members: [createMember({ id: 'a', name: 'a', stats, sp: 20 })], enemy: createEnemy({ name: 'e', stat: 500, dp: 1e9, hp: 1e9 }) }));
for (const [skill, first, second] of [['ブラッディ・ダンス+', 6, 11], ['アクロマティックバレット(+)', 6, 12]] as const) {
  const a = useSkill(fresh(), { casterId: 'a', skill }, cat).state;
  assert.equal(20 - a.members[0].sp, first, skill);
  const b = useSkill({ ...a, members: a.members.map((m) => ({ ...m, acted: false, sp: 20, stun: 0 })) }, { casterId: 'a', skill }, cat).state;
  assert.equal(20 - b.members[0].sp, second, skill);
}
assert.equal(useSkill(fresh(), { casterId: 'a', skill: 'ひらり落桜' }, cat).state.members[0].ouka, true);
const before = useSkill(fresh(), { casterId: 'a', skill: 'ブラッディ・ダンス' }, cat).state.members[0];
assert.deepEqual([20 - before.sp, before.stun], [11, 3]); // 行動不能2ターン(今のターン終了で1減る)
assert.equal(useSkill(fresh(), { casterId: 'a', skill: 'ブラッディ・ダンス+' }, cat).state.members[0].stun ?? 0, 0);
console.log('first use tests passed');
