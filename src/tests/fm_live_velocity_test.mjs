// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bytes = readFileSync(new URL("../build/sim-site/lgs.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const ex = instance.exports;
assert.equal(ex.sim_init(44100), 0);
const advance = (ms = 100) => { for (let i = 0; i < ms; i += 2) ex.sim_render(88); };
advance(300);

for (const curve of [0, 1, 2, 3]) {
  ex.sim_velocity_curves(curve, curve);
  assert.equal(ex.sim_velocity_map(0), 0);
  assert.equal(ex.sim_velocity_map(127), 127);
  assert.equal(ex.sim_pad_velocity_map(0), 0);
  assert.equal(ex.sim_pad_velocity_map(127), 127);
  let previous = 0;
  for (let velocity = 1; velocity <= 127; velocity++) {
    const mapped = ex.sim_velocity_map(velocity);
    const padMapped = ex.sim_pad_velocity_map(velocity);
    assert.ok(mapped >= previous && mapped >= 1 && mapped <= 127);
    assert.ok(padMapped >= previous && padMapped >= 1 && padMapped <= 127);
    if (curve === 2) { assert.equal(mapped, velocity); assert.equal(padMapped, velocity); }
    if (curve === 3 && velocity <= 32) { assert.equal(mapped, velocity); assert.equal(padMapped, velocity); }
    previous = mapped;
  }
}
ex.sim_velocity_curves(0, 0);
assert.equal(ex.sim_velocity_map(32), 32, "BALANCED preserves light touches");
assert.equal(ex.sim_velocity_map(48), 48, "BALANCED knee starts above 48");
assert.equal(ex.sim_velocity_map(64), 60);
assert.equal(ex.sim_velocity_map(80), 74);
assert.equal(ex.sim_velocity_map(100), 95);
ex.sim_velocity_curves(1, 1);
assert.equal(ex.sim_velocity_map(32), 56);
assert.equal(ex.sim_velocity_map(64), 96);
ex.sim_velocity_curves(3, 2);
assert.equal(ex.sim_velocity_map(32), 32, "BOOST preserves the soft region");
assert.ok(ex.sim_velocity_map(64) > 64, "BOOST raises medium attacks");
assert.equal(ex.sim_pad_velocity_map(64), 64, "pad curve is independent from the key curve");
ex.sim_velocity_curves(2, 1);
assert.equal(ex.sim_velocity_map(32), 32, "key linear curve is independent from pad SOFT");
assert.equal(ex.sim_pad_velocity_map(32), 56, "pad SOFT curve remains selected");

ex.sim_fm_layers_begin();
ex.sim_velocity_curves(1, 1);
ex.sim_velocity(32);
ex.sim_key(12, 1); advance();
assert.equal(ex.sim_note_velocity(60), 56, "local key uses SOFT once");
ex.sim_key(12, 0); advance();
ex.sim_midi(0x90, 65, 32); advance();
assert.equal(ex.sim_note_velocity(65), 32, "external MIDI is not transformed");
ex.sim_midi(0x90, 65, 0); advance();
assert.equal(ex.sim_note_velocity(65), 0, "velocity zero releases the note");
ex.sim_velocity_curves(0, 0); ex.sim_velocity(80);
ex.sim_key(13, 1); advance();
assert.equal(ex.sim_note_velocity(61), 74, "local key uses BALANCED once");
ex.sim_key(13, 0); advance();
ex.sim_velocity_curves(2, 1); ex.sim_mode(1); ex.sim_velocity(32);
ex.sim_key(0, 1); ex.sim_pad(0, 32);
assert.equal(ex.sim_output_next(), (32 << 16) | (48 << 8) | 0x90, "MIDI key uses its independent curve");
assert.equal(ex.sim_output_next(), (56 << 16) | (36 << 8) | 0x99, "MIDI pad uses its independent curve");
console.log("Velocity: four monotonic curves, independent keys/pads, and balanced light-touch behavior OK");
