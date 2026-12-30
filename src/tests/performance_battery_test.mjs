// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {instance} = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
const e = instance.exports;
const run = ms => { for (let i=0;i<ms;i+=2) e.sim_render(88); };
const pixel = (x,y) => new Uint16Array(e.memory.buffer,e.sim_fb(),240*240)[y*240+x];
const color = (r,g,b) => ((r>>3)<<11)|((g>>2)<<5)|(b>>3);
e.sim_splash_set(0); assert.equal(e.sim_init(44100),0); e.sim_fm_layers_begin();
e.sim_battery_raw(620); run(1100);
for (let i=0;i<3;i++) assert.equal(pixel(209+6*i,11),color(90,220,120),'battery uses the same three green bars as MIDI');
e.sim_battery_raw(545); run(1100);
assert.equal(pixel(209,11),color(255,160,40),'low battery shows the MIDI warning color');
assert.notEqual(pixel(215,11),color(90,220,120),'battery redraws after a level change without user input');
e.sim_battery_raw(0); run(1100);
assert.notEqual(pixel(209,11),color(255,160,40),'missing battery data shows unknown rather than a stale bar');
e.sim_battery_raw(620); run(1100);
for (let i=0;i<3;i++) assert.equal(pixel(209+6*i,11),color(90,220,120),'battery returns to full');
console.log('Performance battery: MIDI icon, update, unknown reading and recovery OK');
