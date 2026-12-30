// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { instance } = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
const x = instance.exports;
assert.equal(x.sim_init(44100), 0);
const run = (ms) => { for (let i = 0; i < ms; i += 2) x.sim_render(88); };
const eventsAfter = (start) => {
  const events = [];
  for (let i = start; i < x.sim_sent_midi_count(); i++) events.push([0,1,2].map((byte) => x.sim_sent_midi_byte(i, byte)));
  return events;
};
const bendAt = (raw) => {
  const before = x.sim_sent_midi_count();
  x.sim_wheel(0, raw); run(50);
  const bends = eventsAfter(before).filter(([status]) => (status & 0xf0) === 0xe0);
  assert.ok(bends.length, `pitch event at ADC ${raw}`);
  return bends.at(-1)[1] + bends.at(-1)[2] * 128;
};
x.sim_wheel(0, 535); run(800);
assert.equal(eventsAfter(0).filter(([status, cc]) => (status & 0xf0) === 0xb0 && cc === 7).length, 0, 'controller startup does not send master-volume CC');
assert.equal(bendAt(640), 16383, 'realistic upper end reaches full MIDI pitch');
assert.equal(bendAt(445), 0, 'realistic lower end reaches full MIDI pitch');
assert.equal(bendAt(535), 8192, 'spring return reaches MIDI center');
bendAt(600);
let before = x.sim_sent_midi_count();
x.sim_wheel(0, 601); run(40); x.sim_wheel(0, 599); run(40); x.sim_wheel(0, 600); run(40);
assert.equal(eventsAfter(before).filter(([status]) => (status & 0xf0) === 0xe0).length, 0, 'one-count wheel jitter is suppressed');
assert.equal(bendAt(535), 8192, 'return to center bypasses the hysteresis');

x.sim_return_set(11000, 11000); x.sim_master(512); run(100);
x.sim_render(88);
const loud = new Float32Array(x.memory.buffer, x.sim_out_l(), 88)[87];
const master = x.sim_master_current(); before = x.sim_sent_midi_count();
x.sim_enc(7, -10); run(100);
assert.equal(x.sim_master_current(), master - 240, 'physical K8 changes the output master in controller mode');
assert.equal(eventsAfter(before).filter(([status]) => (status & 0xf0) === 0xb0).length, 0, 'K8 does not send a MIDI CC');
x.sim_render(88);
const quiet = new Float32Array(x.memory.buffer, x.sim_out_l(), 88)[87];
assert.ok(quiet > 0 && quiet < loud, 'K8 attenuates the simulated USB audio return');
x.sim_enc(7, -30); run(100); x.sim_render(88);
assert.equal(x.sim_master_current(), 0); assert.equal(new Float32Array(x.memory.buffer, x.sim_out_l(), 88)[87], 0, 'K8 can silence the simulated USB return');
assert.equal(eventsAfter(before).filter(([status]) => (status & 0xf0) === 0xb0).length, 0, 'output volume does not emit CC');
console.log('Controller: audio output master without CC and calibrated pitch range, center and hysteresis OK');
