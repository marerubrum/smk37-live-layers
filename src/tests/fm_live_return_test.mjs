// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const bytes = readFileSync(new URL("../build/sim-site/lgs.wasm", import.meta.url));
async function setup() {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const e = instance.exports;
  assert.equal(e.sim_init(44100), 0);
  e.sim_master(1023);
  for (let i = 0; i < 200; i++) e.sim_render(88);
  return e;
}
function get(e, n = 88) {
  e.sim_render(n);
  return [Array.from(new Float32Array(e.memory.buffer, e.sim_out_l(), n)),
          Array.from(new Float32Array(e.memory.buffer, e.sim_out_r(), n))];
}
const dry = await setup(), mixed = await setup();
assert.equal(mixed.sim_mix_probe(30000, 30000), 32767);
assert.equal(mixed.sim_mix_probe(-30000, -30000), -32767);
dry.sim_load_patch(30); mixed.sim_load_patch(30);
dry.sim_velocity(100); mixed.sim_velocity(100);
dry.sim_key(12, 1); mixed.sim_key(12, 1);
mixed.sim_return_set(1000, -1000);
const g = (1023 * 1023) >> 8, left = (1000 * g) >> 12, right = (-1000 * g) >> 12;
let heard = false;
for (let b = 0; b < 70; b++) {
  const a = get(dry), m = get(mixed);
  for (let i = 0; i < 88; i++) {
    if (Math.abs(a[0][i]) > 0.001) heard = true;
    for (const [ch, v] of [[0, left], [1, right]]) {
      const expected = Math.max(-32767, Math.min(32767, Math.round(a[ch][i] * 32768) + v));
      assert.equal(Math.round(m[ch][i] * 32768), expected, "return is summed after synth output");
    }
  }
}
assert.ok(heard, "FM synth produces audio during the comparison");
mixed.sim_mode(1);
for (let b = 0; b < 10; b++) {
  const m = get(mixed);
  assert.equal(Math.round(m[0][0] * 32768), left, "return remains audible in MIDI mode");
  assert.equal(Math.round(m[1][0] * 32768), right);
}
mixed.sim_return_set(0, 0); assert.equal(get(mixed)[0][0], 0);
mixed.sim_return_set(1000, -1000); mixed.sim_master(0);
for (let i = 0; i < 4; i++) get(mixed);
assert.equal(get(mixed)[0][0], 0, "master also controls the virtual return");
console.log("Virtual return: stereo sum, dry routing and MIDI-mode continuity OK");
