// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bytes = readFileSync(new URL("../build/sim-site/lgs.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const ex = instance.exports;
assert.equal(ex.sim_init(44100), 0);
const run = (ms) => { for (let i = 0; i < ms; i += 2) ex.sim_render(88); };
const press = (button) => { ex.sim_button(button, 1); run(30); ex.sim_button(button, 0); run(30); };
const octaveLeds = () => ex.sim_leds_buttons() & ((1 << 4) | (1 << 5));

run(300);
assert.equal(octaveLeds(), 0, "octave LEDs start centered");
press(5);
assert.equal(octaveLeds(), 1 << 5, "OCT+ LED indicates a positive shift");
press(5);
assert.equal(ex.sim_ui(13), 2, "two presses select two octaves up");
press(4);
press(4);
assert.equal(octaveLeds(), 0, "returning to center clears both LEDs");
press(4);
assert.equal(octaveLeds(), 1 << 4, "OCT- LED indicates a negative shift");
press(4);
assert.equal(ex.sim_ui(13), -2, "two presses select two octaves down");
ex.sim_button(4, 1); ex.sim_button(5, 1); run(30);
ex.sim_button(4, 0); ex.sim_button(5, 0); run(30);
assert.equal(octaveLeds(), 0, "pressing both octave buttons resets and clears both LEDs");
console.log("Controller octave LEDs: positive, negative and center indication OK");
