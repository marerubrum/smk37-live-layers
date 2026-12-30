// SPDX-License-Identifier: GPL-3.0-only
// Compare a 150 ms release reference and candidate with the same voice-pool configuration.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [reference, candidate, inventory] = process.argv.slice(2);
assert(reference && candidate && inventory, "provide reference WASM, candidate WASM and fixed-operator catalog JSON");
const modules = await Promise.all([reference, candidate].map(async p => WebAssembly.compile(await readFile(p))));
const items = JSON.parse(await readFile(inventory)).items.filter(p => p.fixedOperators > 0);
assert.equal(items.length, 35, "expected the measured fixed-operator catalog");

async function render(module, patch, key, pedal) {
  const { exports: e } = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(44100), 0);
  e.sim_splash_set(0);
  for (let i = 0; i < 250; i++) e.sim_render(88);
  e.sim_fm_layers_begin();
  assert.equal(e.sim_fm_layer(1, 31, 0, 80, 0, 0, 0), 1);
  assert.equal(e.sim_fm_layer(0, patch, 1, 80, 0, 0, 0), 1);
  for (let i = 0; i < 250; i++) e.sim_render(88);
  e.sim_velocity(100);
  if (pedal) e.sim_pedal(1000);
  e.sim_key(key, 1);
  const audio = new Float32Array(600 * 88 * 2), voices = [];
  for (let block = 0; block < 600; block++) {
    if (block === 75) e.sim_midi(0xe0, 0, 96);
    if (block === 100) e.sim_wheel(1, 800);
    if (block === 125 || block === 220 || block === 360) e.sim_key(key, 0);
    if (block === 150) e.sim_key(key, 1);
    if (block === 250 && pedal) e.sim_pedal(0);
    if (block === 275) e.sim_midi(0xe0, 0, 64);
    if (block === 300) { e.sim_velocity(45); e.sim_key(key, 1); }
    e.sim_render(88);
    const l = new Float32Array(e.memory.buffer, e.sim_out_l(), 88);
    const r = new Float32Array(e.memory.buffer, e.sim_out_r(), 88);
    for (let i = 0; i < 88; i++) { audio[2 * (block * 88 + i)] = l[i]; audio[2 * (block * 88 + i) + 1] = r[i]; }
    if (block % 25 === 0) voices.push(e.sim_voices());
  }
  assert(audio.some(x => x !== 0), `patch ${patch} was silent`);
  return { audio, voices };
}

let count = 0;
for (const patch of items) for (const key of [5, 12, 24]) for (const pedal of [false, true]) {
  const [a, b] = await Promise.all(modules.map(m => render(m, patch.id, key, pedal)));
  assert(Buffer.from(a.audio.buffer).equals(Buffer.from(b.audio.buffer)), `audio differs: ${patch.id}/${key}/${pedal}`);
  assert.deepEqual(a.voices, b.voices, `voice counts differ: ${patch.id}/${key}/${pedal}`);
  count++;
}
console.log(`Fixed-frequency cache: ${count} catalog/control scenarios match exactly`);
