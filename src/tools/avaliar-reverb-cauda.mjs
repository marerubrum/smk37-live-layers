// SPDX-License-Identifier: GPL-3.0-only
// Measure a reverb tail after its last send, without estimating audibility.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-reverb-cauda.mjs <experiment-directory>");
const module=await WebAssembly.compile(await readFile(join(dir,"cauda.wasm"))),rate=44100,q=256;
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
async function trial(size,damp){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(88);e.sim_fm_layers_begin();
 assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,31,1,80,0,0,0),1);e.sim_experimental_reverb_parameters(size,damp,0);assert.equal(e.sim_fm_sends(0,0,0,70),1);
 for(let i=0;i<250;i++)e.sim_render(88);[8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<100;i++)e.sim_render(88);[8,12,15].forEach(k=>e.sim_key(k,0));for(let i=0;i<150;i++)e.sim_render(88);
 const snap=new Uint8Array(e.memory.buffer,e.sim_debug_snapshot(),31);assert.equal(Array.from(snap.slice(7,10)).reduce((a,b)=>a+b,0),0,"no note voices should remain");
 assert.equal(e.sim_fm_sends(0,0,0,0),1);const seconds=26,window=Array.from({length:seconds},()=>({sumSq:0,peak:0,samples:0})),internalState=[];let firstIdleFrame=null,nextStateSecond=0;
 for(let frame=0;frame<seconds*rate;frame+=q){const n=Math.min(q,seconds*rate-frame);e.sim_render(n);const l=new Float32Array(e.memory.buffer,e.sim_out_l(),n),r=new Float32Array(e.memory.buffer,e.sim_out_r(),n);
  if(firstIdleFrame===null&&e.sim_experimental_reverb_active()===0)firstIdleFrame=frame+n;
  if(e.sim_experimental_reverb_nonzero&&frame+n>=nextStateSecond*rate){internalState.push({atSeconds:Number(((frame+n)/rate).toFixed(3)),nonzeroSamples:e.sim_experimental_reverb_nonzero(),maxAbs:e.sim_experimental_reverb_maxabs(),nonzeroScalars:e.sim_experimental_reverb_scalar_nonzero()});nextStateSecond++;}
  for(let i=0;i<n;i++){let w=window[Math.floor((frame+i)/rate)];for(const x of [l[i],r[i]]){w.sumSq+=x*x;w.peak=Math.max(w.peak,Math.abs(x));w.samples++;}}
 }
 assert.notEqual(firstIdleFrame,null,"reverb did not become idle");return {size,damp,pre:0,send:70,firstIdleSeconds:Number((firstIdleFrame/rate).toFixed(3)),internalState,windows:window.map((w,i)=>({startSeconds:i,rmsDbfs:db(Math.sqrt(w.sumSq/w.samples)),peakDbfs:db(w.peak)}))};
}
const cases=[];for(const size of [32,80,127])for(const damp of [0,100])cases.push(await trial(size,damp));
const report={scope:"One dry FM6 Piano 2 triad, held ~200 ms and released with 150 ms cap; reverb send 70 then disabled after note voices end. One-second output RMS/peak windows, no other effects. WASM only; digital levels do not prove inaudibility.",cases};
await writeFile(join(dir,"resultados.json"),JSON.stringify(report,null,2)+"\n");console.log(`Measured ${cases.length} reverb tails: ${dir}`);
