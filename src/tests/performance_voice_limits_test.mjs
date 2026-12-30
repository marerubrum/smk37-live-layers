// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const {instance} = await WebAssembly.instantiate(readFileSync('build/sim-site/lgs.wasm'), {});
const e = instance.exports;
const run = ms => { for (let t = 0; t < ms; t += 2) e.sim_render(88); };
assert.equal(e.sim_init(44100), 0);
e.sim_splash_set(0); e.sim_fm_layers_begin(); run(200);
assert.equal(e.sim_ui(22), 10);
assert.equal(e.sim_fm_layer(0, 30, 0, 80, 0, 0, 0), 1);
assert.equal(e.sim_fm_layer(1, 31, 0, 80, 0, 0, 0), 1);
assert.equal(e.sim_fm_layer(2, 105, 1, 80, 0, 0, 0), 1); run(200);
for (let k = 4; k < 11; k++) { e.sim_key(k, 1); run(50); assert(e.sim_part(2, 5) <= 3); }
assert.equal(e.sim_part(2, 5), 3);
assert(Array.from({length: 16}, (_, i) => e.sim_vnote(i)).includes(52), 'held PAD bass remains audible');
e.sim_pedal(1000); run(50);
for (let k = 4; k < 11; k++) e.sim_key(k, 0);
run(100); assert(e.sim_part(2, 5) <= 3, 'pedal respects PAD cap');
e.sim_pedal(0); run(500);
assert.equal(e.sim_voices(), 0, 'all PAD voices release');

for (const [enabled, expected] of [
  [[1, 0, 0], [10, 0, 0]], [[0, 1, 0], [0, 10, 0]],
  [[1, 1, 0], [5, 5, 0]], [[1, 0, 1], [7, 0, 3]],
  [[0, 1, 1], [0, 7, 3]], [[1, 1, 1], [4, 3, 3]],
]) {
  e.sim_fm_layers_begin(); run(200);
  for (let p = 0; p < 3; p++) assert.equal(e.sim_fm_layer(p, [30, 31, 105][p], enabled[p], 80, 0, 0, 0), 1);
  run(200);
  for (let k = 4; k < 16; k++) { e.sim_key(k, 1); run(20); }
  assert.deepEqual([0, 1, 2].map(p => e.sim_part(p, 5)), expected, `allocation for ${enabled}`);
  for (let k = 4; k < 16; k++) e.sim_key(k, 0);
  run(500); assert.equal(e.sim_voices(), 0);
}
e.sim_fm_layers_begin(); run(200);
e.sim_line_load(1, 31, 7, 10); run(200);
for (let k = 4; k < 12; k++) { e.sim_key(k, 1); run(20); }
assert.deepEqual([e.sim_part(0, 5), e.sim_part(1, 5)], [8, 0], 'unused capacity can be borrowed');
e.sim_line_load(1, 31, 0, 10); run(200);
for (let k = 12; k < 20; k++) { e.sim_key(k, 1); run(20); }
assert.deepEqual([e.sim_part(0, 5), e.sim_part(1, 5)], [5, 5], 'new demand reclaims borrowed voices');
for (let k = 4; k < 20; k++) e.sim_key(k, 0);
run(500); assert.equal(e.sim_voices(), 0);
e.sim_fm_layers_begin(); run(200);
assert.equal(e.sim_fm_layer(2, 105, 1, 80, 0, 0, 0), 1); run(200);
e.sim_pedal(1000); run(50);
for (let k = 4; k < 16; k++) { e.sim_key(k, 1); run(20); }
for (let k = 4; k < 16; k++) e.sim_key(k, 0);
run(100);
for (let k = 16; k < 20; k++) { e.sim_key(k, 1); run(20); }
assert.deepEqual([0, 1, 2].map(p => e.sim_part(p, 5)), [4, 3, 3], 'pedal keeps the balance on a new chord');
assert(Array.from({length: 16}, (_, i) => [e.sim_vpart(i), e.sim_vnote(i)]).some(([p, n]) => p === 2 && n === 52), 'sustained PAD bass survives the new chord');
for (let k = 16; k < 20; k++) e.sim_key(k, 0);
e.sim_pedal(0); run(600); assert.equal(e.sim_voices(), 0);
e.sim_fm_layers_begin(); run(200);
e.sim_pedal(1000);
for (let k = 8; k < 20; k++) e.sim_key(k, 1);
run(500);
for (let k = 8; k < 20; k++) e.sim_key(k, 0);
run(500);
e.sim_pedal(0);
for (let k = 20; k < 28; k++) e.sim_key(k, 1);
run(500);
for (let k = 20; k < 28; k++) e.sim_key(k, 0);
run(1000); assert.equal(e.sim_voices(), 0, 'rapid pedal-up and new chord must not leave a protected bass stuck');
console.log('Performance limits: adaptive layer balance, PAD bass protection and sustain release.');
