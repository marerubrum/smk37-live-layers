// SPDX-License-Identifier: GPL-3.0-only
// Paired host timings of drum hits with two FM layers; not device timing.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-bateria-custo.mjs <experiment-directory>");
const wasm = await WebAssembly.compile(await readFile(join(dir, "mais-antiga.wasm")));
const q = 88, steps = 2000;
const median = values => { const s = [...values].sort((a, b) => a - b); return (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

async function trial(kit, enabled, burst) {
  const {exports: e} = await WebAssembly.instantiate(wasm, {});
  assert.equal(e.sim_init(44100), 0); e.sim_splash_set(0);
  const run = n => { for (let i = 0; i < n; i++) e.sim_render(q); };
  run(250); e.sim_fm_layers_begin(); e.sim_policy_priority(0);
  assert.equal(e.sim_fm_layer(0, 31, enabled ? 1 : 0, 80, 0, 0, 0), 1);
  e.sim_line_load(0, kit, 0, 127);
  for (let p = 1; p < 3; p++) assert.equal(e.sim_fm_layer(p, 31, 1, 80, 0, 0, 0), 1);
  run(250); assert.equal(e.sim_part(0, 11), 2); assert.equal(e.sim_ui(22), 8);
  e.sim_pedal(1000); run(75); e.sim_velocity(100);
  for (const key of [2, 5, 8, 11]) e.sim_key(key, 1);
  run(100); assert.equal(e.sim_voices(), 8);
  let busy = 0, sampled = 0, gated = 0, requests = 0;
  const start = performance.now();
  for (let i = 0; i < steps; i++) {
    const cycle = Math.floor(i / 40), keys = Array.from({length: burst ? 4 : 1}, (_, k) => 12 + (cycle + k) % 8);
    if (i % 40 === 0) { for (const key of keys) e.sim_key(key, 1); requests += keys.length; }
    if (i % 40 === 20) for (const key of keys) e.sim_key(key, 0);
    e.sim_render(q);
    if (i % 20 === 10) { busy += e.sim_part(0, 12); gated += e.sim_voices(); sampled++; }
  }
  const hostMs = performance.now() - start;
  if (enabled) assert(busy > 0, "drum engine must process hits");
  else assert.equal(busy, 0, "disabled drum engine must stay idle");
  return {hostMs, requests, sampledBusyFraction: busy / sampled, meanGatedVoices: gated / sampled};
}

const cases = [];
for (const kit of [345, 346, 347, 348, 349]) for (const burst of [false, true]) {
  await trial(kit, false, burst); await trial(kit, true, burst);
  const disabled = [], enabled = [];
  for (let i = 0; i < 12; i++) {
    if (i % 2) { enabled.push(await trial(kit, true, burst)); disabled.push(await trial(kit, false, burst)); }
    else { disabled.push(await trial(kit, false, burst)); enabled.push(await trial(kit, true, burst)); }
  }
  assert.equal(disabled[0].requests, enabled[0].requests);
  assert.equal(disabled[0].meanGatedVoices, enabled[0].meanGatedVoices);
  cases.push({kit, burst, requests: enabled[0].requests, meanGatedVoices: enabled[0].meanGatedVoices,
    sampledBusyFraction: enabled[0].sampledBusyFraction, medianDisabledMs: median(disabled.map(r => r.hostMs)),
    medianEnabledMs: median(enabled.map(r => r.hostMs)),
    medianPairedDeltaMs: median(disabled.map((r, i) => enabled[i].hostMs - r.hostMs)), disabled, enabled});
}
const report = {scope: "Node/WASM: two FM6 layers with pedal, eight-voice normal limit; same input events with drum part disabled/enabled. Four-hit bursts can choke the open or closed hat; requests do not count concurrent active drum hits. Host scheduling and event overhead included; not SMK CPU or deadline.", simulatedMs: steps * q * 1000 / 44100, cases};
await writeFile(join(dir, "custo-bateria.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({scope: report.scope, simulatedMs: report.simulatedMs, cases: cases.map(({disabled, enabled, ...entry}) => entry)}, null, 2));
