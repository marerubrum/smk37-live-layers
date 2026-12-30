// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {instance} = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
const e = instance.exports;
const run = ms => { for (let i = 0; i < ms; i += 2) e.sim_render(88); };
const button = b => { e.sim_button(b, 1); run(30); e.sim_button(b, 0); run(30); };
const cell = k => {
  const pixels = new Uint16Array(e.memory.buffer, e.sim_fb(), 240 * 240);
  const x = 5 + (k % 2) * 117, y = 58 + Math.floor(k / 2) * 76;
  return Array.from({length: 69}, (_, row) => pixels.slice((y + row) * 240 + x, (y + row) * 240 + x + 112)).flatMap(a => Array.from(a));
};
assert.equal(e.sim_init(44100), 0);
e.sim_fm_layers_begin(); run(300);
const before = e.sim_fb_hash();
button(6); assert.equal(e.sim_ui(21), 0, 'ARP opens');
assert.notEqual(e.sim_fb_hash(), before, 'ARP has its own display');
for (let k = 0; k < 4; k++) {
  const original = cell(k);
  e.sim_enc(k, 1); run(1800);
  assert.notDeepEqual(cell(k), original, `K${k + 1} updates its displayed value`);
}
button(6); assert.equal(e.sim_ui(21), -1, 'second ARP press closes the only page');
button(3); assert.equal(e.sim_ui(6), 1, 'layer selection remains available');
button(6); assert.equal(e.sim_ui(21), 0, 'ARP opens for the selected layer');
button(14); assert.equal(e.sim_ui(21), 5, 'FX still opens from ARP');
console.log('ARP: graphic values, single-page navigation, layer and FX access OK');
