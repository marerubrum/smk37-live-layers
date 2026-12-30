// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { instance } = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
const x = instance.exports;
assert.equal(x.sim_init(44100), 0);
const run = (ms) => { for (let i = 0; i < ms; i += 2) x.sim_render(88); };
x.sim_usb_connected(1); run(1000);
assert.equal(x.sim_test_pad_toggle(8, 42, 3), 1);
run(100);
const initial = x.sim_pad_rgb(8);
assert.notEqual(initial, 0xffffff);
const start = x.sim_sent_midi_count();
x.sim_pad(8, 100); run(80);
assert.equal(x.sim_pad_rgb(8), 0xffffff, 'toggle on is white');
x.sim_pad(8, 0); run(80);
assert.equal(x.sim_pad_rgb(8), 0xffffff, 'toggle stays white after release');
x.sim_pad(8, 100); run(80);
x.sim_pad(8, 0); run(80);
assert.equal(x.sim_pad_rgb(8), initial, 'toggle off restores its configured color');
const events = [];
for (let i = start; i < x.sim_sent_midi_count(); i++)
  events.push([0, 1, 2].map((b) => x.sim_sent_midi_byte(i, b)));
assert.deepEqual(events.filter((e) => e[0] === 0xb2 && e[1] === 42), [[0xb2,42,127], [0xb2,42,0]], 'two presses alternate CC 127 and 0');
assert.equal(events.some((e) => (e[0] & 0xf0) === 0x90 || (e[0] & 0xf0) === 0x80), false, 'toggle sends no notes');
console.log('MIDI pad toggle: CC 127/0, no notes, white latched LED and restored color OK');
