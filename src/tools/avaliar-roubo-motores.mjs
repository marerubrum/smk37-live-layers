// SPDX-License-Identifier: GPL-3.0-only
// Compare release stealing across an analog SYN and an adapted FM6 layer.
import assert from "node:assert/strict";
import {readFile, writeFile, mkdir} from "node:fs/promises";
import {join} from "node:path";

const dir = process.argv[2];
const fault = process.argv[3];
assert(dir && (!fault || ["invalidate-0", "invalidate-1"].includes(fault)), "usage: node tools/avaliar-roubo-motores.mjs <experiment-directory> [invalidate-0|invalidate-1]");
const rate = 44100, q = 88, variants = ["mais-antiga", "menor-pico", "pico-ponderado"];
const modules = Object.fromEntries(await Promise.all(variants.map(async name =>
  [name, await WebAssembly.compile(await readFile(join(dir, `${name}.wasm`)))])));

async function trial(module, synPatch, volumes) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(rate), 0);
  e.sim_splash_set(0);
  const run = n => { for (let i = 0; i < n; i++) e.sim_render(q); };
  run(250); e.sim_fm_layers_begin(); e.sim_policy_priority(0);
  assert.equal(e.sim_fm_layer(0, 31, 1, 99, 0, 0, 0), 1);
  e.sim_line_load(0, synPatch, 0, 127);
  assert.equal(e.sim_fm_layer(1, 31, 1, volumes[1], 0, 0, 0), 1);
  run(250); assert.equal(e.sim_ui(22), 8);
  e.sim_velocity(100);
  for (const k of [7, 8]) { e.sim_key(k, 1); run(5); e.sim_key(k, 0); run(5); }
  for (const k of [9, 10]) { e.sim_key(k, 1); run(5); }
  const snapshot = () => [0, 1].map(p => [55, 56, 57, 58, 59].map(n => e.sim_probe_part_note(p, n)));
  const before = snapshot();
  assert.deepEqual(before, [[1, 1, 1, 1, 0], [1, 1, 1, 1, 0]], `expected four voices per layer, SYN patch ${synPatch}`);
  if (fault) assert.equal(e.sim_invalidate_release_peak(Number(fault.at(-1))), 2, "fault must affect both releases in selected layer");
  e.sim_key(11, 1);
  const pcm = new Float32Array(300 * q * 2);
  let after;
  for (let b = 0; b < 300; b++) {
    e.sim_render(q);
    if (b === 5) after = snapshot();
    const l = new Float32Array(e.memory.buffer, e.sim_out_l(), q), r = new Float32Array(e.memory.buffer, e.sim_out_r(), q);
    for (let i = 0; i < q; i++) { pcm[2 * (b * q + i)] = l[i]; pcm[2 * (b * q + i) + 1] = r[i]; }
  }
  assert.equal(after[0][4] + after[1][4], 2);
  return {before, after, pcm};
}

function wav(pcm) {
  const out = Buffer.alloc(44 + pcm.length * 2);
  out.write("RIFF", 0); out.writeUInt32LE(36 + pcm.length * 2, 4); out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22);
  out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34);
  out.write("data", 36); out.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) {
    assert(Math.abs(pcm[i]) < 1, "comparison WAV would clip");
    out.writeInt16LE(Math.round(pcm[i] * 32767), 44 + i * 2);
  }
  return out;
}
const db = value => value ? Number((20 * Math.log10(value)).toFixed(2)) : null;
async function control(module, synPatch) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(rate), 0); e.sim_splash_set(0);
  for (let i = 0; i < 250; i++) e.sim_render(q);
  e.sim_fm_layers_begin();
  assert.equal(e.sim_fm_layer(0, 31, 1, 99, 0, 0, 0), 1);
  e.sim_line_load(0, synPatch, 0, 127);
  assert.equal(e.sim_fm_layer(1, 31, 1, 80, 0, 0, 0), 1);
  for (let i = 0; i < 250; i++) e.sim_render(q);
  e.sim_key(7, 1); e.sim_key(9, 1);
  const pcm = new Float32Array(400 * q * 2);
  for (let b = 0; b < 400; b++) {
    if (b === 200) { e.sim_key(7, 0); e.sim_key(9, 0); }
    e.sim_render(q);
    assert(e.sim_voices() <= 4, "control must not require stealing");
    const l = new Float32Array(e.memory.buffer, e.sim_out_l(), q), r = new Float32Array(e.memory.buffer, e.sim_out_r(), q);
    for (let i = 0; i < q; i++) { pcm[2 * (b * q + i)] = l[i]; pcm[2 * (b * q + i) + 1] = r[i]; }
  }
  return Buffer.from(pcm.buffer);
}
for (const synPatch of [46, 95, 150]) {
  const original = await control(modules["mais-antiga"], synPatch);
  for (const name of variants.slice(1)) assert(original.equals(await control(modules[name], synPatch)), `control audio differs for ${synPatch}/${name}`);
}
const cases = [];
const audioDir = fault ? `audio-motores-${fault}` : "audio-motores";
await mkdir(join(dir, audioDir), {recursive: true});
for (const synPatch of [46, 95, 150]) for (const volumes of [[99, 25], [99, 80], [99, 99]]) {
  const runs = {};
  for (const name of variants) runs[name] = await trial(modules[name], synPatch, volumes);
  const reference = runs["mais-antiga"].pcm, weighted = runs["pico-ponderado"].pcm;
  if (fault) for (const name of variants.slice(1)) {
    assert(Buffer.from(reference.buffer).equals(Buffer.from(runs[name].pcm.buffer)), `fault fallback differs for ${synPatch}/${volumes}/${name}`);
    assert.deepEqual(runs[name].after, runs["mais-antiga"].after);
  }
  let sum = 0, peak = 0;
  for (let i = 0; i < reference.length; i++) {
    const d = weighted[i] - reference[i]; sum += d * d; peak = Math.max(peak, Math.abs(d));
  }
  const gap = Math.round(rate * 0.4) * 2, comparison = new Float32Array(reference.length + gap + weighted.length);
  comparison.set(reference); comparison.set(weighted, reference.length + gap);
  const file = `${synPatch}-${volumes.join("-")}.wav`;
  await writeFile(join(dir, audioDir, file), wav(comparison));
  cases.push({synPatch, volumes, before: runs["mais-antiga"].before,
    after: Object.fromEntries(variants.map(name => [name, runs[name].after])),
    weightedDifferenceRmsDbfs: db(Math.sqrt(sum / reference.length)), weightedDifferencePeakDbfs: db(peak), file});
}
const report = {scope: "WASM, SYN plus FM6 Piano 2, two released keys and two held keys followed by another key, eight voices, 150ms experimental release, main priority off. Optional fault invalidates peak measurements on one layer. WAVs: oldest then weighted, unnormalized. No audibility or hardware claim.", fault: fault ?? null, controlNoStealingBitIdentical: true, cases};
await writeFile(join(dir, fault ? `resultados-motores-${fault}.json` : "resultados-motores.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
