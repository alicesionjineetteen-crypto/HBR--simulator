import assert from 'node:assert';
import { loadCatalog } from './helpers.ts';
import { isConditional, skillsFor } from '../src/engine/linking.ts';
import { search } from '../src/engine/optimizer.ts';
import { createBattle, createEnemy, createMember } from '../src/engine/battle.ts';

const cat = loadCatalog(true);
assert.ok(skillsFor({ character: '朝倉可憐', styleId: null }, cat).includes('ブラッディ・ダンス+'));
assert.ok(!skillsFor({ character: '朝倉可憐', styleId: null }, cat).includes('流星(+)'));
const stats = { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 };
const members = ['朝倉可憐', '逢川めぐみ', '茅森月歌'].map((c, i) => createMember({ id: `m${i + 1}`, name: c, character: c, stats, sp: 20 }));
const state = createBattle({ members, enemy: createEnemy({ name: 'e', stat: 500, dp: 1e9, hp: 1e9 }) });
const skills = Object.fromEntries(members.map((m) => [m.id, skillsFor(m, cat).filter((n) => !isConditional(n))]));
const run = (turns: number) => { const it = search(state, cat, { turns, width: 4, crit: true, od: true, skills }); let r = it.next(); while (!r.done) r = it.next(); return r.value; };
const t0 = Date.now();
const one = run(1);
const three = run(3);
assert.ok(one.total > 0 && three.steps.length >= 9);
console.log('optimizer tests passed', one.total, three.total, `${Date.now() - t0}ms`, Object.values(skills).map((x) => x.length).join('/'));
console.log(three.steps.map((s) => `T${s.turn}${s.od} ${s.who}:${s.action} ${s.damage}`).join('\n'));

const { isLocked } = await import('../src/engine/linking.ts');
const kayamori = { character: '茅森月歌', styleId: 'SSジョーカー[闇](TAKE YOUR HART)' };
assert.equal(isLocked('ワイルドカード', kayamori), false);
assert.equal(isLocked('ワイルドカード', { ...kayamori, styleId: null }), true);
console.log('exclusive skill tests passed');
