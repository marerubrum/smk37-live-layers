// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const files = process.argv.slice(2);
assert.equal(files.length, 2, 'usage: node fm_live_sound_regression_test.mjs <reference.wasm> <candidate.wasm>');
const synths = [];
for (const file of files) {
  const { instance } = await WebAssembly.instantiate(readFileSync(file), {});
  const e = instance.exports; assert.equal(e.sim_init(44100), 0);
  for (let i = 0; i < 500; i++) e.sim_render(88);
  e.sim_fm_layers_begin();
  for (let i = 0; i < 500; i++) e.sim_render(88);
  synths.push(e);
}
let peak = 0;
for (let block = 0; block < 2500; block++) {
  for (const e of synths) {
    if (block === 0) { e.sim_pedal(1000); for (const k of [12,16,19,24,28]) e.sim_key(k, 1); }
    if (block === 500) for (const k of [12,16,19,24,28]) e.sim_key(k, 0);
    if (block === 1000) e.sim_pedal(0);
    e.sim_render(88);
  }
  for (const side of ['sim_out_l', 'sim_out_r']) {
    const [a, b] = synths.map((e) => new Float32Array(e.memory.buffer, e[side](), 88));
    for (let i = 0; i < 88; i++) { assert.equal(a[i], b[i], `audio mismatch at block ${block}, sample ${i}, ${side}`); peak = Math.max(peak, Math.abs(a[i])); }
  }
}
assert.ok(peak > 0.001, 'reference produces sound');
console.log(`FM audio regression: stereo samples identical for 5 seconds, peak ${peak.toFixed(3)}`);
