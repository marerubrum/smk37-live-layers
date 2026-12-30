// SPDX-License-Identifier: GPL-3.0-only
// Exact carrier masks and output equality; host timings do not measure device CPU.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-portadoras-fm.mjs <experiment-directory>");
const variants=["original","tabela"],q=88,modules=Object.fromEntries(await Promise.all(variants.map(async n=>[n,await WebAssembly.compile(await readFile(join(dir,`${n}.wasm`)))])));
async function boot(module){const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(44100),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();return e;}
const a=await boot(modules.original),b=await boot(modules.tabela),masks=[];
for(let alg=0;alg<1024;alg++){const x=a.sim_experimental_fm6_carriers(alg),y=b.sim_experimental_fm6_carriers(alg);assert.equal(x,y,`mask mismatch ${alg}`);if(alg<32)masks.push(x);}
async function trial(module,patch,key,velocity,pedal){
 const e=await boot(module);assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,patch,1,80,0,0,0),1);
 for(let i=0;i<250;i++)e.sim_render(q);e.sim_velocity(velocity);if(pedal)e.sim_pedal(1000);e.sim_key(key,1);
 const audio=new Float32Array(1000*q*2),voices=[];
 for(let n=0;n<1000;n++){if(n===250)e.sim_key(key,0);if(pedal&&n===700)e.sim_pedal(0);e.sim_render(q);const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);for(let i=0;i<q;i++){const j=2*(n*q+i);audio[j]=l[i];audio[j+1]=r[i];}if(n%50===0)voices.push(e.sim_voices());}
 return {audio,voices};
}
const audioCases=[];
for(const patch of [30,31,105])for(const [key,velocity] of [[5,45],[12,100],[24,127]])for(const pedal of [false,true]){
 const x=await trial(modules.original,patch,key,velocity,pedal),y=await trial(modules.tabela,patch,key,velocity,pedal);
 assert(Buffer.from(x.audio.buffer).equals(Buffer.from(y.audio.buffer)),`audio differs ${patch}/${key}/${pedal}`);assert.deepEqual(x.voices,y.voices);
 audioCases.push({patch,key,velocity,pedal,frames:x.audio.length/2,pcmFloat32BitIdentical:true});
}
async function benchmark(module){
 const e=await boot(module);assert.equal(e.sim_fm_layer(2,105,1,80,0,0,0),1);for(let i=0;i<250;i++)e.sim_render(q);
 e.sim_pedal(1000);for(let i=0;i<75;i++)e.sim_render(q);for(const k of [8,12,15])e.sim_key(k,1);for(let i=0;i<250;i++)e.sim_render(q);
 const voices=e.sim_voices(),start=performance.now();for(let i=0;i<2000;i++){if(i>0&&i%400===0)for(const k of [8,12,15])e.sim_key(k,0);if(i>0&&i%400===15)for(const k of [8,12,15])e.sim_key(k,1);e.sim_render(q);}return {hostMs:performance.now()-start,voices};
}
const timings=Object.fromEntries(variants.map(v=>[v,[]]));for(let i=0;i<10;i++)for(const v of i%2?[...variants].reverse():variants)timings[v].push(await benchmark(modules[v]));
const report={scope:"Carrier masks checked for inputs 0..1023, 18 single-note FM6 WASM comparisons, three-layer Node host benchmark. Exact output applies only to tested scenarios; host timing is not SMK CPU.",masks,maskInputsChecked:1024,audioCases,simulatedMs:2000*q*1000/44100,timings};
await writeFile(join(dir,"resultados.json"),JSON.stringify(report,null,2)+"\n");console.log(`Saved FM carrier experiment to ${dir}`);
