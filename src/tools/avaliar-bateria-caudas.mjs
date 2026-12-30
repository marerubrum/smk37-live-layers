// SPDX-License-Identifier: GPL-3.0-only
// Survey drum activity and digital output tails; this is not an audibility test.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-bateria-caudas.mjs <experiment-directory>");
const wasm = await WebAssembly.compile(await readFile(join(dir, "mais-antiga.wasm")));
const rate = 44100, q = 256, maxFrames = 15 * rate;
const db = value => value ? Number((20 * Math.log10(value)).toFixed(2)) : null;

async function trial(kit, lane, velocity) {
  const {exports: e} = await WebAssembly.instantiate(wasm, {});
  assert.equal(e.sim_init(rate), 0); e.sim_splash_set(0);
  const run = n => { for (let i = 0; i < n; i++) e.sim_render(q); };
  run(100); e.sim_fm_layers_begin();
  assert.equal(e.sim_fm_layer(0, 31, 1, 80, 0, 0, 0), 1);
  e.sim_line_load(0, kit, 0, 127);
  for (let p = 1; p < 3; p++) assert.equal(e.sim_fm_layer(p, 31, 0, 80, 0, 0, 0), 1);
  assert.equal(e.sim_fm_sends(0, 0, 0, 0), 1);
  run(100); assert.equal(e.sim_part(0, 11), 2); assert.equal(e.sim_part(0, 12), 0);
  e.sim_velocity(velocity); e.sim_key(12 + lane, 1);
  let frame = 0, started = false, stopped = null, lastNonzero = -1, peak = 0;
  const thresholds = [-60, -72, -84], limits = thresholds.map(t => 10 ** (t / 20)), lastCrossing = Object.fromEntries(thresholds.map(t => [t, -1]));
  const detector = thresholds.map(() => ({quietFrames: 0, triggerFrame: null, futurePeak: 0}));
  while (frame < maxFrames && (stopped === null || frame < stopped + Math.round(0.5 * rate))) {
    e.sim_render(q);
    const left = new Float32Array(e.memory.buffer, e.sim_out_l(), q);
    const right = new Float32Array(e.memory.buffer, e.sim_out_r(), q);
    for (let i = 0; i < q; i++) {
      const value = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      if (value) lastNonzero = frame + i;
      for (let j = 0; j < thresholds.length; j++) {
        const state = detector[j];
        if (value >= limits[j]) lastCrossing[thresholds[j]] = frame + i;
        if (state.triggerFrame !== null) state.futurePeak = Math.max(state.futurePeak, value);
        else {
          state.quietFrames = value < limits[j] ? state.quietFrames + 1 : 0;
          if (frame + i >= rate / 5 && state.quietFrames >= rate / 10) state.triggerFrame = frame + i + 1;
        }
      }
      peak = Math.max(peak, value);
    }
    frame += q;
    const busy = e.sim_part(0, 12) !== 0;
    if (busy) started = true;
    if (started && !busy && stopped === null) stopped = frame;
    assert.equal(e.sim_voices(), 0, "drum-only scene must not allocate melodic voices");
  }
  assert(started, `no active drum for kit=${kit}, lane=${lane}, velocity=${velocity}`);
  assert(peak > 0, `silent output for kit=${kit}, lane=${lane}, velocity=${velocity}`);
  return {kit, lane, velocity, peakDbfs: db(peak), stopSeconds: stopped === null ? null : stopped / rate,
    lastNonzeroSeconds: lastNonzero / rate,
    silentBeforeStopMs: stopped === null ? null : Math.max(0, (stopped - 1 - lastNonzero) * 1000 / rate),
    belowThresholdBeforeStopMs: Object.fromEntries(thresholds.map(t => [t, stopped === null || lastCrossing[t] < 0 ? null : Math.max(0, (stopped - 1 - lastCrossing[t]) * 1000 / rate)])),
    causalProbe: Object.fromEntries(thresholds.map((t, j) => [t, {triggerSeconds: detector[j].triggerFrame === null ? null : detector[j].triggerFrame / rate,
      beforeStop: stopped !== null && detector[j].triggerFrame !== null && detector[j].triggerFrame < stopped,
      laterPeakDbfs: db(detector[j].futurePeak), roseAboveThreshold: detector[j].futurePeak >= limits[j]}])),
    capturedAfterStopMs: stopped === null ? 0 : (frame - stopped) * 1000 / rate};
}
const cases = [];
for (const kit of [345, 346, 347, 348, 349])
  for (let lane = 0; lane < 8; lane++)
    for (const velocity of [35, 100, 127]) cases.push(await trial(kit, lane, velocity));
const completed = cases.filter(x => x.stopSeconds !== null);
const report = {scope: "WASM drum-only kit presets, dry sends, one hit per run; busy flag sampled per 256-frame render with another 0.5s captured after stop. Causal probe: earliest point after 200ms and 100ms continuously below threshold; output is never interrupted. Final-mix float thresholds are not psychoacoustic limits. Timer and output can be offset by buffering; no physical CPU or audio result.",
  cases, summary: {total: cases.length, completed: completed.length,
    maxActiveSeconds: Math.max(...completed.map(x => x.stopSeconds)),
    maxDigitalSilenceBeforeStopMs: Math.max(...completed.map(x => x.silentBeforeStopMs)),
    atLeast100msDigitalSilenceBeforeStop: completed.filter(x => x.silentBeforeStopMs >= 100).length,
    belowThresholdFor100msBeforeStop: Object.fromEntries([-60, -72, -84].map(t => [t, completed.filter(x => x.belowThresholdBeforeStopMs[t] >= 100).length])),
    causalProbe: Object.fromEntries([-60, -72, -84].map(t => {
      const early = completed.filter(x => x.causalProbe[t].beforeStop);
      return [t, {early: early.length, laterAboveThreshold: early.filter(x => x.causalProbe[t].roseAboveThreshold).length,
        largestLaterPeakDbfs: Math.max(-Infinity, ...early.map(x => x.causalProbe[t].laterPeakDbfs ?? -Infinity))}];
    }))}};
await writeFile(join(dir, "caudas-bateria.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report.summary, null, 2));
