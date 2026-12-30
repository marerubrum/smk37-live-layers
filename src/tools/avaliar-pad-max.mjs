// SPDX-License-Identifier: GPL-3.0-only
// Experimental PAD allocations under an eight-voice pool, not a physical performance measurement.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-pad-max.mjs <experiment-directory>");
const quartet=process.argv[3]==="quarteto";
const caps = [0, 2, 3, 6], rate = 44100, quantum = 88;
const first = quartet?[8,10,12,15]:[8,12,15], second = quartet?[9,11,14,17]:[10,14,17], allNotes = [...first, ...second].map((k) => k + 48);
function wav(pcm) {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), 44 + i * 2);
  return b;
}
async function trial(bytes, cap, pedal) {
  const { instance } = await WebAssembly.instantiate(bytes, {}), e = instance.exports;
  assert.equal(e.sim_init(rate), 0); e.sim_splash_set(0);
  const run = (blocks) => { for (let i = 0; i < blocks; i++) e.sim_render(quantum); };
  run(250); e.sim_fm_layers_begin(); e.sim_policy_priority(0);
  assert.equal(e.sim_fm_layer(2, 105, 1, 80, 0, 0, 0), 1); run(250);
  assert.equal(e.sim_ui(22), 8, "normal allocation must use eight voices");
  const pcm = new Float32Array(1200 * quantum * 2), snapshots = [];
  const events = {
    0: () => first.forEach((k) => e.sim_key(k, 1)),
    100: () => { if (pedal) e.sim_pedal(1000); },
    150: () => first.forEach((k) => e.sim_key(k, 0)),
    225: () => second.forEach((k) => e.sim_key(k, 1)),
    375: () => second.forEach((k) => e.sim_key(k, 0)),
    500: () => e.sim_pedal(0),
  };
  for (let block = 0; block < 1200; block++) {
    events[block]?.(); e.sim_render(quantum);
    const l = new Float32Array(e.memory.buffer, e.sim_out_l(), quantum), r = new Float32Array(e.memory.buffer, e.sim_out_r(), quantum);
    for (let i = 0; i < quantum; i++) { const p = (block * quantum + i) * 2; pcm[p] = l[i]; pcm[p + 1] = r[i]; }
    if ([125, 200, 275, 425, 600].includes(block)) {
      const s = new Uint8Array(e.memory.buffer, e.sim_debug_snapshot(), 31);
      const notesByPart = [0, 1, 2].map((p) => allNotes.filter((n) => e.sim_probe_part_note(p, n)));
      const snapshot = { ms: Math.round(block * quantum * 1000 / rate), pedal: !!s[4], voices: Array.from(s.slice(7, 10)), gated: Array.from(s.slice(10, 13)), keysHeld: Array.from(s.slice(28, 31)), notesByPart };
      if (cap) assert(snapshot.voices[2] <= cap, `PAD cap ${cap} exceeded`);
      snapshots.push(snapshot);
    }
  }
  if (cap === 2 && !quartet) {
    assert.deepEqual(snapshots[0].gated, [3, 3, 2], "PAD 2 must leave six voices for the first EP chord");
    assert.deepEqual(snapshots[2].gated, [3, 3, 2], "PAD 2 must leave six voices for the next EP chord");
    if (pedal) assert(snapshots[2].notesByPart[2].includes(56), "sustained PAD bass should survive in this scenario");
  }
  return { pcm, snapshots };
}
const audioDir=quartet?"audio-quarteto":"audio";
await mkdir(join(dir, audioDir), { recursive: true });
const report = { scope: "Two synthetic FM6 chords with and without sustain, three layers, eight shared voices; normal performance main-layer priority explicitly set to zero. Caps are prototypes; no hardware timing.", notesPerChord:first.length,noteNumbers: allNotes, scenarios: {} };
for (const pedal of [false, true]) {
  const label = pedal ? "pedal" : "sem-pedal", runs = {};
  report.scenarios[label] = {};
  for (const cap of caps) {
    runs[cap] = await trial(await readFile(join(dir, `pad-${cap}.wasm`)), cap, pedal);
    report.scenarios[label][cap] = { cap: cap || null, snapshots: runs[cap].snapshots };
    await writeFile(join(dir, audioDir, `${label}-pad-${cap}.wav`), wav(runs[cap].pcm));
  }
  const silence = Math.round(rate * 0.4) * 2, comparison = new Float32Array(caps.reduce((n, c) => n + runs[c].pcm.length, 0) + silence * (caps.length - 1));
  let pos = 0;
  for (const cap of caps) { comparison.set(runs[cap].pcm, pos); pos += runs[cap].pcm.length + silence; }
  await writeFile(join(dir, audioDir, `comparacao-${label}.wav`), wav(comparison));
}
report.comparisonOrder = ["sem-limite", "PAD 2", "PAD 3", "PAD 6"]; report.comparisonGapMs = 400;
const reportFile=quartet?"resultados-quarteto.json":"resultados.json";
await writeFile(join(dir, reportFile), JSON.stringify(report, null, 2) + "\n");
console.log(`Saved PAD allocation experiment to ${join(dir, reportFile)}`);
