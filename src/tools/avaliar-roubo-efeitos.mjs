// SPDX-License-Identifier: GPL-3.0-only
// Effects on a layer in a voice-stealing scenario; offline simulation only.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const dir = process.argv[2]; assert(dir, "usage: node tools/avaliar-roubo-efeitos.mjs <experiment-directory>");
const rate=44100, q=88, names=["mais-antiga","menor-pico","pico-ponderado"];
const bins=Object.fromEntries(await Promise.all(names.map(async n=>[n,await readFile(join(dir,`${n}.wasm`))])));
const db=x=>x>0 ? Number((20*Math.log10(x)).toFixed(2)) : null;
function wav(pcm) {
  const b=Buffer.alloc(44+pcm.length*2); b.write("RIFF",0); b.writeUInt32LE(36+pcm.length*2,4); b.write("WAVEfmt ",8);
  b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(2,22); b.writeUInt32LE(rate,24); b.writeUInt32LE(rate*4,28);
  b.writeUInt16LE(4,32); b.writeUInt16LE(16,34); b.write("data",36); b.writeUInt32LE(pcm.length*2,40);
  let clipped=0; for(let i=0;i<pcm.length;i++){if(Math.abs(pcm[i])>=1)clipped++; b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(pcm[i]*32767))),44+2*i);}
  return {b,clipped};
}
async function run(bytes, sends) {
  const {instance}=await WebAssembly.instantiate(bytes,{}), e=instance.exports;
  assert.equal(e.sim_init(rate),0); e.sim_splash_set(0);
  const silent=n=>{for(let i=0;i<n;i++)e.sim_render(q)};
  silent(250); e.sim_fm_layers_begin(); e.sim_policy_priority(0);
  for(let p=0;p<2;p++){assert.equal(e.sim_fm_layer(p,31,1,p?25:80,0,0,0),1); assert.equal(e.sim_fm_sends(p,0,0,sends[p]),1);}
  silent(250); assert.equal(e.sim_ui(22),8); e.sim_velocity(100);
  const pcm=new Float32Array(1100*q*2); let before,after;
  const snap=()=>[0,1].map(p=>[55,56,57,58,59].map(n=>e.sim_probe_part_note(p,n)));
  for(let block=0;block<1100;block++){
    if(block===0)e.sim_key(7,1); if(block===5)e.sim_key(7,0);
    if(block===10)e.sim_key(8,1); if(block===15)e.sim_key(8,0);
    if(block===20)e.sim_key(9,1); if(block===25)e.sim_key(10,1);
    if(block===30){before=snap();assert.deepEqual(before,[[1,1,1,1,0],[1,1,1,1,0]]);e.sim_key(11,1);}
    e.sim_render(q); if(block===35)after=snap();
    const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);
    for(let i=0;i<q;i++){const j=2*(block*q+i);pcm[j]=l[i];pcm[j+1]=r[i];}
  }
  assert.equal(after.flat().reduce((a,b)=>a+b,0),8); assert.equal(after[0][4]+after[1][4],2);
  return {before,after,pcm};
}
function difference(a,b){let sq=0,peak=0;for(let i=0;i<a.length;i++){const d=a[i]-b[i];sq+=d*d;peak=Math.max(peak,Math.abs(d));}return {rmsDbfs:db(Math.sqrt(sq/a.length)),peakDbfs:db(peak)};}
await mkdir(join(dir,"audio-fx"),{recursive:true});
const cases={seco:[0,0],reverb_camada_baixa:[0,127],reverb_camada_alta:[127,0]}, all={}, report={scope:"Release 150/30 must be built with -Release150. Piano 2, volumes 80/25, 8 voices, synth WASM; reverb send per layer as specified, shared output, not device CPU or a hearing test.",cases:{}};
for(const [label,sends] of Object.entries(cases)){
  all[label]={}; report.cases[label]={sends,variants:{}};
  for(const n of names){const v=await run(bins[n],sends);all[label][n]=v;const audio=wav(v.pcm);await writeFile(join(dir,"audio-fx",`${label}-${n}.wav`),audio.b); report.cases[label].variants[n]={before:v.before,after:v.after,clippedSamples:audio.clipped};}
  const gap=Math.round(rate*.4)*2,len=all[label][names[0]].pcm.length,cmp=new Float32Array(len*names.length+gap*2);let pos=0;
  for(const n of names){cmp.set(all[label][n].pcm,pos);pos+=len+gap;} const audio=wav(cmp);assert.equal(audio.clipped,0);await writeFile(join(dir,"audio-fx",`${label}-comparacao.wav`),audio.b);
  report.cases[label].differenceWeightedVsOldest=difference(all[label]["pico-ponderado"].pcm,all[label]["mais-antiga"].pcm);
}
for(const label of ["reverb_camada_baixa","reverb_camada_alta"]){
  for(const n of names){assert.deepEqual(all[label][n].after,all.seco[n].after);report.cases[label].variants[n].effectDifferenceVsDry=difference(all[label][n].pcm,all.seco[n].pcm);assert.notEqual(report.cases[label].variants[n].effectDifferenceVsDry.rmsDbfs,null,"effect must change the signal");}
}
await writeFile(join(dir,"resultados-efeitos.json"),JSON.stringify(report,null,2)+"\n"); console.log(`Saved effect comparisons to ${dir}`);
