// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const wasm = readFileSync(new URL("../build/sim-site/lgs.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const ex = instance.exports;
ex.sim_splash_set(0);
assert.equal(ex.sim_init(44100), 0);
ex.sim_start_synth();
const run = (ms) => { for (let i = 0; i < ms; i += 2) ex.sim_render(88); };
const row = () => {
  const memory = new Uint8Array(ex.memory.buffer);
  let pointer = ex.sim_row(0), text = "";
  while (memory[pointer]) text += String.fromCharCode(memory[pointer++]);
  return text;
};
run(40);
assert.match(row(), /PERFORMANCE/, "browser startup opens the synth performance");
ex.sim_key(12, 1); run(100);
assert.ok(ex.sim_voices() > 0, "synth responds to notes at startup");
ex.sim_key(12, 0); run(100);
ex.sim_button(12, 1); run(1040); ex.sim_button(12, 0); run(40);
assert.match(row(), /MIDI CONTROLLER/, "holding PATCH still opens MIDI mode");
ex.sim_button(12, 1); run(1040); ex.sim_button(12, 0); run(40);
assert.match(row(), /PERFORMANCE/, "holding PATCH returns to synth mode");
console.log("Simulator startup: synth performance, note and MIDI round trip OK");
