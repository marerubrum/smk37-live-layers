// SPDX-License-Identifier: GPL-3.0-only
// Compare short releases during repeated chords without pedal. WASM is not device timing.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const [dir, output] = process.argv.slice(2);
assert(dir && output, "usage: node tools/avaliar-legato.mjs <variants-directory> <output-directory>");
const variants = ["100ms-fade30", "150ms-fade30", "250ms-fade30", "250ms-fade60", "250ms-fade90", "500ms-fade30"];
const rate = 44100, quantum = 88;
function wav(pcm) {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), 44 + 2 * i);
  return b;
}
async function trial(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, {}), e = instance.exports;
  assert.equal(e.sim_init(rate), 0); e.sim_splash_set(0);
  for (let i = 0; i < 250; i++) e.sim_render(quantum);
  e.sim_fm_layers_begin(); assert.equal(e.sim_fm_layer(2, 105, 1, 80, 0, 0, 0), 1);
  for (let i = 0; i < 250; i++) e.sim_render(quantum);
  assert.equal(e.sim_ui(22), 8, "build must use eight normal voices");
  const pcm = new Float32Array(1000 * quantum * 2), snapshots = [];
  const events = {
    0: () => [12, 16, 19].forEach((k) => e.sim_key(k, 1)),
    100: () => [12, 16, 19].forEach((k) => e.sim_key(k, 0)),
    150: () => [14, 17, 21].forEach((k) => e.sim_key(k, 1)),
    250: () => [14, 17, 21].forEach((k) => e.sim_key(k, 0)),
    300: () => [12, 16, 19].forEach((k) => e.sim_key(k, 1)),
    400: () => [12, 16, 19].forEach((k) => e.sim_key(k, 0)),
  };
  for (let block = 0; block < 1000; block++) {
    events[block]?.(); e.sim_render(quantum);
    const l = new Float32Array(e.memory.buffer, e.sim_out_l(), quantum), r = new Float32Array(e.memory.buffer, e.sim_out_r(), quantum);
    for (let i = 0; i < quantum; i++) { const p = (block * quantum + i) * 2; pcm[p] = l[i]; pcm[p + 1] = r[i]; }
    if ([125, 175, 275, 325, 425, 500, 600].includes(block)) {
      const s = new Uint8Array(e.memory.buffer, e.sim_debug_snapshot(), 31);
      snapshots.push({ ms: Math.round(block * quantum * 1000 / rate), pedal: !!s[4], voices: Array.from(s.slice(7, 10)), gated: Array.from(s.slice(10, 13)), release: Array.from(s.slice(13, 16)), keysHeld: Array.from(s.slice(28, 31)) });
    }
  }
  return { pcm, snapshots };
}
await mkdir(output, { recursive: true });
const report = { scope: "Three dry FM6 layers, eight shared voices, three short chords without pedal; WASM is not hardware.", sampleRate: rate, variants: {} };
const runs = {};
for (const v of variants) {
  const result = await trial(await readFile(join(dir, `${v}.wasm`)));
  assert(result.snapshots.every((s) => !s.pedal), "pedal must remain off");
  runs[v] = result;
  await writeFile(join(output, `${v}.wav`), wav(result.pcm));
  report.variants[v] = { snapshots: result.snapshots };
}
const order = ["500ms-fade30", "250ms-fade30", "250ms-fade60", "250ms-fade90", "150ms-fade30", "100ms-fade30"];
const silence = Math.round(rate * 0.4) * 2, comparison = new Float32Array(order.reduce((n, v) => n + runs[v].pcm.length, 0) + silence * (order.length - 1));
let pos = 0;
for (const v of order) { comparison.set(runs[v].pcm, pos); pos += runs[v].pcm.length + silence; }
await writeFile(join(output, "comparacao.wav"), wav(comparison));
report.comparisonOrder = order; report.comparisonGapMs = 400;
await writeFile(join(output, "resultados.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`Saved successive-chord comparison to ${output}`);
