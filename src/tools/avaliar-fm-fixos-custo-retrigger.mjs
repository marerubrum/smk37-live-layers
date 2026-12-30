// SPDX-License-Identifier: GPL-3.0-only
// Paired host timing of FM fixed-frequency caching under repeated note allocation.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-fm-fixos-custo-retrigger.mjs <experiment-directory>");
const q = 88, steps = 2400, names = ["original", "cache-fixo"];
const modules = Object.fromEntries(await Promise.all(names.map(async name =>
  [name, await WebAssembly.compile(await readFile(join(dir, `${name}.wasm`)))])));
const catalog = JSON.parse(await readFile(join(dir, "catalogo-fixos.json")));
const patches = [30, 31, 145, 327].map(id => {
  const patch = catalog.items.find(item => item.id === id);
  assert(patch, `missing patch ${id}`);
  return patch;
});

async function trial(module, patch, period) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(44100), 0);
  e.sim_splash_set(0);
  for (let i = 0; i < 250; i++) e.sim_render(q);
  e.sim_fm_layers_begin();
  for (let p = 0; p < 3; p++) assert.equal(e.sim_fm_layer(p, patch.id, 1, 80, 0, 0, 0), 1);
  for (let i = 0; i < 250; i++) e.sim_render(q);
  assert.equal(e.sim_ui(22), 8);
  e.sim_pedal(1000);
  for (let i = 0; i < 75; i++) e.sim_render(q);
  for (const key of [8, 12, 15]) e.sim_key(key, 1);
  for (let i = 0; i < 100; i++) e.sim_render(q);
  assert.equal(e.sim_experimental_fm6_voice_fixed(0), patch.fixedMask);
  assert.equal(e.sim_voices(), 8);
  let notes = 0, voiceTotal = 0, samples = 0;
  const started = performance.now();
  for (let i = 0; i < steps; i++) {
    if (i % period === 0) {
      const key = 18 + (i / period) % 12;
      e.sim_key(key, 1);
      notes++;
    }
    if (i % period === Math.floor(period / 2)) e.sim_key(18 + Math.floor(i / period) % 12, 0);
    e.sim_render(q);
    if (i % 50 === 0) { voiceTotal += e.sim_voices(); samples++; }
  }
  return {hostMs: performance.now() - started, notes, meanGatedVoices: voiceTotal / samples};
}

const median = values => {
  const s = [...values].sort((a, b) => a - b);
  return (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const cases = [];
for (const patch of patches) for (const period of [12, 200]) {
  for (const name of names) await trial(modules[name], patch, period);
  const runs = Object.fromEntries(names.map(name => [name, []]));
  for (let i = 0; i < 12; i++)
    for (const name of i % 2 ? [...names].reverse() : names)
      runs[name].push(await trial(modules[name], patch, period));
  assert.equal(runs.original[0].notes, runs["cache-fixo"][0].notes);
  assert.equal(runs.original[0].meanGatedVoices, runs["cache-fixo"][0].meanGatedVoices);
  cases.push({id: patch.id, name: patch.name, fixedOperators: patch.fixedOperators, periodBlocks: period,
    simulatedMs: steps * q * 1000 / 44100, notes: runs.original[0].notes,
    meanGatedVoices: runs.original[0].meanGatedVoices,
    medianOriginalMs: median(runs.original.map(run => run.hostMs)),
    medianCacheMs: median(runs["cache-fixo"].map(run => run.hostMs)),
    medianPairedDeltaMs: median(runs.original.map((run, i) => runs["cache-fixo"][i].hostMs - run.hostMs)), runs});
}
const report = {scope: "Node/WASM paired host elapsed timing, 8-voice limit, three layers of each built-in patch, pedal held, repeated note events. Includes event dispatch, sampling and host scheduling; not SMK CPU or deadline measurements.", cases};
await writeFile(join(dir, "custo-retrigger.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({scope: report.scope, cases: cases.map(({runs, ...entry}) => entry)}, null, 2));
