// SPDX-License-Identifier: GPL-3.0-only
// Deterministic differential event sequences for sequential voice-group renders.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-isolamento-sequencias.mjs <experiment-directory>");
const q = 88, blocks = 1800, names = ["original", "isolado"];
const modules = Object.fromEntries(await Promise.all(names.map(async name =>
  [name, await WebAssembly.compile(await readFile(join(dir, `${name}.wasm`)))])));
const patchSets = [[95, 31, 105], [7, 62, 132], [31, 31, 31], [346, 31, 105]];
const choices = [95, 31, 105, 7, 62, 132, 346];

async function boot(module, patches, debug) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(44100), 0); e.sim_splash_set(0);
  const run = n => { for (let i = 0; i < n; i++) e.sim_render(q); };
  run(250); e.sim_fm_layers_begin();
  for (let p = 0; p < 3; p++) {
    assert.equal(e.sim_fm_layer(p, 31, 1, 80, 0, 0, 0), 1);
    if (patches[p] !== 31) e.sim_line_load(p, patches[p], 0, 127);
    assert.equal(e.sim_fm_sends(p, 0, 0, 0, 35), 1);
  }
  run(250);
  if (debug) {
    e.sim_button(0, 1); run(5); e.sim_button(1, 1); run(5);
    e.sim_button(0, 0); e.sim_button(1, 0); run(15);
    e.sim_pad(15, 100); run(15); e.sim_pad(15, 0); run(15);
  }
  assert.equal(e.sim_ui(22), debug ? 16 : 8);
  return e;
}

function generator(seed) {
  let state = seed >>> 0;
  return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return state >>> 0; };
}

const cases = [];
for (let seed = 1; seed <= 16; seed++) {
  const debug = (Math.floor((seed - 1) / patchSets.length) % 2) === 1, patches = patchSets[(seed - 1) % patchSets.length], next = generator(seed);
  const a = await boot(modules.original, patches, debug), b = await boot(modules.isolado, patches, debug);
  const both = fn => { fn(a); fn(b); };
  both(e => { e.sim_velocity(100); for (const k of [7, 9, 11, 13, 15, 17]) e.sim_key(k, 1); });
  const keys = Array(27).fill(false); for (const k of [7, 9, 11, 13, 15, 17]) keys[k - 5] = true;
  const midi = Array(12).fill(false);
  const eventCounts = {keys: 0, midiNotes: 0, pedal: 0, velocity: 0, wheel: 0, bend: 0, patchChanges: 0};
  let pedal = false, maxVoices = 0, firstAudioBlock = null, firstSnapshotBlock = null, peakDifference = 0, sumSq = 0, compared = 0;
  for (let block = 0; block < blocks; block++) {
    if (block === 600 || block === 1200) {
      const part = next() % 3, patch = choices[next() % choices.length];
      both(e => e.sim_line_load(part, patch, 0, 127));
      eventCounts.patchChanges++;
    }
    if (block % 7 === 0) {
      const kind = next() % 8, value = next();
      if (kind <= 2) {
        const key = value % keys.length; keys[key] = !keys[key];
        both(e => e.sim_key(key + 5, keys[key] ? 1 : 0));
        eventCounts.keys++;
      } else if (kind === 3) {
        const note = value % midi.length; midi[note] = !midi[note];
        both(e => e.sim_midi(midi[note] ? 0x90 : 0x80, note + 60, midi[note] ? 90 : 0));
        eventCounts.midiNotes++;
      } else if (kind === 4) { pedal = !pedal; both(e => e.sim_pedal(pedal ? 1000 : 0)); eventCounts.pedal++; }
      else if (kind === 5) { both(e => e.sim_velocity(30 + value % 98)); eventCounts.velocity++; }
      else if (kind === 6) { both(e => e.sim_wheel(1, value % 1024)); eventCounts.wheel++; }
      else { both(e => e.sim_midi(0xe0, value % 128, (value >>> 7) % 128)); eventCounts.bend++; }
    }
    a.sim_render(q); b.sim_render(q);
    maxVoices = Math.max(maxVoices, a.sim_voices());
    for (const channel of ["sim_out_l", "sim_out_r"]) {
      const ap = a[channel](), bp = b[channel]();
      const af = new Float32Array(a.memory.buffer, ap, q), bf = new Float32Array(b.memory.buffer, bp, q);
      const ai = new Uint32Array(a.memory.buffer, ap, q), bi = new Uint32Array(b.memory.buffer, bp, q);
      for (let i = 0; i < q; i++) {
        if (ai[i] !== bi[i] && firstAudioBlock === null) firstAudioBlock = block;
        const d = af[i] - bf[i]; peakDifference = Math.max(peakDifference, Math.abs(d)); sumSq += d * d; compared++;
      }
    }
    const sa = new Uint8Array(a.memory.buffer, a.sim_debug_snapshot(), 31);
    const sb = new Uint8Array(b.memory.buffer, b.sim_debug_snapshot(), 31);
    if (firstSnapshotBlock === null && !sa.every((value, i) => value === sb[i])) firstSnapshotBlock = block;
  }
  cases.push({seed, patches, debug, blocks, eventCounts, maxVoices, firstAudioBlock, firstSnapshotBlock, peakDifference, rmsDifference: Math.sqrt(sumSq / compared)});
}
const report = {scope: "Deterministic differential WASM: alternating sequential parity group order, 16 seeds with notes, physical and MIDI inputs, sustain, velocity, wheel, bend and two live patch changes. Not simultaneous execution, exhaustive fuzzing, device CPU or safety validation.", cases};
await writeFile(join(dir, "resultados-sequencias.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({caseCount: cases.length, audioDifferences: cases.filter(c => c.firstAudioBlock !== null).length,
  snapshotDifferences: cases.filter(c => c.firstSnapshotBlock !== null).length,
  worstPeak: Math.max(...cases.map(c => c.peakDifference))}, null, 2));
