// SPDX-License-Identifier: GPL-3.0-only
// Layer and sustain comparisons. WAVs preserve each mix; equal sample values do not imply equal loudness.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const [wasmPath, output] = process.argv.slice(2);
assert(wasmPath && output, "usage: node tools/avaliar-camadas.mjs <16-voice-debug.wasm> <output-directory>");
const binary = await readFile(wasmPath), rate = 44100, quantum = 88;
const scenarios = [
  { name: "ep1-8", enabled: [1, 0, 0], debug: false },
  { name: "ep1-ep2-8", enabled: [1, 1, 0], debug: false },
  { name: "ep1-pad-8", enabled: [1, 0, 1], debug: false },
  { name: "tres-8", enabled: [1, 1, 1], debug: false },
  { name: "tres-16", enabled: [1, 1, 1], debug: true },
];
function wav(pcm) {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), 44 + 2 * i);
  return b;
}
async function trial(scenario) {
  const { instance } = await WebAssembly.instantiate(binary, {}), e = instance.exports;
  assert.equal(e.sim_init(rate), 0); e.sim_splash_set(0);
  const run = (blocks) => { for (let i = 0; i < blocks; i++) e.sim_render(quantum); };
  run(250); e.sim_fm_layers_begin();
  for (let p = 0; p < 3; p++) assert.equal(e.sim_fm_layer(p, [30, 31, 105][p], scenario.enabled[p], 80, 0, 0, 0), 1);
  run(250);
  if (scenario.debug) {
    e.sim_button(0, 1); run(5); e.sim_button(1, 1); run(5);
    e.sim_button(0, 0); e.sim_button(1, 0); run(15);
    e.sim_pad(15, 100); run(15); e.sim_pad(15, 0); run(15);
  }
  assert.equal(e.sim_ui(22), scenario.debug ? 16 : 8, "build must emulate the intended allocation limit");
  const pcm = new Float32Array(1500 * quantum * 2), snapshots = [];
  const events = {
    0: () => { for (const k of [12, 16, 19]) e.sim_key(k, 1); },
    100: () => e.sim_pedal(1000),
    150: () => { for (const k of [12, 16, 19]) e.sim_key(k, 0); },
    225: () => { for (const k of [14, 17, 21]) e.sim_key(k, 1); },
    375: () => { for (const k of [14, 17, 21]) e.sim_key(k, 0); },
    500: () => e.sim_pedal(0),
  };
  for (let block = 0; block < 1500; block++) {
    events[block]?.(); e.sim_render(quantum);
    const l = new Float32Array(e.memory.buffer, e.sim_out_l(), quantum), r = new Float32Array(e.memory.buffer, e.sim_out_r(), quantum);
    for (let i = 0; i < quantum; i++) { const at = (block * quantum + i) * 2; pcm[at] = l[i]; pcm[at + 1] = r[i]; }
    if ([125, 200, 275, 425, 600].includes(block)) {
      const s = new Uint8Array(e.memory.buffer, e.sim_debug_snapshot(), 31);
      snapshots.push({ ms: Math.round(block * quantum * 1000 / rate), limit: s[3], pedal: !!s[4], voices: Array.from(s.slice(7, 10)), gated: Array.from(s.slice(10, 13)), release: Array.from(s.slice(13, 16)), keysHeld: Array.from(s.slice(28, 31)) });
    }
  }
  return { pcm, snapshots };
}
await mkdir(output, { recursive: true });
const report = { scope: "Synthetic dry FM6 two-chord passage with sustain, identical volumes and no physical device; 16-voice render is not a hardware capacity claim.", sampleRate: rate, scenarios: [] };
for (const scenario of scenarios) {
  const { pcm, snapshots } = await trial(scenario);
  await writeFile(join(output, `${scenario.name}.wav`), wav(pcm));
  report.scenarios.push({ ...scenario, snapshots });
}
await writeFile(join(output, "resultados.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`Saved layer comparison WAVs and ${join(output, "resultados.json")}`);
