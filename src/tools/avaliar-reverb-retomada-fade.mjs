// SPDX-License-Identifier: GPL-3.0-only
// Trigger a new chord near the experimental reverb timeout fade.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-reverb-retomada-fade.mjs <experiment-directory>");
const q=256,rate=44100,names=[24,4],modules=Object.fromEntries(await Promise.all(names.map(async n=>[n,await WebAssembly.compile(await readFile(join(dir,`timeout-${n}.wasm`)))])));
function wav(a){const b=Buffer.alloc(44+2*a.length);b.write("RIFF",0);b.writeUInt32LE(36+2*a.length,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(2*a.length,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function trial(module,size,damp,restartAt){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(88);e.sim_fm_layers_begin();assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,31,1,80,0,0,0),1);
 e.sim_experimental_reverb_parameters(size,damp,0);assert.equal(e.sim_fm_sends(0,0,0,70),1);for(let i=0;i<250;i++)e.sim_render(88);[8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<100;i++)e.sim_render(88);[8,12,15].forEach(k=>e.sim_key(k,0));for(let i=0;i<150;i++)e.sim_render(88);assert.equal(e.sim_fm_sends(0,0,0,0),1);
 const trigger=Math.ceil(restartAt*rate/q)*q,frames=trigger+rate*2,pcm=new Float32Array(frames*2);let activeBefore;
 for(let f=0;f<frames;f+=q){let n=Math.min(q,frames-f);if(f===trigger){activeBefore=e.sim_experimental_reverb_active();assert.equal(e.sim_fm_sends(0,0,0,70),1);[10,14,17].forEach(k=>e.sim_key(k,1));}if(f===trigger+Math.ceil(rate*.3/q)*q)[10,14,17].forEach(k=>e.sim_key(k,0));e.sim_render(n);let l=new Float32Array(e.memory.buffer,e.sim_out_l(),n),r=new Float32Array(e.memory.buffer,e.sim_out_r(),n);for(let i=0;i<n;i++){pcm[2*(f+i)]=l[i];pcm[2*(f+i)+1]=r[i];}}
 return {pcm,trigger,activeBefore};
}
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
function metrics(a,b,trigger){let sq=0,pk=0,stepA=0,stepB=0,start=Math.max(1,trigger-Math.floor(.05*rate)),end=Math.min(a.length/2,trigger+Math.floor(.1*rate)),count=0;for(let i=start;i<end;i++)for(let ch=0;ch<2;ch++){const j=i*2+ch,d=a[j]-b[j];sq+=d*d;pk=Math.max(pk,Math.abs(d));stepA=Math.max(stepA,Math.abs(a[j]-a[j-2]));stepB=Math.max(stepB,Math.abs(b[j]-b[j-2]));count++;}return {differenceRmsDbfs:db(Math.sqrt(sq/count)),differencePeakDbfs:db(pk),referenceMaxStepDbfs:db(stepA),candidateMaxStepDbfs:db(stepB)};}
await mkdir(join(dir,"audio-fade"),{recursive:true});const cases=[];
for(const [size,damp] of [[80,100],[127,0]])for(const t of [3.70,3.80,3.84,3.90]){
 const a=await trial(modules[24],size,damp,t),b=await trial(modules[4],size,damp,t);assert.equal(a.trigger,b.trigger);
 cases.push({size,damp,requestedSeconds:t,actualSeconds:Number((a.trigger/rate).toFixed(3)),candidateActiveFramesBefore:b.activeBefore,metrics:metrics(a.pcm,b.pcm,a.trigger)});
 if(size===127&&t===3.84){const from=Math.max(0,a.trigger-Math.floor(.5*rate))*2,end=Math.min(a.pcm.length,(a.trigger+Math.floor(1.5*rate))*2),x=a.pcm.subarray(from,end),y=b.pcm.subarray(from,end),gap=Math.round(rate*.4)*2,cmp=new Float32Array(x.length+y.length+gap);cmp.set(x);cmp.set(y,x.length+gap);await writeFile(join(dir,"audio-fade","127-0-retomada-3_84.wav"),wav(cmp));}
}
const report={scope:"New chord at four times around 4-second timeout, 100ms fade, full-rate reverb. Sample-step and digital differences are not listening tests or proof of clicks. WASM only.",cases};await writeFile(join(dir,"resultados-retomada-fade.json"),JSON.stringify(report,null,2)+"\n");console.log(`Compared ${cases.length} restart-during-fade scenarios: ${dir}`);
