// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {instance}=await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm',import.meta.url)),{});
const e=instance.exports;
const run=ms=>{for(let i=0;i<ms;i+=2)e.sim_render(88);};
const button=b=>{e.sim_button(b,1);run(30);e.sim_button(b,0);run(30);};
const pad=p=>{e.sim_pad(p,100);run(30);e.sim_pad(p,0);run(30);};
const enc=(k,n)=>{e.sim_enc(k,n);run(30);};
assert.equal(e.sim_init(44100),0);e.sim_fm_layers_begin();
for(let p=0;p<3;p++){e.sim_fm_layer(p,30+p,p===0?1:0,80,0,0,0);e.sim_fm_sends(p,p===0?90:0,p===0?90:0,p===0?90:0);}
run(1000);e.sim_key(12,1);run(300);
assert.ok(e.sim_fx_debug(3)>0 && e.sim_fx_debug(4)>0,'delay and reverb become active');
button(14);pad(15);enc(5,-1);run(1500);
assert.equal(e.sim_fx_debug(0)&2,2,'delay is OFF');
assert.equal(e.sim_fx_debug(6),0,'delay output fades to zero');
assert.equal(e.sim_fx_debug(3),0,'delay DSP stops after fade');
assert.equal(e.sim_fx_debug(2)&2,0,'delay memory is cleared in bounded blocks');
assert.ok(e.sim_fx_debug(4)>0,'reverb remains active');
enc(5,1);run(100);assert.equal(e.sim_fx_debug(0)&2,0);assert.equal(e.sim_fx_debug(6),256,'delay can resume after clearing');
pad(15);enc(5,-1);run(700);
assert.equal(e.sim_fx_debug(7),0,'reverb output fades to zero');assert.equal(e.sim_fx_debug(4),0,'reverb DSP stops');
assert.equal(e.sim_fx_debug(2)&4,0,'reverb memory clears');
enc(5,1);run(100);assert.equal(e.sim_fx_debug(7),256,'reverb re-enables');
for(let p=0;p<3;p++)e.sim_fm_sends(p,p===0?90:0,p===0?90:0,0);
run(700);assert.equal(e.sim_fx_debug(7),0,'zero sends also stops reverb');assert.equal(e.sim_fx_debug(4),0);
e.sim_key(12,0);run(600);
console.log('FX audio gate: faded shutdown, incremental clear and independent resume OK');
