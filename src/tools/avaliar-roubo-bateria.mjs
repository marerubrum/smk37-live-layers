// SPDX-License-Identifier: GPL-3.0-only
// Check whether an active drum part participates in melodic voice allocation.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";

const dir = process.argv[2];
assert(dir, "usage: node tools/avaliar-roubo-bateria.mjs <experiment-directory>");
const q = 88, variants = ["mais-antiga", "menor-pico", "pico-ponderado"];
const modules = Object.fromEntries(await Promise.all(variants.map(async name =>
  [name, await WebAssembly.compile(await readFile(join(dir, `${name}.wasm`)))])));

async function trial(module, drums) {
  const {exports: e} = await WebAssembly.instantiate(module, {});
  assert.equal(e.sim_init(44100), 0); e.sim_splash_set(0);
  const run = n => { for (let i = 0; i < n; i++) e.sim_render(q); };
  run(250); e.sim_fm_layers_begin(); e.sim_policy_priority(0);
  assert.equal(e.sim_fm_layer(0, 31, drums ? 1 : 0, 80, 0, 0, 0), 1);
  e.sim_line_load(0, 346, 0, 127);
  for (let p = 1; p < 3; p++) assert.equal(e.sim_fm_layer(p, 31, 1, 80, 0, 0, 0), 1);
  run(250); assert.equal(e.sim_ui(22), 8); assert.equal(e.sim_part(0, 11), 2);
  const snapshots = [], pcm = [];
  const snap = () => ({drumBusy: e.sim_part(0, 12), drumMelodicVoices: e.sim_part(0, 5),
    melodic: [1, 2].map(p => [60, 61, 62, 63, 64].map(n => e.sim_probe_part_note(p, n)))});
  e.sim_velocity(100);
  for (const k of [12, 13]) { e.sim_key(k, 1); run(5); snapshots.push(snap()); e.sim_key(k, 0); run(5); }
  for (const k of [14, 15]) { e.sim_key(k, 1); run(5); snapshots.push(snap()); }
  assert.deepEqual(snapshots.at(-1).melodic, [[1, 1, 1, 1, 0], [1, 1, 1, 1, 0]]);
  if (drums) assert(snapshots.some(s => s.drumBusy), "drum part must actually sound");
  else assert(snapshots.every(s => !s.drumBusy), "disabled drum part must remain idle");
  assert(snapshots.every(s => s.drumMelodicVoices === 0), "drum hits must not use melodic voice cards");
  e.sim_key(16, 1);
  let after;
  for (let b = 0; b < 200; b++) {
    e.sim_render(q); if (b === 5) after = snap();
    const l = new Float32Array(e.memory.buffer, e.sim_out_l(), q), r = new Float32Array(e.memory.buffer, e.sim_out_r(), q);
    for (let i = 0; i < q; i++) pcm.push(l[i], r[i]);
  }
  assert.equal(after.melodic[0][4] + after.melodic[1][4], 2);
  assert.equal(after.drumMelodicVoices, 0);
  return {snapshots, after, pcm: new Float32Array(pcm)};
}

const cases = [];
for (const variant of variants) {
  const disabled = await trial(modules[variant], false), enabled = await trial(modules[variant], true);
  assert.deepEqual(enabled.after.melodic, disabled.after.melodic, `drums changed melodic allocation for ${variant}`);
  let sum = 0;
  for (let i = 0; i < enabled.pcm.length; i++) sum += (enabled.pcm[i] - disabled.pcm[i]) ** 2;
  assert(sum > 0, "drum part must change the rendered mix");
  cases.push({variant, enabledDrumsBusy: enabled.snapshots.map(s => s.drumBusy),
    disabledDrumsBusy: disabled.snapshots.map(s => s.drumBusy), drumMelodicVoices: 0,
    melodicBefore: enabled.snapshots.at(-1).melodic, melodicAfter: enabled.after.melodic,
    identicalMelodicSelectionWithDrumsDisabled: true, renderedMixDiffers: true});
}
const report = {scope: "WASM: DRM Club Kit on one part, two FM6 Piano 2 layers, eight melodic voices, four notes then a fifth. Comparison with drum part disabled; no hardware timing or general claim.", cases};
await writeFile(join(dir, "resultados-bateria.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
