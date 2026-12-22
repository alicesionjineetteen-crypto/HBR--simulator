import assert from 'node:assert/strict';
import * as s from '../src/engine/states.ts';

assert.equal(s.transcendInit(6), 90);
assert.equal(s.transcendGain(98), 100);
assert.equal(s.syncGain(0, { hits: 5 }), 65);
assert.equal(s.syncGain(0, { normal: true }), 59);
assert.equal(s.syncStatAll(1000), 50);
assert.equal(s.destructionCap(300, { strongBreak: true, superDown: true, burst: true }), 900);
assert.equal(s.destructionCap(300, { burst: true }), 600);
assert.equal(s.teamStatBonus({ morale: 10, motivation: '好調' }), 50);
assert.equal(s.teamStatBonus({ motivation: '不調' }), -5);
assert.equal(s.enemyStatDownTotal({ hacking: true, magatsu: 10, poison: 4 }), 108);
assert.equal(s.sealBonus(3).critRate, 0);
console.log('state tests passed');
