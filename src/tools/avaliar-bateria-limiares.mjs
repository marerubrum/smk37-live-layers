// SPDX-License-Identifier: GPL-3.0-only
// Compare drum envelope stop thresholds in isolated WASM renders.
import assert from "node:assert/strict";
import {readFile, writeFile, mkdir} from "node:fs/promises";
import {join} from "node:path";

const dir = process.argv[2];
const syncRng = process.argv[3] === "rng-sync";
assert(dir && (!process.argv[3] || syncRng), "usage: node tools/avaliar-bateria-limiares.mjs <experiment-directory> [rng-sync]");
const shifts = [19, 20, 21], rate = 44100, q = 256, blocks = 862;
const modules = Object.fromEntries(await Promise.all(shifts.map(async shift =>
  [shift, await WebAssembly.compile(await readFile(join(dir, `limiar-${shift}.wasm`)))])));
const db = x => x ? Number((20 * Math.log10(x)).toFixed(2)) : null;

async function trial(module, kit, lane, velocity, repeat, forcedRng = null) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(rate), 0); e.sim_splash_set(0);
  const run = n => { for (let i = 0; i < n; i++) e.sim_render(q); };
  run(100); e.sim_fm_layers_begin();
  assert.equal(e.sim_fm_layer(0, 31, 1, 80, 0, 0, 0), 1); e.sim_line_load(0, kit, 0, 127);
  for (let p = 1; p < 3; p++) assert.equal(e.sim_fm_layer(p, 31, 0, 80, 0, 0, 0), 1);
  assert.equal(e.sim_fm_sends(0, 0, 0, 0), 1); run(100);
  assert.equal(e.sim_part(0, 11), 2); assert.equal(e.sim_part(0, 12), 0);
  e.sim_velocity(velocity); e.sim_key(12 + lane, 1);
  const pcm = new Float32Array(blocks * q * 2);
  let activeBlocks = 0, peak = 0, activeAfterRepeat = false, rngBeforeRepeat = null;
  for (let b = 0; b < blocks; b++) {
    if (b === 25) e.sim_key(12 + lane, 0);
    if (repeat && b === 52) {
      if (syncRng) {
        rngBeforeRepeat = e.sim_experimental_drum_rng(0, lane);
        if (forcedRng !== null) e.sim_experimental_drum_rng_set(0, lane, forcedRng);
      }
      e.sim_key(12 + lane, 1);
    }
    if (repeat && b === 77) e.sim_key(12 + lane, 0);
    e.sim_render(q);
    const busy = e.sim_part(0, 12) !== 0;
    if (busy) activeBlocks++;
    if (repeat && b > 52 && b < 60 && busy) activeAfterRepeat = true;
    const l = new Float32Array(e.memory.buffer, e.sim_out_l(), q), r = new Float32Array(e.memory.buffer, e.sim_out_r(), q);
    for (let i = 0; i < q; i++) {
      pcm[2 * (b * q + i)] = l[i]; pcm[2 * (b * q + i) + 1] = r[i];
      peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
    }
  }
  assert(peak > 0 && activeBlocks > 0, `silent kit=${kit}, lane=${lane}, velocity=${velocity}`);
  if (repeat) assert(activeAfterRepeat, "retrigger must reactivate the hit");
  assert.equal(e.sim_part(0, 12), 0, "hit must end within the capture");
  return {pcm, activeBlocks, rngBeforeRepeat};
}

function wav(pcm) {
  const out = Buffer.alloc(44 + 2 * pcm.length);
  out.write("RIFF", 0); out.writeUInt32LE(36 + pcm.length * 2, 4); out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22);
  out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34);
  out.write("data", 36); out.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) { assert(Math.abs(pcm[i]) < 1, "comparison WAV would clip"); out.writeInt16LE(Math.round(pcm[i] * 32767), 44 + 2 * i); }
  return out;
}
const cases = [], worst = {};
for (const kit of [345, 346, 347, 348, 349]) for (let lane = 0; lane < 8; lane++)
  for (const velocity of [35, 100, 127]) for (const repeat of [false, true]) {
    const reference = await trial(modules[19], kit, lane, velocity, repeat);
    for (const shift of [20, 21]) {
      const candidate = await trial(modules[shift], kit, lane, velocity, repeat, syncRng && repeat ? reference.rngBeforeRepeat : null);
      let sum = 0, peak = 0, afterRepeatPeak = 0;
      for (let i = 0; i < reference.pcm.length; i++) {
        const d = candidate.pcm[i] - reference.pcm[i]; sum += d * d; peak = Math.max(peak, Math.abs(d));
        if (repeat && i >= 52 * q * 2) afterRepeatPeak = Math.max(afterRepeatPeak, Math.abs(d));
      }
      const entry = {kit, lane, velocity, repeat, shift, referenceActiveMs: reference.activeBlocks * q * 1000 / rate,
        candidateActiveMs: candidate.activeBlocks * q * 1000 / rate, savedActiveMs: (reference.activeBlocks - candidate.activeBlocks) * q * 1000 / rate,
        differenceRmsDbfs: db(Math.sqrt(sum / reference.pcm.length)), differencePeakDbfs: db(peak),
        afterRepeatPeakDbfs: repeat ? db(afterRepeatPeak) : null,
        rngInitiallyDifferent: syncRng && repeat ? reference.rngBeforeRepeat !== candidate.rngBeforeRepeat : null};
      cases.push(entry);
      if (peak && (!worst[shift] || peak > worst[shift].peak)) worst[shift] = {entry, peak, reference: reference.pcm, candidate: candidate.pcm};
    }
  }
const audioDir = syncRng ? "audio-rng-sync" : "audio";
await mkdir(join(dir, audioDir), {recursive: true});
for (const shift of [20, 21]) if (worst[shift]) {
  const {reference, candidate} = worst[shift], gap = Math.round(rate * 0.4) * 2;
  const comparison = new Float32Array(reference.length + gap + candidate.length);
  comparison.set(reference); comparison.set(candidate, reference.length + gap);
  await writeFile(join(dir, audioDir, `pior-pico-${shift}.wav`), wav(comparison));
}
const summaries = Object.fromEntries([20, 21].map(shift => {
  const c = cases.filter(x => x.shift === shift);
  return [shift, {cases: c.length, changedAudio: c.filter(x => x.differencePeakDbfs !== null).length,
    shorter: c.filter(x => x.savedActiveMs > 0).length, maxSavedActiveMs: Math.max(...c.map(x => x.savedActiveMs)),
    worstPeak: worst[shift]?.entry ?? null}];
}));
const report = {scope: `WASM dry, one drum lane, 5 kits x 8 lanes x 3 velocities, one hit or one retrigger at 302ms, ~5s capture. Compare original envelope threshold 2^19 with 2^20 and 2^21; direct stop without added fade. ${syncRng ? "Candidate RNG is replaced with reference RNG immediately before retrigger: diagnostic intervention only." : "No RNG intervention."} Activity sampled per 256 frames; no hardware CPU or audibility claim.`, summaries, cases};
await writeFile(join(dir, syncRng ? "resultados-rng-sync.json" : "resultados-limiares.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(summaries, null, 2));
