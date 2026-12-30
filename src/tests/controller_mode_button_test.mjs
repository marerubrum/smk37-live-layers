// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bytes = readFileSync(new URL("../build/sim-site/lgs.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const ex = instance.exports;
assert.equal(ex.sim_init(44100), 0);
ex.sim_splash_set(0);

const run = (ms) => { for (let i = 0; i < ms; i += 2) ex.sim_render(88); };
const str = (p) => {
  let s = "";
  for (let i = 0; i < 40; i++) {
    const c = new Uint8Array(ex.memory.buffer)[p + i];
    if (!c) break;
    s += String.fromCharCode(c);
  }
  return s;
};
const row = (n) => str(ex.sim_row(n));
const tapPatch = (ms) => { ex.sim_button(12, 1); run(ms); ex.sim_button(12, 0); run(40); };

run(40);
assert.match(row(0), /MIDI CONTROLLER/);
assert.match(row(11), /Hold PATCH 1s/);

tapPatch(300);
assert.match(row(0), /MIDI CONTROLLER/, "a short PATCH press does not leave controller mode");
ex.sim_button(0, 1); run(30); ex.sim_button(0, 0); run(30);
assert.match(row(10), /Knob bank 2/, "KNOB BANK selects the second CC bank");
ex.sim_button(1, 1); run(30); ex.sim_button(1, 0); run(30);
assert.match(row(10), /Fader bank 2/, "FADER BANK selects the second CC bank");

ex.sim_button(12, 1);
run(900);
assert.match(row(0), /MIDI CONTROLLER/, "mode change does not happen before one second");
run(140);
assert.match(row(0), /PERFORMANCE/, "holding PATCH switches to synth mode");
ex.sim_button(12, 0);
run(40);

const before = ex.sim_line(0, 0);
const enabledBefore = ex.sim_line(0, 9);
tapPatch(300);
assert.match(row(0), /PERFORMANCE/, "short PATCH press keeps the synth mode");
assert.equal(ex.sim_line(0, 0), before, "short PATCH press does not change the loaded layer sound");
assert.equal(ex.sim_line(0, 9), enabledBefore, "short PATCH press leaves the layer enabled state unchanged");
ex.sim_button(12, 1);
run(1040);
assert.match(row(0), /MIDI CONTROLLER/, "holding PATCH switches back to controller mode");
ex.sim_button(12, 0);
run(40);
assert.match(row(11), /Hold PATCH 1s/);

console.log("PATCH hold: one-second threshold, both directions and short press OK");
