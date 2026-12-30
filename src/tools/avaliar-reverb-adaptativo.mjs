// SPDX-License-Identifier: GPL-3.0-only
// Full-rate adaptive reverb prototype: transitions, output and host timing.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-reverb-adaptativo.mjs <experiment-directory>");
const q=88,rate=44100,bin=rate/10,names=["original","adaptativo"],modules=Object.fromEntries(await Promise.all(names.map(async n=>[n,await WebAssembly.compile(await readFile(join(dir,`${n}.wasm`)))])));
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
function wav(a){const b=Buffer.alloc(44+2*a.length);b.write("RIFF",0);b.writeUInt32LE(36+2*a.length,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(2*a.length,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function setup(module,size,damp,send){const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,105,1,80,0,0,0),1);e.sim_experimental_reverb_parameters(size,damp,0);assert.equal(e.sim_fm_sends(0,0,0,send),1);for(let i=0;i<250;i++)e.sim_render(q);return e;}
async function continuous(module,send){const e=await setup(module,80,100,send),pcm=new Float32Array(1000*q*2);[8,12,15].forEach(k=>e.sim_key(k,1));for(let n=0;n<1000;n++){e.sim_render(q);const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);for(let i=0;i<q;i++){pcm[2*(n*q+i)]=l[i];pcm[2*(n*q+i)+1]=r[i];}}return pcm;}
for(const send of [0,70]){const a=await continuous(modules.original,send),b=await continuous(modules.adaptativo,send);assert(Buffer.from(a.buffer).equals(Buffer.from(b.buffer)),`continuous output differs with send ${send}`);}
async function trial(module,size,damp,held,change){
 const e=await setup(module,size,damp,70);[8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<250;i++)e.sim_render(q);assert.equal(e.sim_fm_sends(0,0,0,0),1);if(!held)[8,12,15].forEach(k=>e.sim_key(k,0));
 const pcm=new Float32Array(8*rate*2);let frame=0,stoppedAt=null,resumeGain=null,activeAfterRestart=null,gatedBefore=null;
 while(frame<8*rate){if(frame===4.5*rate&&change)e.sim_experimental_reverb_parameters(127,0,0);if(frame===5*rate){const s=new Uint8Array(e.memory.buffer,e.sim_debug_snapshot(),31);gatedBefore=Array.from(s.slice(10,13));assert.equal(e.sim_fm_sends(0,0,0,70),1);e.sim_key(17,1);}if(frame===5.3*rate)e.sim_key(17,0);
  const edges=[8*rate,(Math.floor(frame/bin)+1)*bin,4.5*rate,5*rate,5.3*rate].filter(x=>x>frame),n=Math.min(q,...edges.map(x=>x-frame));e.sim_render(n);const l=new Float32Array(e.memory.buffer,e.sim_out_l(),n),r=new Float32Array(e.memory.buffer,e.sim_out_r(),n);for(let i=0;i<n;i++){pcm[2*(frame+i)]=l[i];pcm[2*(frame+i)+1]=r[i];}frame+=n;
  if(frame<5*rate&&stoppedAt===null&&e.sim_experimental_reverb_stops()>0)stoppedAt=frame/rate;
  if(frame===5*rate+bin){resumeGain=e.sim_experimental_reverb_gain();activeAfterRestart=e.sim_experimental_reverb_active()>0;}
 }
 if(held)assert.equal(gatedBefore[0],3,"three dry notes must remain gated");assert(activeAfterRestart,"reverb must be active after new input");return {pcm,stoppedAt,resumeGain,gatedBefore};
}
function difference(a,b,start,end){let sq=0,peak=0,n=0;for(let i=start*rate*2;i<end*rate*2;i++){const d=a[i]-b[i];sq+=d*d;peak=Math.max(peak,Math.abs(d));n++;}return {rmsDbfs:db(Math.sqrt(sq/n)),peakDbfs:db(peak)};}
await mkdir(join(dir,"audio"),{recursive:true});const cases=[];
for(const [size,damp] of [[32,100],[80,100],[127,0]])for(const held of [false,true])for(const change of [false,true]){
 const a=await trial(modules.original,size,damp,held,change),b=await trial(modules.adaptativo,size,damp,held,change);assert.deepEqual(a.gatedBefore,b.gatedBefore);
 cases.push({size,damp,held,change,stoppedAt:b.stoppedAt,resumeGain:b.resumeGain,gatedBefore:b.gatedBefore,beforeRestart:difference(a.pcm,b.pcm,0,5),afterRestart:difference(a.pcm,b.pcm,5,8)});
 if(size===80&&held&&change){const x=a.pcm.subarray(4*rate*2),y=b.pcm.subarray(4*rate*2),gap=Math.round(rate*.4)*2,cmp=new Float32Array(x.length+y.length+gap);cmp.set(x);cmp.set(y,x.length+gap);await writeFile(join(dir,"audio","80-100-mantido-mudanca.wav"),wav(cmp));}
}
async function bench(module,send){const e=await setup(module,80,100,send);e.sim_pedal(1000);for(let i=0;i<75;i++)e.sim_render(q);[8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<250;i++)e.sim_render(q);const voices=e.sim_voices(),start=performance.now();for(let i=0;i<2000;i++)e.sim_render(q);return {hostMs:performance.now()-start,voices};}
const timings={};for(const send of [0,70]){timings[send]={original:[],adaptativo:[]};for(const n of names)await bench(modules[n],send);for(let i=0;i<10;i++)for(const n of i%2?[...names].reverse():names)timings[send][n].push(await bench(modules[n],send));}
const report={scope:"Full-rate prototype measures wet return <=2 Q15 for 0.5s after 1s without send, fades out/in in 4096 samples (~93ms), freezes state when stopped. WASM only, threshold is pre-master and audibility/click safety not established. Host timings are not SMK CPU.",continuousAudioBitIdenticalForSends:[0,70],cases,timings,simulatedMs:2000*q*1000/rate};
await writeFile(join(dir,"resultados.json"),JSON.stringify(report,null,2)+"\n");console.log(`Compared ${cases.length} adaptive reverb transitions: ${dir}`);
