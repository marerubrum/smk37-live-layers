// SPDX-License-Identifier: GPL-3.0-only
// Paired host timing for experimental measured-peak voice selection.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-roubo-custo-motores.mjs <experiment-directory>");
const q = 88, steps = 2000, names = ["mais-antiga", "pico-ponderado"];
const modules = Object.fromEntries(await Promise.all(names.map(async name =>
  [name, await WebAssembly.compile(await readFile(join(dir, `${name}.wasm`)))])));
const scenes = [{name: "synth", patches: [95, 95, 95]}, {name: "mixed", patches: [95, 31, 95]},
  {name: "fm", patches: [31, 31, 31]}];
const percentile = (values, p) => { const s = [...values].sort((a, b) => a - b); return s[Math.ceil(p * s.length) - 1]; };
const median = values => { const s = [...values].sort((a, b) => a - b); return (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

async function trial(module, scene, pedal) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(44100), 0); e.sim_splash_set(0);
  const render = n => { for (let i = 0; i < n; i++) e.sim_render(q); };
  render(250); e.sim_fm_layers_begin(); e.sim_policy_priority(0);
  for (let p = 0; p < 3; p++) {
    assert.equal(e.sim_fm_layer(p, 31, 1, 80, 0, 0, 0), 1);
    if (scene.patches[p] !== 31) e.sim_line_load(p, scene.patches[p], 0, 127);
  }
  render(250); assert.equal(e.sim_ui(22), 8);
  if (pedal) { e.sim_pedal(1000); render(75); }
  for (const key of [8, 12, 15]) e.sim_key(key, 1);
  render(100); assert.equal(e.sim_voices(), 8);
  const times = [], eventTimes = [];
  let events = 0, gated = 0, sampled = 0;
  const start = performance.now();
  for (let i = 0; i < steps; i++) {
    if (i % 40 === 0) e.sim_key(18 + Math.floor(i / 40) % 12, 1);
    if (i % 40 === 30) e.sim_key(18 + Math.floor(i / 40) % 12, 0);
    const t = performance.now(); e.sim_render(q); const elapsed = performance.now() - t;
    times.push(elapsed);
    if (i % 40 === 0) { eventTimes.push(elapsed); events++; }
    if (i % 50 === 0) { gated += e.sim_voices(); sampled++; }
  }
  return {hostMs: performance.now() - start, eventCount: events, meanGatedVoices: gated / sampled,
    p99BlockUs: percentile(times, 0.99) * 1000, maxBlockUs: Math.max(...times) * 1000,
    medianEventBlockUs: percentile(eventTimes, 0.5) * 1000};
}

const cases = [];
for (const scene of scenes) for (const pedal of [false, true]) {
  for (const name of names) await trial(modules[name], scene, pedal);
  const runs = Object.fromEntries(names.map(name => [name, []]));
  for (let i = 0; i < 12; i++) for (const name of i % 2 ? [...names].reverse() : names)
    runs[name].push(await trial(modules[name], scene, pedal));
  assert.equal(runs["mais-antiga"][0].eventCount, 50);
  cases.push({scene: scene.name, patches: scene.patches, pedal, eventCount: 50,
    meanGatedVoices: Object.fromEntries(names.map(name => [name, median(runs[name].map(r => r.meanGatedVoices))])),
    medianHostMs: Object.fromEntries(names.map(name => [name, median(runs[name].map(r => r.hostMs))])),
    medianPairedDeltaMs: median(runs["mais-antiga"].map((r, i) => runs["pico-ponderado"][i].hostMs - r.hostMs)),
    medianP99BlockUs: Object.fromEntries(names.map(name => [name, median(runs[name].map(r => r.p99BlockUs))])),
    medianMaximumBlockUs: Object.fromEntries(names.map(name => [name, median(runs[name].map(r => r.maxBlockUs))])),
    medianEventBlockUs: Object.fromEntries(names.map(name => [name, median(runs[name].map(r => r.medianEventBlockUs))])), runs});
}
const report = {scope: "Node/WASM elapsed timing with 8-voice normal limit, three SYN/FM layers and repeated notes. Per-call timers include host scheduling and measurement overhead; they do not represent physical render deadlines or SMK CPU.", simulatedMs: steps * q * 1000 / 44100, cases};
await writeFile(join(dir, "custo-motores.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({scope: report.scope, simulatedMs: report.simulatedMs, cases: cases.map(({runs, ...entry}) => entry)}, null, 2));
