// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const [file, countText, effects] = process.argv.slice(2);
assert.ok(file && countText, 'usage: node fm_live_robustness_test.mjs <wasm> <voice-limit>');
const limit = Number(countText);
const { instance } = await WebAssembly.instantiate(readFileSync(file), {});
const e = instance.exports;
assert.equal(e.sim_init(44100), 0);
const render = () => e.sim_render(88);
for (let i = 0; i < 500; i++) render();
e.sim_fm_layers_begin();
for (let i = 0; i < 500; i++) render();
if (effects === 'fx') {
  assert.equal(e.sim_fm_sends(0, 70, 35, 35), 1);
  assert.equal(e.sim_fm_sends(1, 0, 0, 30), 1);
  assert.equal(e.sim_fm_chorus(40, 50, 80), 1);
}
let max = 0, total = 0, blocks = 0, peak = 0, maxVoices = 0;
// 120 seconds of simulated audio; rotate chords with sustain, release, and new attacks.
for (let cycle = 0; cycle < 60; cycle++) {
  e.sim_pedal(1000);
  for (let k = 8; k < 20; k++) e.sim_key(k, 1);
  for (let i = 0; i < 1000; i++) {
    if (i === 250) for (let k = 8; k < 20; k++) e.sim_key(k, 0);
    if (i === 500) { e.sim_pedal(0); for (let k = 20; k < 28; k++) e.sim_key(k, 1); }
    if (i === 750) for (let k = 20; k < 28; k++) e.sim_key(k, 0);
    const start = performance.now(); render(); const elapsed = performance.now() - start;
    total += elapsed; max = Math.max(max, elapsed); blocks++;
    if (i % 25 === 0) {
      maxVoices = Math.max(maxVoices, e.sim_voices());
      for (const ptr of [e.sim_out_l(), e.sim_out_r()]) for (const x of new Float32Array(e.memory.buffer, ptr, 88)) {
        assert.ok(Number.isFinite(x)); peak = Math.max(peak, Math.abs(x));
      }
    }
  }
}
for (let i = 0; i < 1000; i++) render();
assert.equal(e.sim_voices(), 0, 'no gated notes left after the soak');
assert.equal(maxVoices, limit, 'scenario reaches the configured voice limit');
assert.ok(peak > 0.001, 'audio produced');
console.log(JSON.stringify({ limit, effects: effects === 'fx', simulatedSeconds: blocks * 88 / 44100, blocks, meanRenderMs: total / blocks, maxRenderMs: max, wasmMemoryBytes: e.memory.buffer.byteLength, maxVoices, peak }));
