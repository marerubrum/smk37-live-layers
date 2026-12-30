// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

assert.equal(process.argv.length, 4, "provide reference and candidate WASM files");
const synths = [];
for (const file of process.argv.slice(2)) {
  const { instance } = await WebAssembly.instantiate(readFileSync(file), {});
  const e = instance.exports;
  assert.equal(e.sim_init(44100), 0);
  e.sim_splash_set(0);
  for (let i = 0; i < 200; i++) e.sim_render(88);
  e.sim_fm_layers_begin();
  for (let i = 0; i < 200; i++) e.sim_render(88);
  synths.push(e);
}
for (let block = 0; block < 750; block++) {
  for (const e of synths) {
    if (block === 0) { e.sim_pedal(1000); e.sim_key(12, 1); }
    if (block === 200) e.sim_key(12, 0);
    if (block === 500) e.sim_pedal(0);
    e.sim_render(88);
  }
  if (block >= 550) break; // compare only through the first 100 ms after pedal release
  for (const side of ["sim_out_l", "sim_out_r"]) {
    const a = new Float32Array(synths[0].memory.buffer, synths[0][side](), 88);
    const b = new Float32Array(synths[1].memory.buffer, synths[1][side](), 88);
    for (let i = 0; i < 88; i++) assert.equal(a[i], b[i], `audio changed before release fade: ${block}/${i}`);
  }
}
console.log("Release policy: held and pedal-sustained audio and first 100 ms of release match the previous build");
