// SPDX-License-Identifier: GPL-3.0-only
// Host timing of the end of a long drum tail; not device performance.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-bateria-limiares-custo.mjs <experiment-directory>");
const shifts = [19, 20, 21], q = 256, waitBlocks = 517, measureBlocks = 120;
const modules = Object.fromEntries(await Promise.all(shifts.map(async shift =>
  [shift, await WebAssembly.compile(await readFile(join(dir, `limiar-${shift}.wasm`)))])));
const median = values => { const s = [...values].sort((a, b) => a - b); return (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

async function trial(module, parts, velocity) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(44100), 0); e.sim_splash_set(0);
  const run = n => { for (let i = 0; i < n; i++) e.sim_render(q); };
  run(100); e.sim_fm_layers_begin();
  for (let p = 0; p < 3; p++) {
    assert.equal(e.sim_fm_layer(p, 31, p < parts ? 1 : 0, 80, 0, 0, 0), 1);
    e.sim_line_load(p, 345, 0, 127);
  }
  assert.equal(e.sim_fm_sends(0, 0, 0, 0), 1);
  run(100); for (let p = 0; p < parts; p++) assert.equal(e.sim_part(p, 11), 2);
  e.sim_velocity(velocity); e.sim_key(12, 1); run(waitBlocks);
  assert.equal(e.sim_voices(), 0);
  let busySamples = 0;
  const start = performance.now();
  for (let i = 0; i < measureBlocks; i++) {
    e.sim_render(q);
    for (let p = 0; p < parts; p++) busySamples += e.sim_part(p, 12);
  }
  return {hostMs: performance.now() - start, meanBusyParts: busySamples / measureBlocks};
}

const cases = [];
for (const parts of [1, 3]) for (const velocity of [35, 127]) {
  for (const shift of shifts) await trial(modules[shift], parts, velocity);
  const runs = Object.fromEntries(shifts.map(shift => [shift, []]));
  for (let i = 0; i < 12; i++) {
    const order = i % 2 ? [21, 20, 19] : [19, 20, 21];
    for (const shift of order) runs[shift].push(await trial(modules[shift], parts, velocity));
  }
  assert(runs[19].every(r => r.meanBusyParts > runs[21][0].meanBusyParts), "original should remain active longer");
  cases.push({parts, velocity, meanBusyParts: Object.fromEntries(shifts.map(s => [s, median(runs[s].map(r => r.meanBusyParts))])),
    medianHostMs: Object.fromEntries(shifts.map(s => [s, median(runs[s].map(r => r.hostMs))])),
    medianPairedDeltaMs: Object.fromEntries([20, 21].map(s => [s, median(runs[19].map((r, i) => runs[s][i].hostMs - r.hostMs))])), runs});
}
const report = {scope: "Node/WASM, Deep Boom kick, one or three independent drum parts, no FM voices. Measurement begins after 517 blocks (~3.00s) and spans 120 blocks (~0.70s); per-block active-state queries and host scheduling are included. Timing does not measure SMK CPU or audio deadlines. Earlier audio and retrigger caveats still apply.", cases};
await writeFile(join(dir, "custo-limiares.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({scope: report.scope, cases: cases.map(({runs, ...entry}) => entry)}, null, 2));
