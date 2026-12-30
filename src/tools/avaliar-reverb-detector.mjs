// SPDX-License-Identifier: GPL-3.0-only
// Offline experiment: stop a quiet reverb, then change parameters and retrigger.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-reverb-detector.mjs <experiment-directory>");
const module=await WebAssembly.compile(await readFile(join(dir,"cauda.wasm"))),rate=44100,q=256,bin=rate/10,threshold=10**(-84/20);
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
function wav(a){const b=Buffer.alloc(44+a.length*2);b.write("RIFF",0);b.writeUInt32LE(36+a.length*2,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(a.length*2,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function trial(size,damp,pre,restart,change,stop){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(88);e.sim_fm_layers_begin();assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,31,1,80,0,0,0),1);
 e.sim_experimental_reverb_parameters(size,damp,pre);assert.equal(e.sim_fm_sends(0,0,0,70),1);for(let i=0;i<250;i++)e.sim_render(88);[8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<100;i++)e.sim_render(88);[8,12,15].forEach(k=>e.sim_key(k,0));for(let i=0;i<150;i++)e.sim_render(88);
 const snapshot=new Uint8Array(e.memory.buffer,e.sim_debug_snapshot(),31);assert.equal(Array.from(snapshot.slice(7,10)).reduce((a,b)=>a+b,0),0);assert.equal(e.sim_fm_sends(0,0,0,0),1);
 const frames=(restart+3)*rate,pcm=new Float32Array(frames*2),changeFrame=(restart-0.5)*rate,restartFrame=restart*rate,offFrame=restartFrame+Math.round(.3*rate);let frame=0,binPeak=0,quiet=0,stoppedAt=null,reactivated=null;
 while(frame<frames){
  if(frame===changeFrame&&change)e.sim_experimental_reverb_parameters(127,0,pre);
  if(frame===restartFrame){assert.equal(e.sim_fm_sends(0,0,0,70),1);[10,14,17].forEach(k=>e.sim_key(k,1));}
  if(frame===offFrame)[10,14,17].forEach(k=>e.sim_key(k,0));
  const edges=[frames,(Math.floor(frame/bin)+1)*bin,changeFrame,restartFrame,offFrame].filter(x=>x>frame);const n=Math.min(q,...edges.map(x=>x-frame));e.sim_render(n);
  const l=new Float32Array(e.memory.buffer,e.sim_out_l(),n),r=new Float32Array(e.memory.buffer,e.sim_out_r(),n);for(let i=0;i<n;i++){pcm[2*(frame+i)]=l[i];pcm[2*(frame+i)+1]=r[i];if(frame<restartFrame)binPeak=Math.max(binPeak,Math.abs(l[i]),Math.abs(r[i]));}
  frame+=n;
  if(frame<restartFrame&&frame%bin===0){quiet=binPeak<threshold?quiet+1:0;binPeak=0;if(stop&&stoppedAt===null&&frame>=rate&&quiet>=5&&e.sim_experimental_reverb_active()>0){e.sim_experimental_reverb_stop();stoppedAt=frame/rate;}}
  if(frame===restartFrame+bin&&stoppedAt!==null){reactivated=e.sim_experimental_reverb_active()>0;assert(reactivated,"reverb must resume when the new note feeds it");}
 }
 return {pcm,stoppedAt,reactivated};
}
function diff(a,b,start,end){let sq=0,peak=0,n=0;for(let i=start*rate*2;i<end*rate*2;i++){const d=a[i]-b[i];sq+=d*d;peak=Math.max(peak,Math.abs(d));n++;}return {rmsDbfs:db(Math.sqrt(sq/n)),peakDbfs:db(peak)};}
await mkdir(join(dir,"audio-detector"),{recursive:true});const cases=[];
for(const size of [32,80,127])for(const damp of [0,100])for(const pre of [0,127])for(const change of [false,true]){
 const restart=5,a=await trial(size,damp,pre,restart,change,false),b=await trial(size,damp,pre,restart,change,true);
 cases.push({size,damp,pre,change,stoppedAt:b.stoppedAt,reactivated:b.reactivated,beforeRestart:diff(a.pcm,b.pcm,0,restart),afterRestart:diff(a.pcm,b.pcm,restart,restart+3)});
 if(size===80&&damp===100&&pre===0&&change){const start=(restart-1)*rate*2,end=(restart+3)*rate*2,x=a.pcm.subarray(start,end),y=b.pcm.subarray(start,end),gap=Math.round(rate*.4)*2,cmp=new Float32Array(x.length+y.length+gap);cmp.set(x);cmp.set(y,x.length+gap);await writeFile(join(dir,"audio-detector","80-100-mudanca-comparacao.wav"),wav(cmp));}
}
const report={scope:"Offline WASM probe, no voices/other effects after send-off; stop when output peak stays below -84 dBFS for 0.5 seconds and at least 1 second has passed, then restart after 5 seconds. Some cases change reverb size/damping 0.5 seconds before restart. State is frozen, not cleared. No fade, no real-time detector or device timing.",cases};
await writeFile(join(dir,"resultados-detector.json"),JSON.stringify(report,null,2)+"\n");console.log(`Compared ${cases.length} adaptive stop/restart scenarios: ${dir}`);
