// SPDX-License-Identifier: GPL-3.0-only
// Release caps across chord gaps, with an eight-voice pool; host simulation only.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
const [dir500,dir150,out,mode="sem-pedal"]=process.argv.slice(2);assert(dir500&&dir150&&out&&["sem-pedal","pedal"].includes(mode),"usage: node tools/avaliar-release-acordes.mjs <500-dir> <150-dir> <output> [pedal|sem-pedal]");
const rate=44100,q=88,gaps=[30,100,160,250,400,550],variants={500:await readFile(join(dir500,"mais-antiga.wasm")),150:await readFile(join(dir150,"mais-antiga.wasm"))};
function wav(a){const b=Buffer.alloc(44+2*a.length);b.write("RIFF",0);b.writeUInt32LE(36+2*a.length,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(2*a.length,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function trial(bytes,layers,gap,pedal){
 const {instance}=await WebAssembly.instantiate(bytes,{}),e=instance.exports;assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);
 const wait=n=>{for(let i=0;i<n;i++)e.sim_render(q)};wait(250);e.sim_fm_layers_begin();e.sim_policy_priority(0);
 if(layers===3)assert.equal(e.sim_fm_layer(2,105,1,80,0,0,0),1);wait(250);assert.equal(e.sim_ui(22),8);e.sim_velocity(100);
 const chordA=[8,12,15],chordB=[10,14,17],gapBlocks=Math.round(gap*rate/(1000*q)), second=100+gapBlocks;
 const snap=()=>{const s=new Uint8Array(e.memory.buffer,e.sim_debug_snapshot(),31);return {pedal:!!s[4],voices:Array.from(s.slice(7,10)),gated:Array.from(s.slice(10,13)),release:Array.from(s.slice(13,16)),held:Array.from(s.slice(28,31))};};
 let first,before,after;const pcm=new Float32Array(900*q*2);
 for(let block=0;block<900;block++){
  if(block===0){if(pedal!=="sem-pedal")e.sim_pedal(1000);chordA.forEach(k=>e.sim_key(k,1));}if(block===100)chordA.forEach(k=>e.sim_key(k,0));
  if(pedal==="solto-250ms"&&block===100)e.sim_pedal(0);
  if(pedal==="solto-50ms"&&block===second-Math.round(50*rate/(1000*q)))e.sim_pedal(0);
  if(block===second){before=snap();chordB.forEach(k=>e.sim_key(k,1));}
  if(block===second+100){chordB.forEach(k=>e.sim_key(k,0));if(pedal==="mantido")e.sim_pedal(0);}e.sim_render(q);
  if(block===90)first=snap();if(block===second+5)after=snap();
  const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);
  for(let i=0;i<q;i++){const j=2*(block*q+i);pcm[j]=l[i];pcm[j+1]=r[i];}
 }
 assert.equal(first.pedal,pedal!=="sem-pedal");assert.equal(before.pedal,pedal==="mantido");assert.equal(after.pedal,pedal==="mantido");return {actualGapMs:Number((gapBlocks*q*1000/rate).toFixed(2)),first,before,after,pcm};
}
await mkdir(out,{recursive:true});const report={scope:"Two dry three-note chords, held about 200 ms, 8 shared voices, FM6 layers and priority_main=0. Voice counts are occupancy, not measured CPU. WASM only.",mode,cases:[]};
const cases=mode==="pedal"?["mantido","solto-250ms","solto-50ms"].map(pedal=>({gap:250,pedal})):gaps.map(gap=>({gap,pedal:"sem-pedal"}));
for(const layers of [2,3])for(const {gap,pedal} of cases){
 const runs={};for(const v of [500,150])runs[v]=await trial(variants[v],layers,gap,pedal);
 if(mode==="sem-pedal"&&gap===160){
  const total=x=>x.reduce((a,b)=>a+b,0);
  assert.equal(total(runs[150].before.release),0);
  assert.equal(total(runs[500].before.release),layers===2?6:8);
  for(const v of [500,150]){assert.equal(total(runs[v].first.gated),layers===2?6:8);assert.equal(total(runs[v].after.gated),layers===2?6:8);}
 }
 if(mode==="pedal"){
  const total=x=>x.reduce((a,b)=>a+b,0),occupied=layers===2?6:8;
  if(pedal==="mantido"){for(const v of [500,150]){assert.equal(total(runs[v].before.gated),occupied);assert.equal(total(runs[v].before.release),0);}}
  if(pedal==="solto-250ms"){assert.equal(total(runs[500].before.release),occupied);assert.equal(total(runs[150].before.release),0);}
  if(pedal==="solto-50ms"){for(const v of [500,150])assert.equal(total(runs[v].before.release),occupied);}
 }
 if((mode==="sem-pedal"&&gap===160)||mode==="pedal"){const label=mode==="pedal"?`${layers}-camadas-${pedal}`:`${layers}-camadas`;for(const v of [500,150])await writeFile(join(out,`${label}-${v}.wav`),wav(runs[v].pcm));const silence=Math.round(rate*.4)*2,cmp=new Float32Array(runs[500].pcm.length*2+silence);cmp.set(runs[500].pcm);cmp.set(runs[150].pcm,runs[500].pcm.length+silence);await writeFile(join(out,`${label}-comparacao.wav`),wav(cmp));}
 report.cases.push({layers,pedal,requestedGapMs:gap,results:Object.fromEntries([500,150].map(v=>[v,{actualGapMs:runs[v].actualGapMs,first:runs[v].first,before:runs[v].before,after:runs[v].after}]))});
}
await writeFile(join(out,"resultados.json"),JSON.stringify(report,null,2)+"\n");console.log(`Saved ${report.cases.length} chord-gap cases to ${out}`);
