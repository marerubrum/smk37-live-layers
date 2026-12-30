// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
const { instance } = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
const e = instance.exports;
assert.equal(e.sim_init(44100), 0);
for (let i = 0; i < 500; i++) e.sim_render(88);
e.sim_fm_layers_begin();
for (let i = 0; i < 500; i++) e.sim_render(88);
e.sim_pedal(1000);
for (let k = 8; k < 20; k++) { e.sim_key(k, 1); for (let i = 0; i < 15; i++) e.sim_render(88); }
assert.equal(e.sim_voices(), 10);
let peak = 0;
const start = performance.now();
for (let block = 0; block < 2500; block++) {
  e.sim_render(88);
  for (const pointer of [e.sim_out_l(), e.sim_out_r()]) for (const sample of new Float32Array(e.memory.buffer, pointer, 88)) {
    assert.ok(Number.isFinite(sample)); peak = Math.max(peak, Math.abs(sample));
  }
}
const elapsed = (performance.now() - start) / 1000;
assert.ok(peak > 0.001, '10-voice chord produces output');
console.log(`Polyphony: 10 active voices, 5.0 s rendered in ${elapsed.toFixed(2)} s, peak ${peak.toFixed(3)} (host Node/WASM only)`);
