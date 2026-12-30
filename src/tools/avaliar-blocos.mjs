// SPDX-License-Identifier: GPL-3.0-only
// Host-only experiment; a global block-size variant does not model a mode-specific DMA transition.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-blocos.mjs <experiment-directory>");
const sizes = [256, 320, 384, 448];
const files = Object.fromEntries(await Promise.all(sizes.map(async (n) => [n, await readFile(join(dir, `bloco-${n}.wasm`))])));
const rate = 44100;

async function boot(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, {}), e = instance.exports;
  assert.equal(e.sim_init(rate), 0); e.sim_splash_set(0);
  for (let i = 0; i < 250; i++) e.sim_render(88);
  e.sim_fm_layers_begin();
  for (let i = 0; i < 250; i++) e.sim_render(88);
  return e;
}

async function onset(bytes, offset) {
  const e = await boot(bytes);
  assert.equal(e.sim_fm_layer(1, 31, 0, 80, 0, 0, 0), 1);
  for (let i = 0; i < 250; i++) e.sim_render(88);
  for (let i = 0; i < offset; i++) e.sim_render(1);
  e.sim_key(12, 1);
  for (let i = 0; i < 3000; i++) {
    e.sim_render(1);
    const sample = new Float32Array(e.memory.buffer, e.sim_out_l(), 1)[0];
    if (Math.abs(sample) > 0.0001) return { offset, firstAboveMinus80DbfsMs: Number((1000 * (i + 1) / rate).toFixed(2)) };
  }
  throw Error("Note onset not found");
}

async function benchmark(bytes, layers, fx) {
  const e = await boot(bytes);
  if (layers === 1) assert.equal(e.sim_fm_layer(1, 31, 0, 80, 0, 0, 0), 1);
  if (layers === 3) assert.equal(e.sim_fm_layer(2, 105, 1, 80, 0, 0, 0), 1);
  if (fx) { e.sim_fm_sends(0, 70, 35, 35); e.sim_fm_sends(1, 30, 0, 30); e.sim_fm_chorus(40, 50, 80); }
  e.sim_button(0, 1); for (let i = 0; i < 5; i++) e.sim_render(88);
  e.sim_button(1, 1); for (let i = 0; i < 5; i++) e.sim_render(88);
  e.sim_button(0, 0); e.sim_button(1, 0); for (let i = 0; i < 15; i++) e.sim_render(88);
  e.sim_pad(15, 100); for (let i = 0; i < 15; i++) e.sim_render(88); e.sim_pad(15, 0);
  e.sim_pedal(1000); for (let i = 0; i < 75; i++) e.sim_render(88);
  for (const k of [8, 12, 15, 19, 22]) e.sim_key(k, 1);
  for (let i = 0; i < 100; i++) e.sim_render(88);
  const initialVoices = e.sim_voices();
  let peak = 0;
  const start = performance.now();
  for (let i = 0; i < 1500; i++) {
    e.sim_render(88);
    const audio = new Float32Array(e.memory.buffer, e.sim_out_l(), 88);
    for (let j = 0; j < audio.length; j++) { assert(Number.isFinite(audio[j])); peak = Math.max(peak, Math.abs(audio[j])); }
  }
  return { layers, fx, initialGatedVoices: initialVoices, simulatedMs: 1500 * 88 * 1000 / rate, hostElapsedMs: performance.now() - start, peak };
}

const detailedLatency = process.argv[3] === "--latency";
const results = { disclaimer: "WASM on this computer; not SMK CPU or physical latency. All block sizes apply globally, including simulated MIDI; no USB or DMA transition is exercised.", sampleRate: rate, variants: {} };
for (const n of sizes) {
  const onsets = [];
  const offsets = detailedLatency ? Array.from({length:64},(_,i)=>Math.floor(i*n/64)) : [0, 32, 96, 192, 320, 440];
  for (const offset of offsets) onsets.push(await onset(files[n], offset));
  const scenarios = [];
  if (!detailedLatency) for (const layers of [1, 2, 3]) for (const fx of [false, true]) {
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await benchmark(files[n], layers, fx));
    scenarios.push({ layers, fx, runs });
  }
  const sorted = onsets.map(x=>x.firstAboveMinus80DbfsMs).sort((a,b)=>a-b);
  results.variants[n] = { blockMs: n * 1000 / rate, onsets, onsetSummaryMs: { min:sorted[0], median:sorted[Math.floor(sorted.length/2)], p95:sorted[Math.ceil(sorted.length*.95)-1], max:sorted.at(-1) }, scenarios };
}
const resultFile=detailedLatency?"resultados-latencia.json":"resultados.json";
await writeFile(join(dir, resultFile), JSON.stringify(results, null, 2) + "\n");
console.log(`Saved host block-size experiment to ${join(dir, resultFile)}`);
