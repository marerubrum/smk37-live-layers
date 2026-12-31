// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const bytes = readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const ex = instance.exports;
assert.equal(ex.sim_init(44100), 0);
const advance = (ms = 100) => { for (let i = 0; i < ms; i += 2) ex.sim_render(88); };
advance(300);
for (const curve of [0, 1, 2, 3]) {
  ex.sim_velocity_curves(curve, curve);
  assert.equal(ex.sim_velocity_map(0), 0);
  let previous = 0;
  for (let v = 1; v <= 127; v++) {
    const out = ex.sim_velocity_map(v);
    assert.equal(ex.sim_pad_velocity_map(v), out);
    assert.ok(out >= 25 && out <= 127 && out >= previous);
    if (curve === 3) assert.equal(out, 110);
    previous = out;
  }
  assert.equal(ex.sim_velocity_map(127), curve === 3 ? 110 : 127);
}
ex.sim_velocity_curves(2, 1);
assert.ok(ex.sim_velocity_map(64) < ex.sim_pad_velocity_map(64), 'independent HARD and SOFT curves');
ex.sim_fm_layers_begin(); ex.sim_velocity(32);
ex.sim_key(12, 1); advance();
assert.equal(ex.sim_note_velocity(60), ex.sim_velocity_map(32), 'local synth key applies its curve once');
ex.sim_key(12, 0); advance();
ex.sim_midi(0x90, 65, 32); advance();
assert.equal(ex.sim_note_velocity(65), 32, 'external MIDI is not transformed');
ex.sim_midi(0x90, 65, 0); advance();
assert.equal(ex.sim_note_velocity(65), 0, 'velocity zero releases the note');
ex.sim_velocity_curves(3, 1); ex.sim_mode(1); ex.sim_velocity(32);
ex.sim_key(0, 1); ex.sim_pad(0, 32);
assert.equal(ex.sim_output_next(), (110 << 16) | (48 << 8) | 0x90, 'FIXED MIDI key');
assert.equal(ex.sim_output_next(), (ex.sim_pad_velocity_map(32) << 16) | (36 << 8) | 0x99, 'independent SOFT MIDI pad');
console.log('Velocity: fixed, note-off, independent keys/pads, synth and MIDI OK');
