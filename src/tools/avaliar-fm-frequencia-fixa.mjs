// SPDX-License-Identifier: GPL-3.0-only
// Fixed-operator frequency caching: exact output tests and host-only timing.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-fm-frequencia-fixa.mjs <experiment-directory>");
const q=88,names=["original","cache-fixo"],modules=Object.fromEntries(await Promise.all(names.map(async n=>[n,await WebAssembly.compile(await readFile(join(dir,`${n}.wasm`)))])));
async function boot(module){const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(44100),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();return e;}
async function trial(module,alg,patch,mask,pedal){
 const e=await boot(module);assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,patch,1,80,0,0,0),1);for(let i=0;i<250;i++)e.sim_render(q);
 e.sim_experimental_fm6_fixed(0,mask);e.sim_experimental_fm6_algorithm(0,alg);for(let i=0;i<30;i++)e.sim_render(q);assert.equal(e.sim_experimental_fm6_active_alg(0),alg);
 if(pedal)e.sim_pedal(1000);e.sim_velocity(100);e.sim_key(12,1);const audio=new Float32Array(500*q*2),voices=[];let peak=0;
 for(let n=0;n<500;n++){
  if(n===120)e.sim_experimental_fm6_algorithm(0,(alg+1)%32);if(n===200)e.sim_key(12,0);if(pedal&&n===350)e.sim_pedal(0);
  e.sim_render(q);if(n===50)assert.equal(e.sim_experimental_fm6_voice_fixed(0),mask);if(n===140)assert.equal(e.sim_experimental_fm6_active_alg(0),(alg+1)%32);
  const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);for(let i=0;i<q;i++){const j=2*(n*q+i);audio[j]=l[i];audio[j+1]=r[i];peak=Math.max(peak,Math.abs(l[i]),Math.abs(r[i]));}if(n%25===0)voices.push(e.sim_voices());
 }
 assert(peak>0,"render must contain audio");return {audio,voices};
}
const cases=[];
for(let alg=0;alg<32;alg++)for(const patch of [31,105])for(const mask of [0,1,21,63])for(const pedal of [false,true]){
 const a=await trial(modules.original,alg,patch,mask,pedal),b=await trial(modules["cache-fixo"],alg,patch,mask,pedal);
 assert(Buffer.from(a.audio.buffer).equals(Buffer.from(b.audio.buffer)),`audio mismatch ${alg}/${patch}/${mask}/${pedal}`);assert.deepEqual(a.voices,b.voices);
 cases.push({algorithm:alg+1,patch,mask,pedal,frames:a.audio.length/2,float32BitIdentical:true});
}
async function benchmark(module,mask){
 const e=await boot(module);assert.equal(e.sim_fm_layer(2,105,1,80,0,0,0),1);for(let i=0;i<250;i++)e.sim_render(q);
 for(let p=0;p<3;p++)e.sim_experimental_fm6_fixed(p,mask);for(let i=0;i<30;i++)e.sim_render(q);e.sim_pedal(1000);for(let i=0;i<75;i++)e.sim_render(q);
 for(const k of [8,12,15])e.sim_key(k,1);for(let i=0;i<250;i++)e.sim_render(q);const voices=e.sim_voices(),start=performance.now();
 for(let i=0;i<2000;i++){if(i>0&&i%400===0)for(const k of [8,12,15])e.sim_key(k,0);if(i>0&&i%400===15)for(const k of [8,12,15])e.sim_key(k,1);e.sim_render(q);}return {hostMs:performance.now()-start,voices};
}
const timings={};for(const mask of [0,63]){timings[mask]=Object.fromEntries(names.map(n=>[n,[]]));for(let i=0;i<10;i++)for(const n of i%2?[...names].reverse():names)timings[mask][n].push(await benchmark(modules[n],mask));}
const report={scope:"All 32 algorithms, two patches, four forced fixed-mode masks, pedal on/off; one live algorithm change. Float32 comparisons in WASM. Timing is Node on host, not SMK CPU.",cases,simulatedMs:2000*q*1000/44100,timings};
await writeFile(join(dir,"resultados.json"),JSON.stringify(report,null,2)+"\n");console.log(`Compared ${cases.length} fixed-frequency scenarios: ${dir}`);
