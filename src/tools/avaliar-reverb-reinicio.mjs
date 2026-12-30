// SPDX-License-Identifier: GPL-3.0-only
// Offline probe: compare retained versus forcibly cleared reverb state on restart.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-reverb-reinicio.mjs <experiment-directory>");
const module=await WebAssembly.compile(await readFile(join(dir,"cauda.wasm"))),rate=44100,q=88;
function wav(a){const b=Buffer.alloc(44+2*a.length);b.write("RIFF",0);b.writeUInt32LE(36+2*a.length,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(2*a.length,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function trial(size,damp,clear){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();
 assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,31,1,80,0,0,0),1);e.sim_experimental_reverb_parameters(size,damp,0);assert.equal(e.sim_fm_sends(0,0,0,70),1);
 for(let i=0;i<250;i++)e.sim_render(q);[8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<100;i++)e.sim_render(q);[8,12,15].forEach(k=>e.sim_key(k,0));for(let i=0;i<150;i++)e.sim_render(q);
 assert.equal(e.sim_fm_sends(0,0,0,0),1);for(let i=0;i<Math.round(4*rate/q);i++)e.sim_render(q);
 const stateBefore={nonzero:e.sim_experimental_reverb_nonzero(),maxAbs:e.sim_experimental_reverb_maxabs(),scalars:e.sim_experimental_reverb_scalar_nonzero()};assert(stateBefore.nonzero>0);
 if(clear){e.sim_experimental_reverb_clear();assert.equal(e.sim_experimental_reverb_nonzero(),0);assert.equal(e.sim_experimental_reverb_scalar_nonzero(),0);}
 assert.equal(e.sim_fm_sends(0,0,0,70),1);[10,14,17].forEach(k=>e.sim_key(k,1));const pcm=new Float32Array(1500*q*2);
 for(let n=0;n<1500;n++){if(n===150)[10,14,17].forEach(k=>e.sim_key(k,0));e.sim_render(q);const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);for(let i=0;i<q;i++){let j=2*(n*q+i);pcm[j]=l[i];pcm[j+1]=r[i];}}
 return {stateBefore,pcm};
}
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null,cases=[];await mkdir(join(dir,"audio-reinicio"),{recursive:true});
for(const [size,damp] of [[32,100],[80,0],[80,100],[127,0]]){
 const a=await trial(size,damp,false),b=await trial(size,damp,true);assert.deepEqual(a.stateBefore,b.stateBefore);let sq=0,peak=0;
 for(let i=0;i<a.pcm.length;i++){let d=a.pcm[i]-b.pcm[i];sq+=d*d;peak=Math.max(peak,Math.abs(d));}
 if((size===80&&damp===100)||(size===127&&damp===0)){const gap=Math.round(rate*.4)*2,cmp=new Float32Array(a.pcm.length*2+gap);cmp.set(a.pcm);cmp.set(b.pcm,a.pcm.length+gap);await writeFile(join(dir,"audio-reinicio",`${size}-${damp}-comparacao.wav`),wav(cmp));}
 cases.push({size,damp,stateBefore:a.stateBefore,differenceRmsDbfs:db(Math.sqrt(sq/a.pcm.length)),differencePeakDbfs:db(peak)});
}
const report={scope:"Reverb is artificially cleared in one WASM run 4 seconds after send-off and immediately reused; original/cleared compared on a new chord. Not an implementation: clearing all memory at once is not a real-time-safe strategy.",cases};
await writeFile(join(dir,"resultados-reinicio.json"),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));
