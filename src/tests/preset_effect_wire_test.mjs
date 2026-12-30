// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const Backup=createRequire(import.meta.url)('../web/sim/library-backup.js');
const {instance}=await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm',import.meta.url)),{});
const e=instance.exports;assert.equal(e.sim_init(44100),0);e.sim_fm_layers_begin();e.sim_panel_encode_current();
const ptr=e.sim_panel_buffer_ptr(),buf=()=>new Uint8Array(e.memory.buffer,ptr,89),base=buf().slice();
for(const tone of [0,1,63,64,90,127]) for(const type of [0,1,2,3]) for(const bpm of [40,120,240]) for(const master of [0,321,1023]) {
  const record=base.slice(); record[21]=5|(type<<4)|((tone&64)?64:0);record[42]=bpm;record[63]=127;
  record[75]=master&255;record[76]=(master>>8)|((tone&63)<<2);
  Backup.preset(Array.from(record));buf().set(record);assert.equal(e.sim_panel_decode_slot(3),1);
  assert.equal(e.sim_panel_encode_slot(3),1);assert.deepEqual(buf(),record,'version 3 preserves all packed fields');
}
for(const mask of [0,1,5,15]) for(const master of [0,321,1023]) {
  const old=base.slice();old[0]=2;old[21]=mask;old[42]=0;old[63]=0;old[75]=master&255;old[76]=master>>8;
  const upgraded=Backup.upgradePreset(Array.from(old));buf().set(old);assert.equal(e.sim_panel_decode_slot(3),1);
  assert.equal(e.sim_panel_encode_slot(3),1);assert.deepEqual(Array.from(buf()),upgraded,'old backup conversion matches firmware exactly');
}
console.log('Preset wire: effects, BPM, switches and legacy conversion round trip OK');
