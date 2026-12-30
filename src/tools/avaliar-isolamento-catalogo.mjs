// SPDX-License-Identifier: GPL-3.0-only
// Compare adapted-engine catalog patches in sequential isolation variants.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-isolamento-catalogo.mjs <experiment-directory>");
const q = 88, names = ["original", "isolado"];
const modules = Object.fromEntries(await Promise.all(names.map(async name =>
  [name, await WebAssembly.compile(await readFile(join(dir, `${name}.wasm`)))])));
const catalog = JSON.parse(await readFile(join(dir, "catalog/catalog.json")));
const patches = catalog.patches.filter(p => ["fm2", "fm6", "org", "voc"].includes(p.engine));
assert(patches.length > 0);

async function trial(module, patch) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(44100), 0); e.sim_splash_set(0);
  for (let i = 0; i < 250; i++) e.sim_render(q);
  e.sim_load_patch(patch.id);
  for (let i = 0; i < 100; i++) e.sim_render(q);
  const pcm = new Float32Array(600 * q * 2), counts = [];
  let peak = 0;
  for (let b = 0; b < 600; b++) {
    if (b === 0) { e.sim_velocity(100); for (const k of [12, 15, 19]) e.sim_key(k, 1); }
    if (b === 50) e.sim_pedal(1000);
    if (b === 100) for (const k of [12, 15, 19]) e.sim_key(k, 0);
    if (b === 120) { e.sim_velocity(55); for (const k of [14, 17, 21]) e.sim_key(k, 1); }
    if (b === 200) e.sim_midi(0xe0, 0, 96);
    if (b === 250) for (const k of [14, 17, 21]) e.sim_key(k, 0);
    if (b === 300) { e.sim_pedal(0); e.sim_midi(0xe0, 0, 64); }
    e.sim_render(q);
    const left = new Float32Array(e.memory.buffer, e.sim_out_l(), q), right = new Float32Array(e.memory.buffer, e.sim_out_r(), q);
    for (let i = 0; i < q; i++) {
      pcm[2 * (b * q + i)] = left[i]; pcm[2 * (b * q + i) + 1] = right[i];
      peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    }
    if (b % 20 === 0) counts.push(e.sim_voices());
  }
  return {pcm, counts, peak};
}
const cases = [];
for (const patch of patches) {
  const a = await trial(modules.original, patch), b = await trial(modules.isolado, patch);
  assert(Buffer.from(a.pcm.buffer).equals(Buffer.from(b.pcm.buffer)), `audio differs for ${patch.id}/${patch.name}`);
  assert.deepEqual(a.counts, b.counts, `voice count differs for ${patch.id}/${patch.name}`);
  cases.push({id: patch.id, name: patch.name, engine: patch.engine, peak: a.peak, float32BitIdentical: true});
}
const report = {scope: "Each built-in FM2, FM6, ORG and VOC patch in one sequential WASM gesture with pedal, chord change and MIDI bend. No imported voices, concurrency, physical timing or device safety claim.",
  cases, silentCases: cases.filter(c => !c.peak).map(c => c.id)};
await writeFile(join(dir, "resultados-catalogo-isolado.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({cases: cases.length, silentCases: report.silentCases}));
