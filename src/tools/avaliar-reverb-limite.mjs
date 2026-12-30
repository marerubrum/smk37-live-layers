// SPDX-License-Identifier: GPL-3.0-only
// Synthetic reverb inactivity limits, fade and retrigger; WASM only.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-reverb-limite.mjs <experiment-directory>");
const rate=44100,q=256,secs=[24,2,4,8],modules=Object.fromEntries(await Promise.all(secs.map(async n=>[n,await WebAssembly.compile(await readFile(join(dir,`timeout-${n}.wasm`)))])));
function wav(a){const b=Buffer.alloc(44+2*a.length);b.write("RIFF",0);b.writeUInt32LE(36+2*a.length,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(2*a.length,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function trial(module,size,damp){const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(88);e.sim_fm_layers_begin();assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,31,1,80,0,0,0),1);e.sim_experimental_reverb_parameters(size,damp,0);assert.equal(e.sim_fm_sends(0,0,0,70),1);for(let i=0;i<250;i++)e.sim_render(88);
 [8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<100;i++)e.sim_render(88);[8,12,15].forEach(k=>e.sim_key(k,0));for(let i=0;i<150;i++)e.sim_render(88);assert.equal(e.sim_fm_sends(0,0,0,0),1);
 const frames=13*rate,pcm=new Float32Array(frames*2),restartFrame=Math.ceil(10*rate/q)*q;let idleFrame=null;
 for(let frame=0;frame<frames;frame+=q){const n=Math.min(q,frames-frame);if(frame===restartFrame){assert.equal(e.sim_fm_sends(0,0,0,70),1);[10,14,17].forEach(k=>e.sim_key(k,1));}if(frame===restartFrame+Math.ceil(rate*.3/q)*q)[10,14,17].forEach(k=>e.sim_key(k,0));e.sim_render(n);if(frame<restartFrame&&idleFrame===null&&e.sim_experimental_reverb_active()===0)idleFrame=frame+n;
  const l=new Float32Array(e.memory.buffer,e.sim_out_l(),n),r=new Float32Array(e.memory.buffer,e.sim_out_r(),n);for(let i=0;i<n;i++){pcm[2*(frame+i)]=l[i];pcm[2*(frame+i)+1]=r[i];}}
 return {pcm,idleSeconds:idleFrame===null?null:Number((idleFrame/rate).toFixed(3)),restartSeconds:restartFrame/rate};}
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
function difference(a,b,start,end){let sq=0,peak=0,n=0;for(let i=Math.floor(start*rate)*2;i<Math.min(a.length,Math.floor(end*rate)*2);i++){const d=a[i]-b[i];sq+=d*d;peak=Math.max(peak,Math.abs(d));n++;}return {rmsDbfs:db(Math.sqrt(sq/n)),peakDbfs:db(peak)};}
await mkdir(join(dir,"audio"),{recursive:true});const cases=[];
for(const [size,damp] of [[32,100],[80,100],[127,0]]){const runs={};for(const s of secs)runs[s]=await trial(modules[s],size,damp);
 for(const s of secs.slice(1))cases.push({size,damp,limitSeconds:s,idleSeconds:runs[s].idleSeconds,beforeRestart:difference(runs[24].pcm,runs[s].pcm,0,10),afterRestart:difference(runs[24].pcm,runs[s].pcm,10,13)});
 if(size===80||size===127){const gap=Math.round(rate*.4)*2,a=runs[24].pcm,b=runs[4].pcm,cmp=new Float32Array(a.length+b.length+gap);cmp.set(a);cmp.set(b,a.length+gap);await writeFile(join(dir,"audio",`${size}-${damp}-comparacao-4s.wav`),wav(cmp));}
}
const report={scope:"Reverb inactivity timeout 2/4/8 seconds with final 100 ms fade vs original 24 seconds, single FM6 triad, send disabled after note release and new chord 10 seconds later. Frozen reverb state is not cleared. Offline tests do not validate clicks, new input during fade, device CPU or audibility.",cases};
await writeFile(join(dir,"resultados.json"),JSON.stringify(report,null,2)+"\n");console.log(`Compared ${cases.length} timeout scenarios: ${dir}`);
