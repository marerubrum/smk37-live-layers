// SPDX-License-Identifier: GPL-3.0-only
// Instrumentation overhead on host; not device CPU or a complete detector.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
const [dir,reference]=process.argv.slice(2);assert(dir&&reference,"usage: node tools/avaliar-reverb-medidor-custo.mjs <meter-dir> <reference-wasm>");
const q=88,variants={original:await WebAssembly.compile(await readFile(reference)),medidor:await WebAssembly.compile(await readFile(join(dir,"retorno.wasm")))};
async function setup(module,send){const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(44100),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();assert.equal(e.sim_fm_layer(2,105,1,80,0,0,0),1);for(let p=0;p<3;p++)assert.equal(e.sim_fm_sends(p,0,0,send),1);for(let i=0;i<250;i++)e.sim_render(q);e.sim_pedal(1000);for(let i=0;i<75;i++)e.sim_render(q);[8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<250;i++)e.sim_render(q);return e;}
async function render(module,send){const e=await setup(module,send),pcm=new Float32Array(400*q*2);for(let n=0;n<400;n++){e.sim_render(q);const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);for(let i=0;i<q;i++){pcm[2*(n*q+i)]=l[i];pcm[2*(n*q+i)+1]=r[i];}}return pcm;}
async function bench(module,send){const e=await setup(module,send),voices=e.sim_voices(),t=performance.now();for(let i=0;i<2000;i++){if(i>0&&i%400===0)[8,12,15].forEach(k=>e.sim_key(k,0));if(i>0&&i%400===15)[8,12,15].forEach(k=>e.sim_key(k,1));e.sim_render(q);}return {hostMs:performance.now()-t,initialVoices:voices};}
const med=a=>{const x=[...a].sort((a,b)=>a-b);return (x[4]+x[5])/2;},cases=[];
for(const send of [0,35,70]){
 const a=await render(variants.original,send),b=await render(variants.medidor,send);assert(Buffer.from(a.buffer).equals(Buffer.from(b.buffer)),`meter changed audio for send ${send}`);
 for(const n of Object.keys(variants))await bench(variants[n],send);const runs={original:[],medidor:[]};
 for(let i=0;i<10;i++)for(const n of i%2?["medidor","original"]:["original","medidor"])runs[n].push(await bench(variants[n],send));
 const delta=runs.original.map((x,i)=>runs.medidor[i].hostMs-x.hostMs);
 cases.push({send,float32BitIdentical:true,medianOriginalMs:med(runs.original.map(x=>x.hostMs)),medianMeterMs:med(runs.medidor.map(x=>x.hostMs)),medianPairedDeltaMs:med(delta),runs});
}
const report={scope:"Per-sample wet peak probe only; no adaptive stop, time window or fade. Three FM6 layers, three notes, sustain, eight initial voices. Alternating Node/WASM timings include scheduling and are not SMK CPU.",simulatedMs:2000*q*1000/44100,cases};
await writeFile(join(dir,"custo-medidor.json"),JSON.stringify(report,null,2)+"\n");console.log(`Measured ${cases.length} host meter cases: ${dir}`);
