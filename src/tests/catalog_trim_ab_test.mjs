// SPDX-License-Identifier: GPL-3.0-only
// Compare a saved pre-change WASM with build/sim-site/lgs.wasm: node tests/catalog_trim_ab_test.mjs <old.wasm>
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
if (!process.argv[2]) throw Error('Provide the pre-change WASM path');
const oldBytes = readFileSync(process.argv[2]), newBytes = readFileSync('build/sim-site/lgs.wasm');
const targets = [95,249,293,302], controls = [94,97,250];
const db = (x) => 20 * Math.log10(Math.max(x, 1e-12));
async function render(wasm, id, velocity) {
  const e = (await WebAssembly.instantiate(wasm, {})).instance.exports;
  e.sim_init(44100);
  for (let i = 0; i < 150; i++) e.sim_render(88);
  e.sim_load_patch(id); e.sim_velocity(velocity);
  for (let i = 0; i < 60; i++) e.sim_render(88);
  e.sim_key(21, 1);
  let peak = 0, energy = 0, count = 0;
  for (let i = 0; i < 3000; i++) {
    e.sim_render(88);
    for (const ptr of [e.sim_out_l(), e.sim_out_r()]) for (const s of new Float32Array(e.memory.buffer, ptr, 88)) {
      peak = Math.max(peak, Math.abs(s)); energy += s * s; count++;
    }
  }
  return {peak, rms: Math.sqrt(energy / count)};
}
for (const id of [...targets, ...controls]) for (const velocity of [64,100,127]) {
  const before = await render(oldBytes,id,velocity), after = await render(newBytes,id,velocity);
  assert(before.peak > 0 && after.peak > 0, `patch ${id} is silent`);
  if (targets.includes(id)) {
    assert(after.peak < before.peak, `patch ${id} did not decrease at velocity ${velocity}`);
    if (velocity === 100) assert(db(after.peak) <= -6, `patch ${id}: ${db(after.peak).toFixed(1)} dBFS at velocity 100`);
  } else assert(Math.abs(after.peak - before.peak) < 1e-7 && Math.abs(after.rms - before.rms) < 1e-7, `unchanged patch ${id} changed`);
  console.log(`${id} velocity ${velocity}: peak ${db(before.peak).toFixed(1)} -> ${db(after.peak).toFixed(1)} dBFS; RMS change ${(db(after.rms)-db(before.rms)).toFixed(1)} dB`);
}
