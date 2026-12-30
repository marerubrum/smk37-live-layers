// SPDX-License-Identifier: GPL-3.0-only
// Offline measurement of prospective reverb quiet-window detectors; no effect is stopped.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2],broad=process.argv[3]==="amplo";assert(dir,"usage: node tools/avaliar-reverb-janelas.mjs <reverb-probe-directory> [amplo]");
const module=await WebAssembly.compile(await readFile(join(dir,"cauda.wasm"))),rate=44100,q=256,binFrames=rate/10,seconds=26;
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
async function trial(size,damp,pre,patch){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(88);e.sim_fm_layers_begin();
 assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,patch,1,80,0,0,0),1);e.sim_experimental_reverb_parameters(size,damp,pre);assert.equal(e.sim_fm_sends(0,0,0,70),1);
 for(let i=0;i<250;i++)e.sim_render(88);[8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<100;i++)e.sim_render(88);[8,12,15].forEach(k=>e.sim_key(k,0));for(let i=0;i<150;i++)e.sim_render(88);
 const snap=new Uint8Array(e.memory.buffer,e.sim_debug_snapshot(),31);assert.equal(Array.from(snap.slice(7,10)).reduce((a,b)=>a+b,0),0);assert.equal(e.sim_fm_sends(0,0,0,0),1);
 const bins=Array.from({length:seconds*10},()=>({peak:0,sumSq:0,count:0}));
 for(let frame=0;frame<seconds*rate;frame+=q){const n=Math.min(q,seconds*rate-frame);e.sim_render(n);const l=new Float32Array(e.memory.buffer,e.sim_out_l(),n),r=new Float32Array(e.memory.buffer,e.sim_out_r(),n);
  for(let i=0;i<n;i++){const bin=bins[Math.floor((frame+i)/binFrames)];for(const x of [l[i],r[i]]){bin.peak=Math.max(bin.peak,Math.abs(x));bin.sumSq+=x*x;bin.count++;}}
 }
 const strategies=[];
 for(const thresholdDb of [-72,-84,-96])for(const quietSeconds of [0.5,1]){
  const threshold=10**(thresholdDb/20),needed=Math.round(quietSeconds*10),minBins=10;let run=0,triggerBin=null;
  for(let i=0;i<bins.length;i++){run=bins[i].peak<threshold?run+1:0;if(i+1>=minBins&&run>=needed){triggerBin=i+1;break;}}
  let futurePeak=0;if(triggerBin!==null)for(const bin of bins.slice(triggerBin))futurePeak=Math.max(futurePeak,bin.peak);
  strategies.push({thresholdDb,quietSeconds,minimumSeconds:1,triggerSeconds:triggerBin===null?null:triggerBin/10,futurePeakDbfs:triggerBin===null?null:db(futurePeak),futureAboveThreshold:triggerBin===null?null:futurePeak>=threshold});
 }
 return {size,damp,pre,patch,send:70,bins:bins.map((b,i)=>({startSeconds:i/10,rmsDbfs:db(Math.sqrt(b.sumSq/b.count)),peakDbfs:db(b.peak)})),strategies};
}
const cases=[];for(const size of broad?[0,16,32,64,80,96,112,127]:[32,80,127])for(const damp of broad?[0,32,64,100,127]:[0,100])for(const pre of [0,127])for(const patch of broad?[31,105]:[31])cases.push(await trial(size,damp,pre,patch));
const report={scope:"Offline analysis of 100ms stereo output peak windows after send-off; Piano 2 and optionally Strings 1 triads, release 150ms, varied size/damping and two pre-delays. Hypothetical detector requires 1s minimum and 0.5 or 1s below threshold. No audio is stopped and future peaks are measured in original render. Not audibility or device CPU.",cases};
await writeFile(join(dir,broad?"resultados-janelas-amplo.json":"resultados-janelas.json"),JSON.stringify(report,null,2)+"\n");console.log(`Analyzed ${cases.length} reverb tail windows: ${dir}`);
