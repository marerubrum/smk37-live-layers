// SPDX-License-Identifier: GPL-3.0-only
// Compare isolated WASM variants; measurements are signal differences, not audibility judgements.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-releases.mjs <experiment-directory>");
const mode = process.argv[3] || "release";
const variants = mode === "limiar" ? ["limiar-1120", "limiar-4096", "limiar-8192", "limiar-32768"] : mode === "operadores" ? ["op-1120", "op-4096", "op-8192", "op-32768"] : mode === "suave" || mode === "multiengine" ? ["sem-limite", "100ms-fade30", "150ms-fade30", "250ms-fade30", "250ms-fade60", "250ms-fade90", "500ms-fade30"] : ["sem-limite", "250ms", "500ms", "1000ms"];
const patches = mode === "multiengine" ? [{ id: 46, name: "SYN Soft EP" }, { id: 62, name: "ORG Soul Organ" }, { id: 236, name: "SYN Warm Pad" }] : [{ id: 30, name: "FM6 Piano 1" }, { id: 31, name: "FM6 Piano 2" }, { id: 105, name: "FM6 Strings 1" }];
const fixtures = mode === "suave" || mode === "operadores" || mode === "multiengine" ? patches.flatMap((patch) => [{ patch, key: 5, velocity: 45 }, { patch, key: 12, velocity: 100 }, { patch, key: 24, velocity: 127 }]) : patches.map((patch) => ({ patch, key: 12, velocity: 100 }));
const rate = 44100, quantum = 88, heldBlocks = 250, releaseBlocks = 750;
const db = (x) => x > 0 ? 20 * Math.log10(x) : null;
const fmt = (x) => x === null ? null : Number(x.toFixed(2));

function wav(samples) {
  const n = samples.length, out = Buffer.alloc(44 + n * 2);
  out.write("RIFF", 0); out.writeUInt32LE(36 + n * 2, 4); out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22);
  out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34);
  out.write("data", 36); out.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return out;
}

async function render(bytes, fixture, sustain = false) {
  const { patch, key, velocity } = fixture;
  const { instance } = await WebAssembly.instantiate(bytes, {}), e = instance.exports;
  assert.equal(e.sim_init(rate), 0); e.sim_splash_set(0);
  for (let i = 0; i < 250; i++) e.sim_render(quantum);
  e.sim_fm_layers_begin();
  assert.equal(e.sim_fm_layer(1, 31, 0, 80, 0, 0, 0), 1);
  if (mode === "multiengine") assert.equal(e.sim_experimental_layer_patch(0, patch.id), 1);
  else assert.equal(e.sim_fm_layer(0, patch.id, 1, 80, 0, 0, 0), 1);
  for (let i = 0; i < 250; i++) e.sim_render(quantum);
  const pcm = new Float32Array((heldBlocks + releaseBlocks) * quantum * 2), releaseVoices = [];
  if (sustain) e.sim_pedal(1000);
  e.sim_velocity(velocity); e.sim_key(key, 1);
  for (let block = 0; block < heldBlocks + releaseBlocks; block++) {
    if (block === heldBlocks) e.sim_key(key, 0);
    e.sim_render(quantum);
    const left = new Float32Array(e.memory.buffer, e.sim_out_l(), quantum);
    const right = new Float32Array(e.memory.buffer, e.sim_out_r(), quantum);
    for (let i = 0; i < quantum; i++) { const at = (block * quantum + i) * 2; pcm[at] = left[i]; pcm[at + 1] = right[i]; }
    if (block >= heldBlocks && (block - heldBlocks) % 25 === 0) {
      const s = new Uint8Array(e.memory.buffer, e.sim_debug_snapshot(), 31);
      releaseVoices.push({ ms: Math.round((block - heldBlocks) * quantum * 1000 / rate), count: s[13] + s[14] + s[15] });
    }
  }
  return { pcm, releaseVoices };
}

function compare(ref, actual, startMs, endMs) {
  const start = (heldBlocks * quantum + Math.floor(startMs * rate / 1000)) * 2;
  const end = Math.min(ref.length, (heldBlocks * quantum + Math.floor(endMs * rate / 1000)) * 2);
  let refSq = 0, diffSq = 0, diffPeak = 0;
  for (let i = start; i < end; i++) { const d = actual[i] - ref[i]; refSq += ref[i] ** 2; diffSq += d ** 2; diffPeak = Math.max(diffPeak, Math.abs(d)); }
  const n = end - start, refRms = Math.sqrt(refSq / n), diffRms = Math.sqrt(diffSq / n);
  return { referenceRmsDbfs: fmt(db(refRms)), differenceRmsDbfs: fmt(db(diffRms)), differencePeakDbfs: fmt(db(diffPeak)), differenceVsReferenceDb: refRms && diffRms ? fmt(db(diffRms / refRms)) : null };
}
function maxStep(pcm, startMs, endMs) {
  const start = Math.max(2, (heldBlocks * quantum + Math.floor(startMs * rate / 1000)) * 2);
  const end = Math.min(pcm.length, (heldBlocks * quantum + Math.floor(endMs * rate / 1000)) * 2);
  let step = 0;
  for (let i = start; i < end; i++) step = Math.max(step, Math.abs(pcm[i] - pcm[i - 2]));
  return fmt(db(step));
}

const bytes = Object.fromEntries(await Promise.all(variants.map(async (v) => [v, await readFile(join(dir, `${v}.wasm`))])));
const report = { sampleRate: rate, heldMs: heldBlocks * quantum * 1000 / rate, releaseMs: releaseBlocks * quantum * 1000 / rate, scope: "Single dry note per fixture; digital signal differences do not establish audibility or device CPU performance.", fixtures: [] };
await mkdir(join(dir, "audio"), { recursive: true });
for (const fixture of fixtures) {
  const { patch, key, velocity } = fixture;
  const prefix = mode === "suave" || mode === "operadores" || mode === "multiengine" ? `${patch.id}-k${key}-v${velocity}` : String(patch.id);
  const runs = {};
  for (const v of variants) {
    runs[v] = await render(bytes[v], fixture);
    await writeFile(join(dir, "audio", `${prefix}-${v}.wav`), wav(runs[v].pcm));
  }
  const comparisonOrder = mode === "suave" || mode === "multiengine" ? ["500ms-fade30", "250ms-fade30", "250ms-fade60", "250ms-fade90", "150ms-fade30", "100ms-fade30"] : variants;
  const silence = Math.round(rate * 0.4) * 2;
  const comparison = new Float32Array(comparisonOrder.reduce((n, v) => n + runs[v].pcm.length, 0) + silence * (comparisonOrder.length - 1));
  let pos = 0;
  for (const v of comparisonOrder) { comparison.set(runs[v].pcm, pos); pos += runs[v].pcm.length + silence; }
  await writeFile(join(dir, "audio", `${prefix}-comparacao.wav`), wav(comparison));
  const reference = runs[variants[0]].pcm;
  const results = {};
  for (const v of variants) {
    const m = /^(\d+)ms-fade(\d+)$/.exec(v);
    const boundary = m ? Number(m[1]) : null;
    results[v] = {
    heldLast400ms: compare(reference, runs[v].pcm, -400, 0),
    first100ms: compare(reference, runs[v].pcm, 0, 100),
    window100to200ms: compare(reference, runs[v].pcm, 100, 200),
    window200to300ms: compare(reference, runs[v].pcm, 200, 300),
    window300to500ms: compare(reference, runs[v].pcm, 300, 500),
    first400ms: compare(reference, runs[v].pcm, 0, 400),
    window400to600ms: compare(reference, runs[v].pcm, 400, 600),
    window600to1200ms: compare(reference, runs[v].pcm, 600, 1200),
    releaseVoices: runs[v].releaseVoices,
    boundaryStepDbfs: boundary === null ? null : { reference: maxStep(reference, boundary - 30, boundary + 30), candidate: maxStep(runs[v].pcm, boundary - 30, boundary + 30) },
    };
  }
  if (mode !== "operadores") for (const v of variants) assert.equal(results[v].heldLast400ms.differenceRmsDbfs, null, `${patch.name}: held note changed in ${v}`);
  const sustained = {};
  for (const v of variants) sustained[v] = await render(bytes[v], fixture, true);
  const pedalSustainDifference = {};
  for (const v of variants) {
    const metric = compare(sustained[variants[0]].pcm, sustained[v].pcm, 0, 1400);
    pedalSustainDifference[v] = metric;
    if (mode !== "operadores") assert.equal(metric.differenceRmsDbfs, null, `${patch.name}: pedal-sustained note changed in ${v}`);
  }
  report.fixtures.push({ patch, key, velocity, comparisonOrder, comparisonGapMs: 400, pedalSustainMatchedFor1400ms: Object.values(pedalSustainDifference).every((m) => m.differenceRmsDbfs === null), pedalSustainDifference, variants: results });
}
await writeFile(join(dir, "resultados.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`Saved ${report.fixtures.length * (variants.length + 1)} WAV files and ${join(dir, "resultados.json")}`);
