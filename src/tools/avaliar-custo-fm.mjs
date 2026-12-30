// SPDX-License-Identifier: GPL-3.0-only
// Timing is for Node/WASM on the host, not an SMK CPU measurement.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-custo-fm.mjs <experiment-directory>");
const variants = ["op-1120", "op-4096", "op-8192", "op-32768"];
const modules = Object.fromEntries(await Promise.all(variants.map(async (v) => [v, await WebAssembly.compile(await readFile(join(dir, `${v}.wasm`)))])));
async function trial(module, layers, fx) {
  const { exports: e } = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(44100), 0); e.sim_splash_set(0);
  for (let i = 0; i < 250; i++) e.sim_render(88);
  e.sim_fm_layers_begin();
  if (layers === 3) assert.equal(e.sim_fm_layer(2, 105, 1, 80, 0, 0, 0), 1);
  if (fx) { e.sim_fm_sends(0, 70, 35, 35); e.sim_fm_sends(1, 30, 0, 30); e.sim_fm_chorus(40, 50, 80); }
  for (let i = 0; i < 250; i++) e.sim_render(88);
  e.sim_pedal(1000); for (let i = 0; i < 75; i++) e.sim_render(88);
  for (const k of [8, 12, 15]) e.sim_key(k, 1);
  for (let i = 0; i < 250; i++) e.sim_render(88);
  const initialGatedVoices = e.sim_voices(), voiceCounts = [];
  const started = performance.now();
  for (let i = 0; i < 2000; i++) {
    if (i > 0 && i % 400 === 0) for (const k of [8, 12, 15]) e.sim_key(k, 0);
    if (i > 0 && i % 400 === 15) for (const k of [8, 12, 15]) e.sim_key(k, 1);
    e.sim_render(88);
    if (i % 100 === 0) voiceCounts.push(e.sim_voices());
  }
  return { hostElapsedMs: performance.now() - started, initialGatedVoices, voiceCounts };
}
const report = { scope: "Node/WASM benchmark, three-note retriggers with pedal; does not measure SMK CPU, timing deadlines or audio quality.", simulatedMs: 2000 * 88 * 1000 / 44100, scenarios: [] };
for (const layers of [2, 3]) for (const fx of [false, true]) {
  const runs = Object.fromEntries(variants.map((v) => [v, []]));
  for (let i = 0; i < 5; i++) for (const v of i % 2 ? [...variants].reverse() : variants) runs[v].push(await trial(modules[v], layers, fx));
  report.scenarios.push({ layers, fx, runs });
}
await writeFile(join(dir, "custo-host.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`Saved host-only FM cost benchmark to ${join(dir, "custo-host.json")}`);
