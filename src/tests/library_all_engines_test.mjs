// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { instance } = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
const e = instance.exports;
assert.equal(e.sim_init(44100), 0);
for (let i = 0; i < 200; i++) e.sim_render(88);
e.sim_fm_layers_begin();
const engines = new Map();
for (let i = 0; i < e.sim_patch_n(); i++) if (!engines.has(e.sim_patch_engine(i))) engines.set(e.sim_patch_engine(i), e.sim_patch_id(i));
assert.equal(e.sim_patch_n(), 349);
for (const [engine, id] of engines) {
  const { instance: isolated } = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
  const x = isolated.exports; x.sim_init(44100);
  for (let i = 0; i < 200; i++) x.sim_render(88);
  x.sim_fm_layers_begin();
  for (let i = 0; i < 500; i++) x.sim_render(88);
  assert.equal(x.sim_fm_layer(1, 31, 0, 80, 0, 0, 0), 1);
  assert.equal(x.sim_fm_layer(0, id, 1, 80, 0, 0, 0), 1, `engine ${engine} must load`);
  for (let i = 0; i < 100; i++) x.sim_render(88);
  x.sim_key(12, 1); let peak = 0;
  for (let i = 0; i < 150; i++) { x.sim_render(88); for (const sample of new Float32Array(x.memory.buffer, x.sim_out_l(), 88)) peak = Math.max(peak, Math.abs(sample)); }
  assert.ok(peak > 0.00001, `engine ${engine} must produce sound in preview`);
}
assert.deepEqual([...engines.keys()].sort((a,b)=>a-b), [0,2,3,4,6,7]);
console.log('Library: all 349 factory patches exposed; each existing engine accepted by performance layer');
