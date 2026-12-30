// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const {instance} = await WebAssembly.instantiate(readFileSync('build/sim-site/lgs.wasm'), {});
const e = instance.exports;
const run = ms => { for (let i = 0; i < ms; i += 2) e.sim_render(88); };
const region = (x, y, w, h) => {
  const pixels = new Uint16Array(e.memory.buffer, e.sim_fb(), 240 * 240), out = [];
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) out.push(pixels[j * 240 + i]);
  return out;
};
assert.equal(e.sim_init(44100), 0); e.sim_splash_set(0); e.sim_fm_layers_begin();
assert.equal(e.sim_fm_layer(0, 30, 1, 99, 0, 0, 0), 1);
assert.equal(e.sim_fm_layer(1, 31, 0, 99, 0, 0, 0), 1);
assert.equal(e.sim_fm_layer(2, 53, 0, 99, 0, 0, 0), 1);
run(600);
const idle = region(203, 92, 26, 13), volume = region(54, 98, 135, 7);
assert.equal(e.sim_layer_meter(0), 0);
e.sim_velocity(15); e.sim_key(12, 1); run(170);
const quiet = e.sim_layer_meter(0);
assert.ok(quiet > 0 && quiet <= 4, 'quiet note activates meter');
assert.notDeepEqual(region(203, 92, 26, 13), idle, 'meter pixels change');
assert.deepEqual(region(54, 98, 135, 7), volume, 'fixed fader bar does not change with notes');
assert.equal(e.sim_layer_meter(1), 0); assert.equal(e.sim_layer_meter(2), 0);
e.sim_key(12, 0); run(1200);
assert.equal(e.sim_layer_meter(0), 0, 'meter returns to zero after release');
assert.deepEqual(region(203, 92, 26, 13), idle, 'idle graphic returns');
e.sim_velocity(127); e.sim_key(12, 1); run(170);
assert.ok(e.sim_layer_meter(0) > quiet, 'stronger note reaches a higher meter level');
e.sim_key(12, 0); run(1200);
assert.equal(e.sim_fm_layer(1, 31, 1, 99, 0, 0, 0), 1);
e.sim_key(12, 1); run(170);
assert.ok(e.sim_layer_meter(0) > 0 && e.sim_layer_meter(1) > 0, 'enabled layers update independently');
assert.equal(e.sim_layer_meter(2), 0, 'disabled layer remains inactive');
e.sim_key(12, 0); run(1200);
console.log('Performance meters: audio levels, independent layers, decay and partial redraw OK');
