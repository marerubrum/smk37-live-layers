// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { instance } = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm',import.meta.url)), {});
const e=instance.exports; assert.equal(e.sim_init(44100),0);
for(let i=0;i<200;i++)e.sim_render(88);
e.sim_velocity_curve(2);
const pop=(p)=>{const v=e.sim_port_peek(p); if(v)e.sim_port_ack(p,e.sim_port_ticket(p)); return [v&255,v>>>8&255,v>>>16&255];};
e.sim_port_transport(1,1); e.sim_mode(1); e.sim_velocity(100); e.sim_key(12,1);
assert.deepEqual(pop(0),[0x90,60,100]); assert.deepEqual(pop(1),[0x90,60,100]);
e.sim_port_transport(0,0); e.sim_key(12,0);
assert.deepEqual(pop(0),[0,0,0]); assert.deepEqual(pop(1),[0x80,60,0]);
e.sim_key(16,1); assert.deepEqual(pop(1),[0x90,64,100]);
e.sim_key(16,0); assert.deepEqual(pop(1),[0x80,64,0]);
e.sim_port_transport(0,1);
for(const x of [[0xb0,64,0],[0xb0,123,0],[0xb0,120,0],[0xb9,64,0],[0xb9,123,0],[0xb9,120,0]])assert.deepEqual(pop(0),x);
e.sim_key(17,1); assert.deepEqual(pop(0),[0x90,65,100]); assert.deepEqual(pop(1),[0x90,65,100]);
e.sim_key(17,0); assert.deepEqual(pop(0),[0x80,65,0]); assert.deepEqual(pop(1),[0x80,65,0]);
e.sim_key(12,1); assert.deepEqual(pop(1),[0x90,60,100]);
e.sim_mode(0);
for(const x of [[0xb0,64,0],[0xb0,123,0],[0xb0,120,0],[0xb9,64,0],[0xb9,123,0],[0xb9,120,0]])assert.deepEqual(pop(0),x);
assert.deepEqual(pop(0),[0,0,0]); assert.deepEqual(pop(1),[0x80,60,0]);
e.sim_mode(1); e.sim_key(12,1); e.sim_key(12,0);
for(const p of [0,1]) { assert.deepEqual(pop(p),[0x90,60,100]); assert.deepEqual(pop(p),[0x80,60,0]); }
e.sim_pad(0,100); for(const p of [0,1]) assert.deepEqual(pop(p),[0x99,36,100]);
e.sim_pad_pressure(0,70); for(const p of [0,1]) assert.deepEqual(pop(p),[0xd9,70,0]);
e.sim_pad(0,0); for(const p of [0,1]) { assert.deepEqual(pop(p),[0x89,36,0]); assert.deepEqual(pop(p),[0xd9,0,0]); }
console.log('Simulator: two independent MIDI routes, disconnect and recovery OK');
