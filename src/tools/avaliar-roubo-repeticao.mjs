// SPDX-License-Identifier: GPL-3.0-only
// Repeat a note under sustain before exhausting the voice pool. Offline only.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-roubo-repeticao.mjs <release-150-experiment>");
const source=process.argv[3] ?? "teclado";assert(["teclado","midi"].includes(source),"source must be teclado or midi");
const names=["mais-antiga","prioriza-tecla","repetida-primeiro"],rate=44100,q=88;
function wav(a){const b=Buffer.alloc(44+2*a.length);b.write("RIFF",0);b.writeUInt32LE(36+2*a.length,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(2*a.length,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function trial(bytes){
 const {instance}=await WebAssembly.instantiate(bytes,{}),e=instance.exports;assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);
 const wait=n=>{for(let i=0;i<n;i++)e.sim_render(q)};wait(250);e.sim_fm_layers_begin();e.sim_policy_priority(0);
 for(let p=0;p<2;p++)assert.equal(e.sim_fm_layer(p,31,1,80,0,0,0),1);wait(250);assert.equal(e.sim_ui(22),8);e.sim_velocity(100);
 const key=(k,on)=>source==="midi"?e.sim_midi(on?0x90:0x80,k+48,on?100:0):e.sim_key(k,on);
 const snap=()=>[0,1].map(p=>[55,56,57,58].map(n=>e.sim_probe_part_note(p,n)));let before,after;
 const pcm=new Float32Array(1100*q*2);
 for(let block=0;block<1100;block++){
  if(block===0){if(source==="midi")e.sim_midi(0xb0,64,127);else e.sim_pedal(1000);}
  if(block===10)key(7,1);if(block===20)key(7,0);if(block===30)key(7,1);
  if(block===40)key(8,1);if(block===50)key(8,0);if(block===60)key(9,1);
  if(block===75){before=snap();key(10,1);}e.sim_render(q);if(block===80)after=snap();
  const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);
  for(let i=0;i<q;i++){let j=2*(block*q+i);pcm[j]=l[i];pcm[j+1]=r[i];}
 }
 return {before,after,pcm};
}
const audioDir=source==="midi"?"audio-midi-repeticao":"audio-repeticao";
await mkdir(join(dir,audioDir),{recursive:true});const runs={};
for(const n of names){runs[n]=await trial(await readFile(join(dir,`${n}.wasm`)));await writeFile(join(dir,audioDir,`${n}.wav`),wav(runs[n].pcm));}
for(const n of names)assert.deepEqual(runs[n].before,[[2,1,1,0],[2,1,1,0]]);
assert.deepEqual(runs["mais-antiga"].after,[[1,1,1,1],[1,1,1,1]]);
assert.deepEqual(runs["prioriza-tecla"].after,[[2,0,1,1],[2,0,1,1]]);
assert.deepEqual(runs["repetida-primeiro"].after,[[1,1,1,1],[1,1,1,1]]);
assert.deepEqual(runs["repetida-primeiro"].pcm,runs["mais-antiga"].pcm);
const gap=Math.round(rate*.4)*2,comp=new Float32Array(runs[names[0]].pcm.length*names.length+gap*(names.length-1));let pos=0;for(const n of names){comp.set(runs[n].pcm,pos);pos+=runs[n].pcm.length+gap;}
await writeFile(join(dir,audioDir,"comparacao.wav"),wav(comp));
let sq=0,peak=0;for(let i=0;i<runs[names[0]].pcm.length;i++){let d=runs[names[0]].pcm[i]-runs[names[1]].pcm[i];sq+=d*d;peak=Math.max(peak,Math.abs(d));}
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
const result={source,scope:"Release 150/30, dry Piano 2, two equal layers, eight voices. Same key played, released and played again with pedal down, then another note sustained and a key held; one more key forces two substitutions. Probes count voices by part/note rather than individual presses. WASM only.",notes:[55,56,57,58],differenceOldestVsHeldPriorityRmsDbfs:db(Math.sqrt(sq/runs[names[0]].pcm.length)),differenceOldestVsHeldPriorityPeakDbfs:db(peak),variants:Object.fromEntries(names.map(n=>[n,{before:runs[n].before,after:runs[n].after}]))};
await writeFile(join(dir,source==="midi"?"resultados-midi-repeticao.json":"resultados-repeticao.json"),JSON.stringify(result,null,2)+"\n");console.log(JSON.stringify(result));
