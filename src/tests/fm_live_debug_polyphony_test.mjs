// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { instance } = await WebAssembly.instantiate(readFileSync("build/sim-site/lgs.wasm"), {});
const e = instance.exports;
const version = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const run = (ms) => { for (let i = 0; i < ms; i += 2) e.sim_render(88); };
const pad = (p) => { e.sim_pad(p, 100); run(20); e.sim_pad(p, 0); run(20); };
const row = (i) => new TextDecoder().decode(new Uint8Array(e.memory.buffer, e.sim_row(i), 40)).split('\0')[0];
assert.equal(e.sim_init(44100), 0);
e.sim_splash_set(0);
e.sim_fm_layers_begin(); run(100);
assert.equal(e.sim_ui(22), 10, "normal performance stays limited to ten voices");
pad(10); // activate PAD: three voices per note
for (let k = 5; k < 9; k++) { e.sim_key(k, 1); run(50); }
assert(e.sim_voices() <= 10, "normal allocation stays within ten cards");
for (let k = 5; k < 9; k++) { e.sim_key(k, 0); run(30); }
e.sim_button(0, 1); run(10); e.sim_button(1, 1); run(10);
e.sim_button(0, 0); e.sim_button(1, 0); run(30);
pad(15);
assert.equal(e.sim_ui(1), 5, 'pad opens diagnostics');
assert.equal(row(0), `DIAGNOSTICO AUDIO v${version}`, 'diagnostic header shows firmware version');
assert.equal(e.sim_ui(22), 10, "diagnostics uses the normal ten-voice limit");
for (let k = 10; k < 14; k++) { e.sim_key(k, 1); run(100); }
assert(e.sim_voices() <= 10, `diagnostic voices: ${e.sim_voices()}`);
pad(15);
assert.equal(e.sim_ui(22), 10, "leaving diagnostics restores normal allocation");
for (let k = 10; k < 14; k++) { e.sim_key(k, 0); run(30); }
run(2000);
assert.equal(e.sim_voices(), 0, "all keys release after leaving diagnostics");
e.sim_button(0, 1); run(800);
assert.equal(e.sim_ui(1), 5, 'holding KNOB BANK opens diagnostics');
assert.equal(row(0), `DIAGNOSTICO AUDIO v${version}`);
e.sim_button(0, 0); run(50);
assert.equal(e.sim_ui(1), 0, 'releasing KNOB BANK closes diagnostics');
console.log("Diagnostic voice pool: ten in normal and diagnostic modes, safe release on exit");
