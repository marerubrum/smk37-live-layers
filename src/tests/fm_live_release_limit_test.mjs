// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { instance } = await WebAssembly.instantiate(readFileSync("build/sim-site/lgs.wasm"), {});
const e = instance.exports;
const run = (ms) => { for (let i = 0; i < ms; i += 2) e.sim_render(88); };
const snapshot = () => new Uint8Array(e.memory.buffer, e.sim_debug_snapshot(), 31).slice();
const total = (start) => Array.from(snapshot().slice(start, start + 3)).reduce((a, b) => a + b, 0);
assert.equal(e.sim_init(44100), 0);
e.sim_splash_set(0); run(400); e.sim_fm_layers_begin(); run(400);
e.sim_key(12, 1); run(300); e.sim_key(12, 0); run(100);
assert(total(13) > 0, "released FM notes are not cut immediately");
run(100);
assert.equal(total(7), 0, "released voices are reclaimed within the 150 ms policy and scheduling tolerance");

e.sim_key(14, 1); run(1200);
assert(total(10) > 0, "holding a key is not limited to 150 ms");
e.sim_key(14, 0); run(200);
e.sim_pedal(1000); run(100);
e.sim_key(16, 1); run(300); e.sim_key(16, 0); run(1000);
assert(total(10) > 0, "pedal keeps notes gated beyond 150 ms");
assert.equal(total(28), 0, "physical key has been released");
e.sim_pedal(0); run(200);
assert.equal(total(7), 0, "voices are reclaimed after the pedal is released");
console.log("Release limit: 150 ms after note-off, held keys and sustain pedal preserved");
