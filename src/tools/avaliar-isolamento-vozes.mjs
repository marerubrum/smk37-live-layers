// SPDX-License-Identifier: GPL-3.0-only
// Sequential per-voice output isolation: WASM equality and host-only timing.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";

const dir = process.argv[2];
const diagnose = process.argv[3] === "diagnose";
assert(dir && (!process.argv[3] || diagnose), "usage: node tools/avaliar-isolamento-vozes.mjs <experiment-directory> [diagnose]");
const q = 88, names = ["original", "isolado"];
const modules = Object.fromEntries(await Promise.all(names.map(async name =>
  [name, await WebAssembly.compile(await readFile(join(dir, `${name}.wasm`)))])));
const scenes = [[95, 31, 105], [7, 62, 132], [31, 31, 31], [95, 95, 95], [346, 31, 105]];

async function boot(module, patches, debug, send) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(44100), 0); e.sim_splash_set(0);
  const run = n => { for (let i = 0; i < n; i++) e.sim_render(q); };
  run(250); e.sim_fm_layers_begin();
  for (let p = 0; p < 3; p++) {
    assert.equal(e.sim_fm_layer(p, 31, 1, 80, 0, 0, 0), 1);
    if (patches[p] !== 31) e.sim_line_load(p, patches[p], 0, 127);
    assert.equal(e.sim_fm_sends(p, 0, 0, 0, send), 1);
  }
  run(250);
  if (debug) {
    e.sim_button(0, 1); run(5); e.sim_button(1, 1); run(5);
    e.sim_button(0, 0); e.sim_button(1, 0); run(15);
    e.sim_pad(15, 100); run(15); e.sim_pad(15, 0); run(15);
  }
  assert.equal(e.sim_ui(22), debug ? 16 : 8);
  return e;
}

async function trial(module, patches, debug, pedal, send) {
  const e = await boot(module, patches, debug, send), blocks = 700;
  const pcm = new Float32Array(blocks * q * 2), counts = [];
  let peak = 0;
  for (let b = 0; b < blocks; b++) {
    if (b === 0) { e.sim_velocity(100); for (const k of [7, 8, 9, 10, 11, 12]) e.sim_key(k, 1); }
    if (pedal && b === 30) e.sim_pedal(1000);
    if (b === 100) for (const k of [7, 8, 9]) e.sim_key(k, 0);
    if (b === 120) { e.sim_velocity(55); for (const k of [13, 14, 15]) e.sim_key(k, 1); }
    if (b === 220) for (const k of [10, 11, 12, 13, 14, 15]) e.sim_key(k, 0);
    if (pedal && b === 300) e.sim_pedal(0);
    if (b === 320) e.sim_midi(0xe0, 0, 96);
    if (b === 340) e.sim_midi(0xe0, 0, 64);
    e.sim_render(q);
    const l = new Float32Array(e.memory.buffer, e.sim_out_l(), q), r = new Float32Array(e.memory.buffer, e.sim_out_r(), q);
    for (let i = 0; i < q; i++) {
      pcm[2 * (b * q + i)] = l[i]; pcm[2 * (b * q + i) + 1] = r[i];
      peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
    }
    if (b % 20 === 0) counts.push(e.sim_voices());
  }
  assert(peak > 0, "scenario must produce audio");
  return {pcm, counts};
}

const cases = [];
for (const patches of scenes) for (const debug of [false, true]) for (const pedal of [false, true]) for (const send of [0, 35]) {
  const a = await trial(modules.original, patches, debug, pedal, send), b = await trial(modules.isolado, patches, debug, pedal, send);
  const equal = Buffer.from(a.pcm.buffer).equals(Buffer.from(b.pcm.buffer));
  const countsEqual = JSON.stringify(a.counts) === JSON.stringify(b.counts);
  let peakDiff = 0, sumDiff = 0, firstDifferenceSample = null;
  if (!equal) for (let i = 0; i < a.pcm.length; i++) {
    const d = a.pcm[i] - b.pcm[i];
    if (d && firstDifferenceSample === null) firstDifferenceSample = i;
    peakDiff = Math.max(peakDiff, Math.abs(d)); sumDiff += d * d;
  }
  if (!diagnose) { assert(equal, `audio differs: ${patches}/${debug}/${pedal}/${send}`); assert.deepEqual(a.counts, b.counts); }
  cases.push({patches, debug, pedal, reverbSend: send, maxGates: Math.max(...a.counts), float32BitIdentical: equal,
    countsEqual, firstDifferenceSample, peakDifference: peakDiff, rmsDifference: Math.sqrt(sumDiff / a.pcm.length)});
}

async function bench(module, debug) {
  const e = await boot(module, [31, 31, 105], debug, 35);
  e.sim_pedal(1000); for (const k of [7, 9, 11, 13, 15, 17]) e.sim_key(k, 1);
  for (let i = 0; i < 250; i++) e.sim_render(q);
  const voices = e.sim_voices(), start = performance.now();
  for (let i = 0; i < 2000; i++) e.sim_render(q);
  return {hostMs: performance.now() - start, initialGates: voices};
}
const median = values => { const s = [...values].sort((a, b) => a - b); return (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const benchmarks = [];
for (const debug of [false, true]) {
  for (const name of names) await bench(modules[name], debug);
  const runs = {original: [], isolado: []};
  for (let i = 0; i < 12; i++) for (const name of i % 2 ? [...names].reverse() : names) runs[name].push(await bench(modules[name], debug));
  assert(runs.original.every(r => r.initialGates === (debug ? 16 : 8)));
  benchmarks.push({debug, initialGates: runs.original[0].initialGates,
    medianOriginalMs: median(runs.original.map(r => r.hostMs)), medianIsolatedMs: median(runs.isolado.map(r => r.hostMs)),
    medianPairedDeltaMs: median(runs.original.map((r, i) => runs.isolado[i].hostMs - r.hostMs)), runs});
}
const report = {scope: `Sequential WASM only: ${diagnose ? "voices are prepared then rendered in two parity groups and summed in original order" : "each voice renders to a 32-int temporary buffer and is summed in original order"}. Shared engine state remains shared; this does not implement parallel work. Host timing does not measure SMK CPU or safety.`,
  simulatedBenchmarkMs: 2000 * q * 1000 / 44100, cases, benchmarks};
await writeFile(join(dir, diagnose ? "resultados-isolamento-diagnostico.json" : "resultados-isolamento.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({cases: cases.length, audioDifferences: cases.filter(x => !x.float32BitIdentical).length,
  countDifferences: cases.filter(x => !x.countsEqual).length, benchmarks: benchmarks.map(({runs, ...entry}) => entry)}, null, 2));
