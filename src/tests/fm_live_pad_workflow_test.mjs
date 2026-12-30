// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const wasm = readFileSync(new URL("../build/sim-site/lgs.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const ex = instance.exports;
const run = (ms) => { for (let i = 0; i < ms; i += 2) ex.sim_render(88); };
const row = (i) => {
  const start = ex.sim_row(i), bytes = new Uint8Array(ex.memory.buffer, start, 64);
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(bytes.subarray(0, end < 0 ? bytes.length : end));
};
const tapPad = (pad) => { ex.sim_pad(pad, 100); run(20); ex.sim_pad(pad, 0); run(20); };
const shortSceneChord = () => {
  ex.sim_button(0, 1); run(10); ex.sim_button(1, 1); run(10);
  ex.sim_button(0, 0); ex.sim_button(1, 0); run(30);
};

assert.equal(ex.sim_init(44100), 0);
assert.equal(ex.sim_audio_deadline_pct(5219, 5804), 90);
assert.equal(ex.sim_audio_deadline_pct(0, 0), 0);
assert.equal(ex.sim_audio_deadline_pct(6000, 5804), 103);
ex.sim_fm_layers_begin(); run(20);
assert.equal(ex.sim_ui(0), 1, "layer surface opens in performance mode");
const initialPatches = [0, 1, 2].map((p) => ex.sim_line(p, 0));
ex.sim_enc(1, 1); run(30);
assert.notEqual(ex.sim_line(1, 0), initialPatches[1], "K2 changes EP2 sound directly");
assert.equal(ex.sim_line(0, 0), initialPatches[0]);
assert.equal(ex.sim_line(2, 0), initialPatches[2]);

shortSceneChord();
assert.equal(ex.sim_ui(18), 1, "short bank chord selects scene bank 2");
tapPad(15);
assert.equal(ex.sim_ui(1), 5, "bank 2 pad 16 opens diagnostics");
assert.match(row(0), /DIAGNOSTICO AUDIO/);
assert.match(row(1), /somente no SMK/, "simulator does not present host timing as device timing");
ex.sim_key(5, 1); run(100);
assert.match(row(7), /EP1 1 EP2 1 PAD 0/, "diagnostics counts active voices by layer");
assert.match(row(8), /Ativas 2  Release 0/, "screen separates gated voices from release tails");
const snapshot = () => new Uint8Array(ex.memory.buffer, ex.sim_debug_snapshot(), 31).slice();
assert.deepEqual(Array.from(snapshot().slice(10, 13)), [1, 1, 0]);
assert.deepEqual(Array.from(snapshot().slice(28, 31)), [1, 1, 0]);
ex.sim_key(5, 0); run(100);
assert.deepEqual(Array.from(snapshot().slice(28, 31)), [0, 0, 0], "released physical keys are not reported as held");
assert.deepEqual(Array.from(snapshot().slice(10, 13)), [0, 0, 0], "released notes no longer have gates");
run(1000);
assert.equal(ex.sim_ui(1), 5, "diagnostics remains open while playing");
tapPad(15);
assert.equal(ex.sim_ui(1), 0, "pad 16 closes diagnostics");
tapPad(0);
assert.equal(ex.sim_ui(11), 8, "upper pad 1 selects scene 9 in bank 2");
const enabledBeforeUnusedPad = [0, 1, 2].map((p) => ex.sim_line(p, 9));
tapPad(8);
assert.deepEqual([0, 1, 2].map((p) => ex.sim_line(p, 9)), enabledBeforeUnusedPad, "lower bank-2 pads remain unassigned");

ex.sim_fm_layers_begin(); run(20);
tapPad(11);
assert.deepEqual([0, 1, 2].map((p) => ex.sim_line(p, 9)), [0, 0, 0], "global mute silences every layer");
assert.equal(ex.sim_ui(19), 1);
tapPad(11);
assert.deepEqual([0, 1, 2].map((p) => ex.sim_line(p, 9)), [1, 1, 0], "global mute restores the previous layer combination");
assert.equal(ex.sim_ui(19), 0);

tapPad(12); // lower pad 5: EP1 effects and sends
assert.equal(ex.sim_ui(20), 0);
assert.equal(ex.sim_ui(21), 5, "layer effect shortcut opens the FX page directly");
ex.sim_enc(0, 10); run(30);
assert.equal(ex.sim_line(0, 10), 10, "K1 adjusts the focused layer's chorus send");

tapPad(14); // lower pad 7: PAD sends
assert.equal(ex.sim_ui(20), 2);
ex.sim_enc(2, 12); run(30);
assert.equal(ex.sim_line(2, 12), 12, "PAD reverb send has an independent control");
ex.sim_enc(4, -10); run(30);
assert.equal(ex.sim_line(2, 8), 117, "K5 adjusts PAD cutoff");
tapPad(14);
assert.equal(ex.sim_ui(21), -1, "pressing the same FX shortcut returns to performance");

tapPad(15); // lower pad 8: global FX
assert.equal(ex.sim_ui(20), -1);
assert.equal(ex.sim_ui(21), 5, "global FX shortcut opens shared settings");

ex.sim_fm_layers_begin(); run(20);
ex.sim_button(0, 1); run(10); ex.sim_button(1, 1); run(10); run(740);
assert.equal(ex.sim_ui(0), 1, "holding the bank chord leaves performance open");
ex.sim_button(0, 0); ex.sim_button(1, 0); run(30);
ex.sim_button(13, 1); run(20); ex.sim_button(13, 0); run(30);
assert.equal(ex.sim_ui(0), 2, "PARA opens EDIT");
console.log("Performance pads: scene banks, EDIT access, layer toggles, global mute and FX shortcuts OK");
