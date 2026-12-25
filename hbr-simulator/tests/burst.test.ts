import assert from 'node:assert';
import { loadCatalog } from './helpers.ts';
import { burst } from '../src/engine/burst.ts';
import { createBattle, createEnemy, createMember } from '../src/engine/battle.ts';

const cat = loadCatalog(true);
const stats = { power: 600, dex: 600, vit: 600, spi: 600, int: 600, luck: 600 };
const make = (names: string[]) => createBattle({ members: names.map((c, i) => createMember({ id: `m${i + 1}`, name: c, character: c, stats, sp: 1 })), enemy: createEnemy({ name: 'e', stat: 500, dp: 1e6, hp: 1e6 }) });
const o = { crit: true, broken: null, orbs: false };
const solo = burst(make(['茅森月歌']), cat, o)[0];
const team = burst(make(['茅森月歌', '朝倉可憐', '逢川めぐみ', '國見タマ', '蔵里見', '東城つかさ']), cat, o);
const mine = team.find((r) => r.name === '茅森月歌')!;
assert.ok(mine.damage > solo.damage);
for (const r of team) {
  const n = new Map<string, number>();
  r.picked.forEach((p) => n.set(`${p.side}${p.icon}${p.element ?? ''}`, (n.get(`${p.side}${p.icon}${p.element ?? ''}`) ?? 0) + 1));
  assert.ok([...n.values()].every((v) => v <= 2), '同じ種類は2枠まで');
}
console.log('burst tests passed', solo.damage, mine.damage);
console.log(team[0].name, team[0].skill, team[0].damage, '\n' + team[0].picked.map((p) => `${p.side} ${p.element ?? ''}${p.icon} ${p.value.toFixed(2)} ${p.from}`).join('\n'));
