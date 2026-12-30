// SPDX-License-Identifier: GPL-3.0-only
// Real fixed-operator catalog patches: repeated notes and controls, WASM comparison.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-fm-fixos-controles.mjs <experiment-directory>");
const names=["original","cache-fixo"],q=88,modules=Object.fromEntries(await Promise.all(names.map(async n=>[n,await WebAssembly.compile(await readFile(join(dir,`${n}.wasm`)))])));
const catalog=JSON.parse(await readFile(join(dir,"catalogo-fixos.json"))),patches=catalog.items.filter(x=>x.fixedOperators>0);assert.equal(patches.length,35);
async function trial(module,patch,key,pedal){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(44100),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();
 assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,patch.id,1,80,0,0,0),1);for(let i=0;i<250;i++)e.sim_render(q);
 e.sim_velocity(100);if(pedal)e.sim_pedal(1000);e.sim_key(key,1);const pcm=new Float32Array(600*q*2),counts=[];let peak=0;
 for(let n=0;n<600;n++){
  if(n===75)e.sim_midi(0xe0,0,96);if(n===100)e.sim_wheel(1,800);if(n===125)e.sim_key(key,0);if(n===150)e.sim_key(key,1);
  if(n===175)e.sim_experimental_fm6_algorithm(0,17);if(n===220)e.sim_key(key,0);if(pedal&&n===250)e.sim_pedal(0);
  if(n===275)e.sim_midi(0xe0,0,64);if(n===300){e.sim_velocity(45);e.sim_key(key,1);}if(n===360)e.sim_key(key,0);
  e.sim_render(q);if(n===50||n===160||n===320){const mask=e.sim_experimental_fm6_voice_fixed(0);if(mask!==255)assert.equal(mask,patch.fixedMask,`fixed mask changed in ${patch.id} at ${n}`);}
  if(n===190)assert.equal(e.sim_experimental_fm6_active_alg(0),17);
  const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);for(let i=0;i<q;i++){let j=2*(n*q+i);pcm[j]=l[i];pcm[j+1]=r[i];peak=Math.max(peak,Math.abs(l[i]),Math.abs(r[i]));}if(n%25===0)counts.push(e.sim_voices());
 }
 assert(peak>0,`silent patch ${patch.id}`);return {pcm,counts};
}
const cases=[];
for(const patch of patches)for(const key of [5,12,24])for(const pedal of [false,true]){
 const a=await trial(modules.original,patch,key,pedal),b=await trial(modules["cache-fixo"],patch,key,pedal);
 assert(Buffer.from(a.pcm.buffer).equals(Buffer.from(b.pcm.buffer)),`audio mismatch ${patch.id}/${key}/${pedal}`);assert.deepEqual(a.counts,b.counts);
 cases.push({id:patch.id,name:patch.name,mask:patch.fixedMask,key,pedal,frames:a.pcm.length/2,float32BitIdentical:true});
}
const report={scope:"All built-in FM6 patches with fixed operators, three keys, pedal on/off, note retrigger, MIDI bend, wheel and algorithm change; exact WASM comparison, not hardware measurement. Imported voices excluded.",cases};
await writeFile(join(dir,"resultados-controles-catalogo.json"),JSON.stringify(report,null,2)+"\n");console.log(`Compared ${cases.length} catalog and control scenarios: ${dir}`);
