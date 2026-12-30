// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const wasm = readFileSync('build/sim-site/lgs.wasm');
const catalog = JSON.parse(readFileSync('catalog/catalog.json', 'utf8'));
const patches = catalog.patches.filter((p) => p.engine === 'fm6' && p.factory >= 147 && p.factory < 180);
assert.equal(patches.length, 33);
for (const patch of patches) {
  const e = (await WebAssembly.instantiate(wasm, {})).instance.exports;
  e.sim_init(44100); for (let i = 0; i < 200; i++) e.sim_render(88);
  e.sim_fm_layers_begin(); for (let i = 0; i < 400; i++) e.sim_render(88);
  e.sim_fm_layer(1,31,0,80,0,0,0);
  assert.equal(e.sim_fm_layer(0,patch.id,1,80,0,0,0),1,patch.name);
  for (let i = 0; i < 80; i++) e.sim_render(88);
  e.sim_key(12,1); let peak = 0;
  for (let i = 0; i < 120; i++) { e.sim_render(88); for (const v of new Float32Array(e.memory.buffer,e.sim_out_l(),88)) peak = Math.max(peak,Math.abs(v)); }
  assert.ok(peak > 0.00001, `${patch.name} is silent`);
}
console.log('All 33 replacement FM sounds produce audio in the simulator');
