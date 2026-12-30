// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {instance}=await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm',import.meta.url)),{}), e=instance.exports;
const crc32=b=>{let c=0xffffffff;for(const x of b){c^=x;for(let k=0;k<8;k++)c=(c>>>1)^(0xedb88320&-(c&1));}return (c^0xffffffff)>>>0;};
e.sim_init(44100);
const current=new Uint8Array(e.memory.buffer,e.sim_db_export(),e.sim_db_size()).slice(), n=e.sim_legacy_db_size(9), old=current.slice(0,n);
const v=new DataView(old.buffer);v.setUint32(4,9,true);
const fav=e.sim_db_offset(0), midi=e.sim_db_offset(3), colors=e.sim_db_offset(4);
v.setUint16(fav,30,true); old[colors]=37; old[colors+1]=64; old[colors+2]=109;
v.setUint32(n-4,crc32(old.subarray(0,n-4)),true);
const other=(await WebAssembly.instantiate(readFileSync(new URL("../build/sim-site/lgs.wasm",import.meta.url)),{})).instance.exports;
new Uint8Array(other.memory.buffer,other.sim_stage(),n).set(old);other.sim_stage_set(n);other.sim_init(44100);
const migrated=new Uint8Array(other.memory.buffer,other.sim_db_export(),other.sim_db_size()).slice();
assert.equal(new DataView(migrated.buffer).getUint32(4,true),11);assert.equal(other.sim_fav(0),30);
assert.deepEqual([...migrated.slice(colors,colors+3)],[37,64,109]);
assert.deepEqual([...migrated.slice(midi,colors)],[...old.slice(midi,colors)]);
for(let i=0;i<16;i++){assert.equal(other.sim_panel_encode_slot(i),1);let bytes=new Uint8Array(other.memory.buffer,other.sim_panel_buffer_ptr(),89);assert.equal(bytes[0],3);}
console.log('Preset bank migration: v9 favorites, MIDI, colors and 16 slots preserved');

const old10Size=e.sim_legacy_db_size(10), extraOffset=e.sim_preset_extra_offset(), oldStride=e.sim_preset_extra_size(1), newStride=e.sim_preset_extra_size(0);
assert.ok(old10Size>0 && newStride>oldStride);
const old10=new Uint8Array(old10Size); old10.set(current.subarray(0,extraOffset));
for(let i=0;i<16;i++) old10.set(current.subarray(extraOffset+i*newStride,extraOffset+i*newStride+oldStride),extraOffset+i*oldStride);
const v10=new DataView(old10.buffer);v10.setUint32(4,10,true);
old10[extraOffset]=66;old10[extraOffset+11]=5;v10.setUint16(extraOffset+12,321,true);
v10.setUint32(old10Size-4,crc32(old10.subarray(0,old10Size-4)),true);
const newer=(await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm',import.meta.url)),{})).instance.exports;
new Uint8Array(newer.memory.buffer,newer.sim_stage(),old10Size).set(old10);newer.sim_stage_set(old10Size);newer.sim_init(44100);
assert.equal(new DataView(newer.memory.buffer,newer.sim_db_export(),newer.sim_db_size()).getUint32(4,true),11);
assert.equal(newer.sim_panel_encode_slot(0),1);
const converted=new Uint8Array(newer.memory.buffer,newer.sim_panel_buffer_ptr(),89);
assert.equal(converted[0],3);assert.equal(converted[64],66);assert.equal(converted[21]&15,5);
assert.equal(converted[75] | (converted[76]&3)<<8,321);
assert.equal(converted[42],120);assert.equal(converted[63],60);
assert.equal((converted[76]>>2) | ((converted[21]&64)?64:0),90);
console.log('Preset bank migration: v10 effects and switches preserved with defaults for new fields');
