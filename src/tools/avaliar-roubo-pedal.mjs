// SPDX-License-Identifier: GPL-3.0-only
// Sustained versus released notes in voice-selection prototypes, offline only.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const dir=process.argv[2]; assert(dir,"usage: node tools/avaliar-roubo-pedal.mjs <release-150-experiment>");
const names=["mais-antiga","menor-pico","pico-ponderado","prioriza-tecla","repetida-primeiro"], rate=44100,q=88;
const bins=Object.fromEntries(await Promise.all(names.map(async n=>[n,await readFile(join(dir,`${n}.wasm`))])));
function wav(pcm){
  const b=Buffer.alloc(44+pcm.length*2);b.write("RIFF",0);b.writeUInt32LE(36+pcm.length*2,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);
  b.write("data",36);b.writeUInt32LE(pcm.length*2,40);let clipped=0;
  for(let i=0;i<pcm.length;i++){if(Math.abs(pcm[i])>=1)clipped++;b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(pcm[i]*32767))),44+i*2);}return {b,clipped};
}
async function trial(bytes,pedalOffBeforeNew,releaseKeys){
  const {instance}=await WebAssembly.instantiate(bytes,{}),e=instance.exports;
  assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);const wait=n=>{for(let i=0;i<n;i++)e.sim_render(q)};
  wait(250);e.sim_fm_layers_begin();e.sim_policy_priority(0);
  for(let p=0;p<2;p++)assert.equal(e.sim_fm_layer(p,31,1,p?25:80,0,0,0),1);
  wait(250);assert.equal(e.sim_ui(22),8);e.sim_velocity(100);
  const snap=()=>{let s=new Uint8Array(e.memory.buffer,e.sim_debug_snapshot(),31);return {pedal:!!s[4],gated:Array.from(s.slice(10,13)),keysHeld:Array.from(s.slice(28,31)),notes:[0,1].map(p=>[55,56,57,58,59].map(n=>e.sim_probe_part_note(p,n)))};};
  let before,after;const pcm=new Float32Array(1100*q*2);
  for(let b=0;b<1100;b++){
    if(b===0)e.sim_pedal(1000);
    if(b===10)e.sim_key(7,1);if(b===20)e.sim_key(8,1);if(b===30)e.sim_key(9,1);if(b===40)e.sim_key(10,1);
    if(b===50)for(const key of releaseKeys)e.sim_key(key,0);
    if(b===70 && pedalOffBeforeNew)e.sim_pedal(0);
    if(b===85){before=snap();assert.deepEqual(before.notes,[[1,1,1,1,0],[1,1,1,1,0]]);e.sim_key(11,1);}
    e.sim_render(q);if(b===90)after=snap();
    const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);
    for(let i=0;i<q;i++){const j=2*(b*q+i);pcm[j]=l[i];pcm[j+1]=r[i];}
  }
  assert.equal(after.notes.flat().reduce((a,b)=>a+b,0),8);assert.equal(after.notes[0][4]+after.notes[1][4],2);
  return {before,after,pcm};
}
await mkdir(join(dir,"audio-pedal"),{recursive:true});
const report={scope:"Prototype release 150/30, dry Piano 2 in layers 80/25, eight voices. Pedal held while two of four keys are physically released; two-layer fifth key forces two substitutions. Either pedal stays down or is lifted 30 ms before new key. Normal main-layer priority disabled. WASM, not device timing.",cases:{}};
for(const [label,off,releaseKeys] of [["pedal-mantido",false,[7,8]],["pedal-solto-antes",true,[7,8]],["pedal-tecla-antiga-segura",false,[8,9]]]){
  const runs={};for(const n of names){runs[n]=await trial(bins[n],off,releaseKeys);const x=wav(runs[n].pcm);assert.equal(x.clipped,0);await writeFile(join(dir,"audio-pedal",`${label}-${n}.wav`),x.b);}
  if(!off){
    assert.equal(runs[names[0]].before.pedal,true);assert.deepEqual(runs[names[0]].before.gated.slice(0,2),[4,4]);
    for(const n of names.slice(1,3)){assert.deepEqual(runs[n].after,runs[names[0]].after);assert.deepEqual(runs[n].pcm,runs[names[0]].pcm);}
  } else {assert.equal(runs[names[0]].before.pedal,false);assert.deepEqual(runs[names[0]].before.gated.slice(0,2),[2,2]);}
  if(label==="pedal-tecla-antiga-segura")assert.deepEqual(runs[names[0]].after.notes.map(row=>row[0]),[0,0],"oldest physically held note is stolen in this fixture");
  if(label==="pedal-tecla-antiga-segura")assert.deepEqual(runs["prioriza-tecla"].after.notes.map(row=>row[0]),[1,1],"prototype preserves the oldest physically held note in this fixture");
  assert.deepEqual(runs["repetida-primeiro"].after,runs["prioriza-tecla"].after,"without duplicate notes, the new prototype keeps the previous selection");
  const len=runs[names[0]].pcm.length,gap=Math.round(rate*.4)*2,cmp=new Float32Array(len*names.length+gap*(names.length-1));let pos=0;
  for(const n of names){cmp.set(runs[n].pcm,pos);pos+=len+gap;}const x=wav(cmp);assert.equal(x.clipped,0);await writeFile(join(dir,"audio-pedal",`${label}-comparacao.wav`),x.b);
  report.cases[label]=Object.fromEntries(names.map(n=>[n,{before:runs[n].before,after:runs[n].after}]));
}
await writeFile(join(dir,"resultados-pedal.json"),JSON.stringify(report,null,2)+"\n");console.log(`Saved pedal comparison to ${dir}`);
