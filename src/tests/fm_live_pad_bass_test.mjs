// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { instance } = await WebAssembly.instantiate(readFileSync("build/sim-site/lgs.wasm"), {});
const ex = instance.exports;
const run = (ms) => { for (let i = 0; i < ms; i += 2) ex.sim_render(88); };
const pad = (p) => { ex.sim_pad(p, 100); run(20); ex.sim_pad(p, 0); run(20); };
assert.equal(ex.sim_init(44100), 0);
ex.sim_splash_set(0);
ex.sim_fm_layers_begin(); run(100);
pad(8); pad(9); pad(10);
assert.deepEqual([0, 1, 2].map((p) => ex.sim_line(p, 9)), [0, 0, 1]);
for (let k = 5; k < 14; k++) { ex.sim_key(k, 1); run(50); }
const held = Array.from({ length: 8 }, (_, i) => ex.sim_vnote(i));
assert(held.includes(53), `the lowest held PAD note should survive allocation: ${held}`);
assert(!held.includes(54), `another PAD note should be stolen first: ${held}`);
console.log("Eight-voice PAD: lowest held note survives voice stealing");
