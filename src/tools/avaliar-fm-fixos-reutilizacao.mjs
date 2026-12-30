// SPDX-License-Identifier: GPL-3.0-only
// Check fixed-operator caching while voices are reused and stolen in WASM.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-fm-fixos-reutilizacao.mjs <experiment-directory>");
const q = 88, steps = 1500, masks = [0, 63, 1, 21, 42, 0, 63];
const names = ["original", "cache-fixo"];
const modules = Object.fromEntries(await Promise.all(names.map(async name =>
  [name, await WebAssembly.compile(await readFile(join(dir, `${name}.wasm`)))])));

async function trial(module, pedal, debug) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(44100), 0);
  e.sim_splash_set(0);
  for (let i = 0; i < 250; i++) e.sim_render(q);
  e.sim_fm_layers_begin();
  for (let p = 0; p < 3; p++) assert.equal(e.sim_fm_layer(p, 105, 1, 80, 0, 0, 0), 1);
  for (let i = 0; i < 250; i++) e.sim_render(q);
  const run = n => { for (let i = 0; i < n; i++) e.sim_render(q); };
  if (debug) {
    e.sim_button(0, 1); run(5); e.sim_button(1, 1); run(5);
    e.sim_button(0, 0); e.sim_button(1, 0); run(15);
    e.sim_pad(15, 100); run(15); e.sim_pad(15, 0); run(15);
  }
  const limit = debug ? 16 : 8;
  assert.equal(e.sim_ui(22), limit);
  if (pedal) e.sim_pedal(1000);
  const pcm = new Float32Array(steps * q * 2), counts = [];
  let maxVoices = 0, peak = 0, notes = 0;
  for (let i = 0; i < steps; i++) {
    if (i % 40 === 0 && i < 1200) {
      const cycle = i / 40, mask = masks[cycle % masks.length], key = 5 + cycle % 12;
      for (let p = 0; p < 3; p++) e.sim_experimental_fm6_fixed(p, mask);
      e.sim_velocity(55 + (cycle * 17) % 73);
      e.sim_key(key, 1);
      notes++;
    }
    if (i % 40 === 25 && i >= 320 && i < 1200) e.sim_key(5 + (Math.floor(i / 40) - 8) % 12, 0);
    if (i === 1210) for (let key = 5; key < 17; key++) e.sim_key(key, 0);
    if (i === 620) e.sim_midi(0xe0, 0, 96);
    if (i === 920) e.sim_midi(0xe0, 0, 64);
    if (pedal && i === 1250) e.sim_pedal(0);
    e.sim_render(q);
    const voices = e.sim_voices();
    maxVoices = Math.max(maxVoices, voices);
    counts.push(voices);
    const l = new Float32Array(e.memory.buffer, e.sim_out_l(), q);
    const r = new Float32Array(e.memory.buffer, e.sim_out_r(), q);
    for (let n = 0; n < q; n++) {
      pcm[2 * (i * q + n)] = l[n];
      pcm[2 * (i * q + n) + 1] = r[n];
      peak = Math.max(peak, Math.abs(l[n]), Math.abs(r[n]));
    }
  }
  assert(peak > 0 && maxVoices === limit, "scenario must sound and saturate the selected simulation limit");
  return {pcm, counts, maxVoices, notes};
}

const cases = [];
for (const pedal of [false, true]) for (const debug of [false, true]) {
  const a = await trial(modules.original, pedal, debug), b = await trial(modules["cache-fixo"], pedal, debug);
  assert(Buffer.from(a.pcm.buffer).equals(Buffer.from(b.pcm.buffer)), `audio mismatch with pedal=${pedal}`);
  assert.deepEqual(a.counts, b.counts);
  cases.push({pedal, debug, notes: a.notes, maxVoices: a.maxVoices, samplesCompared: a.pcm.length,
    fixedMasks: masks, float32BitIdentical: true, blockVoiceCountsIdentical: true});
}
const report = {scope: "WASM with 8-voice normal and experimental 16-voice debug limits, three FM6 layers, alternating forced fixed-mode masks before successive notes, with and without pedal; no hardware performance claim.", cases};
await writeFile(join(dir, "resultados-reutilizacao.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
