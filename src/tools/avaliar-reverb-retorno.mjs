// SPDX-License-Identifier: GPL-3.0-only
// Compare wet-return and final-mix peak detection while dry notes may continue.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-reverb-retorno.mjs <experiment-directory>");
const module=await WebAssembly.compile(await readFile(join(dir,"retorno.wasm"))),rate=44100,q=88,bin=rate/10,threshold=10**(-84/20);
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
async function instrumentationAudio(m){const {exports:e}=await WebAssembly.instantiate(m,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,105,1,80,0,0,0),1);assert.equal(e.sim_fm_sends(0,0,0,70),1);for(let i=0;i<250;i++)e.sim_render(q);[8,12,15].forEach(k=>e.sim_key(k,1));const pcm=new Float32Array(800*q*2);for(let n=0;n<800;n++){if(n===250)[8,12,15].forEach(k=>e.sim_key(k,0));e.sim_render(q);const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);for(let i=0;i<q;i++){pcm[2*(n*q+i)]=l[i];pcm[2*(n*q+i)+1]=r[i];}}return pcm;}
let instrumentationBitIdentical=null;if(process.argv[3]){const reference=await WebAssembly.compile(await readFile(process.argv[3])),a=await instrumentationAudio(reference),b=await instrumentationAudio(module);instrumentationBitIdentical=Buffer.from(a.buffer).equals(Buffer.from(b.buffer));assert(instrumentationBitIdentical,"meter changed rendered output");}
async function trial(size,damp,held){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();
 assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,105,1,80,0,0,0),1);e.sim_experimental_reverb_parameters(size,damp,0);assert.equal(e.sim_fm_sends(0,0,0,70),1);for(let i=0;i<250;i++)e.sim_render(q);
 [8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<250;i++)e.sim_render(q);assert.equal(e.sim_fm_sends(0,0,0,0),1);if(!held)[8,12,15].forEach(k=>e.sim_key(k,0));
 const bins=Array.from({length:120},()=>({mixPeak:0,wetPeak:0})),snapshots=[];let frame=0;
 while(frame<12*rate){const n=Math.min(q,12*rate-frame,bin-(frame%bin));e.sim_render(n);const l=new Float32Array(e.memory.buffer,e.sim_out_l(),n),r=new Float32Array(e.memory.buffer,e.sim_out_r(),n);const x=bins[Math.floor(frame/bin)];for(let i=0;i<n;i++)x.mixPeak=Math.max(x.mixPeak,Math.abs(l[i]),Math.abs(r[i]));x.wetPeak=Math.max(x.wetPeak,e.sim_experimental_reverb_peak()/32768);frame+=n;
  if(frame%rate===0){const s=new Uint8Array(e.memory.buffer,e.sim_debug_snapshot(),31);snapshots.push({seconds:frame/rate,voices:Array.from(s.slice(7,10)),gated:Array.from(s.slice(10,13)),activeFrames:e.sim_experimental_reverb_active()});}
 }
 function detect(field){let run=0;for(let i=0;i<bins.length;i++){run=bins[i][field]<threshold?run+1:0;if(i>=9&&run>=5)return (i+1)/10;}return null;}
 return {size,damp,held,mixTriggerSeconds:detect("mixPeak"),wetTriggerSeconds:detect("wetPeak"),snapshots,bins:bins.map((b,i)=>({startSeconds:i/10,mixPeakDbfs:db(b.mixPeak),wetPeakPreMasterDbQ15:db(b.wetPeak)}))};
}
const cases=[];for(const [size,damp] of [[32,100],[80,100],[127,0]])for(const held of [false,true])cases.push(await trial(size,damp,held));
const report={scope:"Three Strings 1 notes, reverb send removed after ~0.5s, notes released or held for 12s. Mix peak is float output; wet meter is Q15 pre-master over each 256-frame audio block and may span adjacent 100ms bins. Hypothetical detector requires peak below -84 dBFS or dB Q15 for 0.5s after at least 1s; this is not a calibrated physical threshold or implemented detector.",instrumentationBitIdentical,cases};
await writeFile(join(dir,"resultados.json"),JSON.stringify(report,null,2)+"\n");console.log(`Compared wet and mixed output for ${cases.length} cases: ${dir}`);
