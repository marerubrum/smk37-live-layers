// SPDX-License-Identifier: GPL-3.0-only
// A synthetic same-layer voice-stealing experiment; no audibility judgement or hardware timing.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-roubo.mjs <experiment-directory>");
const rate = 44100, variants = ["mais-antiga", "menor-pico"];
const binaries = Object.fromEntries(await Promise.all(variants.map(async (v) => [v, await readFile(join(dir, `${v}.wasm`))])));
const db = (v) => v > 0 ? Number((20 * Math.log10(v)).toFixed(2)) : null;
function wav(pcm) {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), 44 + 2 * i);
  return b;
}
async function trial(bytes, oldVelocity, newVelocity) {
  const { instance } = await WebAssembly.instantiate(bytes, {}), e = instance.exports;
  assert.equal(e.sim_init(rate), 0); e.sim_splash_set(0);
  const run = (ms) => { for (let i = 0; i < ms; i += 2) e.sim_render(88); };
  run(500); e.sim_fm_layers_begin();
  assert.equal(e.sim_fm_layer(1, 31, 0, 80, 0, 0, 0), 1);
  assert.equal(e.sim_fm_layer(0, 31, 1, 80, 0, 0, 0), 1);
  run(500);
  e.sim_velocity(oldVelocity); e.sim_key(7, 1); run(70); e.sim_key(7, 0); run(30);
  e.sim_velocity(newVelocity); e.sim_key(8, 1); run(70); e.sim_key(8, 0); run(30);
  e.sim_velocity(100);
  for (let k = 9; k <= 14; k++) { e.sim_key(k, 1); run(20); }
  const before = [e.sim_probe_note(55), e.sim_probe_note(56)];
  assert.deepEqual(before, [1, 1], "both released notes must be alive before voice stealing");
  e.sim_key(15, 1);
  let after;
  const pcm = new Float32Array(250 * 88 * 2);
  for (let block = 0; block < 250; block++) {
    e.sim_render(88);
    if (block === 5) after = [e.sim_probe_note(55), e.sim_probe_note(56)];
    const l = new Float32Array(e.memory.buffer, e.sim_out_l(), 88), r = new Float32Array(e.memory.buffer, e.sim_out_r(), 88);
    for (let i = 0; i < 88; i++) { pcm[(block * 88 + i) * 2] = l[i]; pcm[(block * 88 + i) * 2 + 1] = r[i]; }
  }
  assert.equal(after[0] + after[1], 1, "exactly one release must be stolen");
  assert.equal(e.sim_probe_note(63), 1, "new note must sound");
  return { after, pcm };
}

await mkdir(join(dir, "audio"), { recursive: true });
const report = { scope: "Two released FM6 Piano 2 notes, six held notes, then a ninth note; same layer. Velocity is a proxy, not an audibility guarantee. WASM is not hardware.", scenarios: [] };
for (const scenario of [{ name: "nova-suave", oldVelocity: 127, newVelocity: 35 }, { name: "antiga-suave", oldVelocity: 35, newVelocity: 127 }]) {
  const runs = {};
  for (const variant of variants) {
    runs[variant] = await trial(binaries[variant], scenario.oldVelocity, scenario.newVelocity);
    await writeFile(join(dir, "audio", `${scenario.name}-${variant}.wav`), wav(runs[variant].pcm));
  }
  let diffSq = 0, peak = 0;
  const onsetStep = {};
  for (const v of variants) {
    let step = 0;
    for (let i = 2; i < Math.min(runs[v].pcm.length, Math.floor(rate * 0.03) * 2); i++) step = Math.max(step, Math.abs(runs[v].pcm[i] - runs[v].pcm[i - 2]));
    onsetStep[v] = db(step);
  }
  for (let i = 0; i < runs[variants[0]].pcm.length; i++) {
    const d = runs[variants[1]].pcm[i] - runs[variants[0]].pcm[i]; diffSq += d * d; peak = Math.max(peak, Math.abs(d));
  }
  report.scenarios.push({ ...scenario, survivingReleasedNotes: Object.fromEntries(variants.map((v) => [v, runs[v].after])), differenceRmsDbfs: db(Math.sqrt(diffSq / runs[variants[0]].pcm.length)), differencePeakDbfs: db(peak), maxSampleStepFirst30msDbfs: onsetStep });
}
async function benchmark(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, {}), e = instance.exports;
  assert.equal(e.sim_init(rate), 0); e.sim_splash_set(0);
  for (let i = 0; i < 250; i++) e.sim_render(88);
  e.sim_fm_layers_begin();
  assert.equal(e.sim_fm_layer(2, 105, 1, 80, 0, 0, 0), 1);
  for (let i = 0; i < 250; i++) e.sim_render(88);
  for (const k of [8, 12, 15]) e.sim_key(k, 1);
  for (let i = 0; i < 250; i++) e.sim_render(88);
  const initialVoices = e.sim_voices(), counts = [];
  const start = performance.now();
  for (let i = 0; i < 1500; i++) {
    if (i > 0 && i % 400 === 0) { for (const k of [8, 12, 15]) e.sim_key(k, 0); }
    if (i > 0 && i % 400 === 10) { for (const k of [8, 12, 15]) e.sim_key(k, 1); }
    e.sim_render(88);
    if (i % 100 === 0) counts.push(e.sim_voices());
  }
  return { hostElapsedMs: performance.now() - start, initialGatedVoices: initialVoices, gatedVoices: counts };
}
report.hostBenchmark = { disclaimer: "Node/WASM elapsed time includes the simulator and host scheduling; it is not SMK CPU load.", simulatedMs: 1500 * 88 * 1000 / rate, runs: Object.fromEntries(variants.map((v) => [v, []])) };
for (let i = 0; i < 5; i++) for (const v of i % 2 ? [...variants].reverse() : variants) report.hostBenchmark.runs[v].push(await benchmark(binaries[v]));
await writeFile(join(dir, "resultados.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`Saved voice-stealing results to ${join(dir, "resultados.json")}`);
