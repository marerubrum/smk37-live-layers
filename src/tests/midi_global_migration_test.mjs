// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const bytes=readFileSync(new URL('../build/sim-site/lgs.wasm',import.meta.url));
const create=async(image)=>{const x=(await WebAssembly.instantiate(bytes,{})).instance.exports;if(image){new Uint8Array(x.memory.buffer,x.sim_stage(),image.length).set(image);x.sim_stage_set(image.length);}assert.equal(x.sim_init(44100),0);for(let i=0;i<350;i++)x.sim_render(88);return x;};
const crc32=(buf)=>{let c=0xffffffff;for(const v of buf){c^=v;for(let i=0;i<8;i++)c=(c>>>1)^(0xedb88320&-(c&1));}return(c^0xffffffff)>>>0;};
const x=await create(), n=x.sim_db_size(), current=new Uint8Array(x.memory.buffer,x.sim_db_export(),n).slice();
const normalizedInstance=await create(current), normalized=new Uint8Array(normalizedInstance.memory.buffer,normalizedInstance.sim_db_export(),n).slice();
const currentOffset=Array.from({length:5},(_,i)=>x.sim_db_offset(i));
const oldOffset=Array.from({length:6},(_,i)=>x.sim_legacy_db_offset(i));
for(const version of [5,6,7,8]) {
  const size=x.sim_legacy_db_size(version), image=new Uint8Array(size), v=new DataView(image.buffer);
  image.set(current.subarray(0,16)); v.setUint32(4,version,true);
  v.setUint16(oldOffset[0],30,true); v.setUint16(oldOffset[0]+10,90,true);
  image.set(current.subarray(currentOffset[1],currentOffset[2]),oldOffset[1]);
  image.set(current.subarray(currentOffset[2],currentOffset[3]),oldOffset[2]);
  if(version>=6){image.set(current.subarray(currentOffset[3],currentOffset[4]),oldOffset[3]);image[oldOffset[3]+11]=5;}
  if(version>=7){image.set(current.subarray(currentOffset[4],currentOffset[4]+oldOffset[5]-oldOffset[4]),oldOffset[4]);image.set([0,127,0],oldOffset[4]);}
  if(version===8){v.setUint16(oldOffset[5],30,true);v.setUint16(oldOffset[5]+2,31,true);v.setUint16(oldOffset[5]+127*2,53,true);}
  v.setUint32(size-4,crc32(image.subarray(0,size-4)),true);
  const y=await create(image), migrated=new Uint8Array(y.memory.buffer,y.sim_db_export(),n).slice();
  assert.equal(new DataView(migrated.buffer).getUint32(4,true),11,`v${version} migrates to v11`);
  assert.deepEqual(migrated.subarray(currentOffset[1],currentOffset[3]),normalized.subarray(currentOffset[1],currentOffset[3]),`v${version} preserves scenes and MIDI profiles`);
  assert.equal(y.sim_fav(0),30);
  if(version===8){assert.equal(y.sim_fav(1),31);assert.equal(y.sim_fav(2),90);assert.equal(y.sim_fav(127),53);}
  else assert.equal(y.sim_fav(1),90);
  assert.equal(migrated[currentOffset[3]+11],version>=6?5:2,'pitch range retained or initialized');
  assert.deepEqual(Array.from(migrated.subarray(currentOffset[4],currentOffset[4]+3)),version>=7?[0,127,0]:[30,70,127]);
  const bad=image.slice();bad[100]^=1;const z=await create(bad);assert.equal(z.sim_fav(0),x.sim_fav(0),'invalid CRC rejected');
}
console.log('Migration v5-v8: favorites, scenes, MIDI profiles, globals, colors and CRC OK');
