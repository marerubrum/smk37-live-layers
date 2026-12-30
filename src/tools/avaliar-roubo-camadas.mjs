// SPDX-License-Identifier: GPL-3.0-only
// Compare released voice selection with unequal layer gains; no hardware inference.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const dir = process.argv[2];
const releaseMs = Number(process.argv[3]);
assert(dir && [150, 500].includes(releaseMs), "usage: node tools/avaliar-roubo-camadas.mjs <experiment-directory> <150|500>");
const variants = ["mais-antiga", "menor-pico", "pico-ponderado"], rate = 44100, q = 88;
const bins = Object.fromEntries(await Promise.all(variants.map(async (v) => [v, await readFile(join(dir, `${v}.wasm`))])));
function wav(pcm) {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), 44 + 2 * i);
  return b;
}
async function trial(bytes, volumes) {
  const { instance } = await WebAssembly.instantiate(bytes, {}), e = instance.exports;
  assert.equal(e.sim_init(rate), 0); e.sim_splash_set(0);
  const run = n => { for (let i = 0; i < n; i++) e.sim_render(q); };
  run(250); e.sim_fm_layers_begin(); e.sim_policy_priority(0);
  for (let p = 0; p < 2; p++) assert.equal(e.sim_fm_layer(p, 31, 1, volumes[p], 0, 0, 0), 1);
  run(250); assert.equal(e.sim_ui(22), 8);
  e.sim_velocity(100);
  for (const k of [7, 8]) { e.sim_key(k, 1); run(5); e.sim_key(k, 0); run(5); }
  for (const k of [9, 10]) { e.sim_key(k, 1); run(5); }
  const snapshot = () => [0, 1].map(p => [55, 56, 57, 58, 59].map(n => e.sim_probe_part_note(p, n)));
  const before = snapshot(); assert.deepEqual(before, [[1,1,1,1,0],[1,1,1,1,0]]);
  e.sim_key(11, 1);
  const pcm = new Float32Array(300*q*2); let after;
  for (let b = 0; b < 300; b++) {
    e.sim_render(q); if (b === 5) after = snapshot();
    const l = new Float32Array(e.memory.buffer,e.sim_out_l(),q), r = new Float32Array(e.memory.buffer,e.sim_out_r(),q);
    for (let i = 0; i < q; i++) { pcm[2*(b*q+i)] = l[i]; pcm[2*(b*q+i)+1] = r[i]; }
  }
  assert.equal(after[0][4] + after[1][4], 2, "both layers of new note must start");
  assert.equal(after.flat().reduce((a,b)=>a+b,0), 8, "eight voices remain");
  return { before, after, pcm };
}
await mkdir(join(dir, "audio"), { recursive: true });
const report = { scope: "Dry FM6 Piano 2 on two layers; two released and two held keys, then a new two-layer key. Eight voices, normal main-layer priority disabled. Weighted score uses target layer level squared and patch trim, ignoring mixer ramp, pan, effects and other engines. Not device timing or audibility.", releaseMs, notes: [55,56,57,58,59], variants, scenarios: [] };
for (const volumes of [[80,25],[25,80],[80,80]]) {
  const label = volumes.join("-"), runs = {};
  for (const v of variants) { runs[v] = await trial(bins[v], volumes); await writeFile(join(dir,"audio",`${label}-${v}.wav`),wav(runs[v].pcm)); }
  if (volumes[0] !== volumes[1]) {
    const louder = volumes[0] > volumes[1] ? 0 : 1, quieter = 1 - louder;
    assert.deepEqual(runs["pico-ponderado"].after[louder].slice(0,2), [1,1]);
    assert.deepEqual(runs["pico-ponderado"].after[quieter].slice(0,2), [0,0]);
  }
  const silence = Math.round(rate*0.4)*2, composite = new Float32Array(variants.length*runs[variants[0]].pcm.length + 2*silence);
  let pos = 0; for (const v of variants) { composite.set(runs[v].pcm,pos); pos += runs[v].pcm.length + silence; }
  await writeFile(join(dir,"audio",`${label}-comparacao.wav`),wav(composite));
  report.scenarios.push({ volumes, before: runs[variants[0]].before, after: Object.fromEntries(variants.map(v=>[v,runs[v].after])) });
}
await writeFile(join(dir,"resultados-camadas.json"), JSON.stringify(report,null,2)+"\n");
console.log(`Saved ${report.scenarios.length} layer scenarios to ${dir}`);
