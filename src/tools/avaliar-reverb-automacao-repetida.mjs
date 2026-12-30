// SPDX-License-Identifier: GPL-3.0-only
// Compare repeated size automation in the simulator, not device performance.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";

const dir = process.argv[2];
const released = process.argv[3] === "released";
assert(dir && (!process.argv[3] || released), "usage: node tools/avaliar-reverb-automacao-repetida.mjs <experiment-directory> [released]");
const rate = 44100, quantum = 88, duration = 8 * rate;
const modules = Object.fromEntries(await Promise.all(["original", "adaptativo"].map(async name =>
  [name, await WebAssembly.compile(await readFile(join(dir, `${name}.wasm`)))])));

async function trial(module, interval) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(rate), 0);
  e.sim_splash_set(0);
  for (let i = 0; i < 250; i++) e.sim_render(quantum);
  e.sim_fm_layers_begin();
  assert.equal(e.sim_fm_layer(1, 31, 0, 80, 0, 0, 0), 1);
  assert.equal(e.sim_fm_layer(0, 105, 1, 80, 0, 0, 0), 1);
  e.sim_experimental_reverb_parameters(80, 100, 0);
  assert.equal(e.sim_fm_sends(0, 0, 0, 70), 1);
  for (let i = 0; i < 250; i++) e.sim_render(quantum);
  [8, 12, 15].forEach(k => e.sim_key(k, 1));
  for (let i = 0; i < 250; i++) e.sim_render(quantum);
  assert.equal(e.sim_fm_sends(0, 0, 0, 0), 1);
  if (released) {
    [8, 12, 15].forEach(k => e.sim_key(k, 0));
    for (let i = 0; i < 250; i++) e.sim_render(quantum);
    assert.equal(e.sim_voices(), 0, "released notes must end before measurement");
  } else assert.equal(e.sim_voices(), 3);

  const pcm = new Float32Array(duration * 2);
  const period = interval ? Math.round(interval * rate) : duration + 1;
  let frame = 0, next = period, changes = 0, activeFrames = 0;
  const start = performance.now();
  while (frame < duration) {
    if (frame === next) {
      changes++;
      e.sim_experimental_reverb_parameters(changes % 2 ? 81 : 80, 100, 0);
      next += period;
    }
    const n = Math.min(quantum, duration - frame, next - frame);
    e.sim_render(n);
    if (e.sim_experimental_reverb_active()) activeFrames += n;
    const left = new Float32Array(e.memory.buffer, e.sim_out_l(), n);
    const right = new Float32Array(e.memory.buffer, e.sim_out_r(), n);
    for (let i = 0; i < n; i++) {
      pcm[2 * (frame + i)] = left[i];
      pcm[2 * (frame + i) + 1] = right[i];
    }
    frame += n;
  }
  return {pcm, hostMs: performance.now() - start, activeFrames, stops: e.sim_experimental_reverb_stops(), changes};
}

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const db = value => value ? Number((20 * Math.log10(value)).toFixed(2)) : null;
const cases = [];
for (const interval of [0, 0.1, 0.25, 0.5, 1, 2]) {
  for (const name of Object.keys(modules)) await trial(modules[name], interval);
  const runs = {original: [], adaptativo: []};
  for (let i = 0; i < 5; i++) {
    for (const name of i % 2 ? ["adaptativo", "original"] : ["original", "adaptativo"])
      runs[name].push(await trial(modules[name], interval));
  }
  const a = runs.original[0], b = runs.adaptativo[0];
  let sum = 0, peak = 0, referenceSum = 0, referencePeak = 0, referenceNonzero = 0;
  for (let i = 0; i < a.pcm.length; i++) {
    const diff = a.pcm[i] - b.pcm[i];
    sum += diff * diff;
    peak = Math.max(peak, Math.abs(diff));
    referenceSum += a.pcm[i] * a.pcm[i];
    referencePeak = Math.max(referencePeak, Math.abs(a.pcm[i]));
    if (a.pcm[i] !== 0) referenceNonzero++;
  }
  assert.equal(a.changes, b.changes);
  assert(a.activeFrames > 0);
  if (!interval) assert(b.stops > 0 && b.activeFrames < a.activeFrames, "control must stop");
  cases.push({intervalSeconds: interval || null, changes: b.changes,
    referenceActiveSeconds: a.activeFrames / rate, candidateActiveSeconds: b.activeFrames / rate,
    referenceRmsDbfs: db(Math.sqrt(referenceSum / a.pcm.length)), referencePeakDbfs: db(referencePeak), referenceNonzeroSamples: referenceNonzero,
    candidateStops: b.stops, differenceRmsDbfs: db(Math.sqrt(sum / a.pcm.length)),
    differencePeakDbfs: db(peak), referenceHostMedianMs: median(runs.original.map(x => x.hostMs)),
    candidateHostMedianMs: median(runs.adaptativo.map(x => x.hostMs)),
    pairedDeltaMedianMs: median(runs.original.map((x, i) => runs.adaptativo[i].hostMs - x.hostMs))});
}
const report = {scope: `Node/WASM, three Strings notes ${released ? "released and finished before measurement" : "held"}, reverb send off; size alternates 80/81. Timing includes audio copying, automation and host scheduling, not SMK CPU. One gesture and preset do not establish general behavior.`, simulatedSeconds: duration / rate, cases};
await writeFile(join(dir, released ? "resultados-automacao-repetida-solto.json" : "resultados-automacao-repetida.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
