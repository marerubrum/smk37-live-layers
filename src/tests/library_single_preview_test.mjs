// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const e = (await WebAssembly.instantiate(readFileSync('build/sim-site/lgs.wasm'), {})).instance.exports;
assert.equal(e.sim_init(44100),0);
const render = (n) => { let peak=0; for(let i=0;i<n;i++) { e.sim_render(88); for(const sample of new Float32Array(e.memory.buffer,e.sim_out_l(),88)) peak=Math.max(peak,Math.abs(sample)); } return peak; };
render(300); e.sim_load_patch(30); render(100); e.sim_midi(0x90,60,100);
assert(render(200)>0.00001,'factory preview must sound from MIDI input');
assert.equal(e.sim_part(0,5),1); assert.equal(e.sim_part(1,5),0); assert.equal(e.sim_part(2,5),0);
e.sim_midi(0x80,60,0); render(400);
e.sim_fm_layers_begin(); e.sim_fm_layer(0,30,1,80,0,0,0); e.sim_fm_layer(1,30,0,80,0,0,0); e.sim_fm_layer(2,30,0,80,0,0,0); render(100);
const voice = new Uint8Array(e.memory.buffer,e.sim_dx7_factory(),128).slice();
new Uint8Array(e.memory.buffer,e.sim_dx7_stage(),128).set(voice);
assert.equal(e.sim_dx7_import(0,1),1); render(100); e.sim_midi(0x90,60,100);
assert(render(200)>0.00001,'DX7 preview must sound from MIDI input');
assert.equal(e.sim_part(1,5),0); assert.equal(e.sim_part(2,5),0);
console.log('Single factory and DX7 preview: MIDI input produces audio without other layers');
