// SPDX-License-Identifier: GPL-3.0-only
// Offline stop/restart probe using a wet-return meter while dry notes remain held.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-reverb-retorno-detector.mjs <experiment-directory>");
const module=await WebAssembly.compile(await readFile(join(dir,"retorno.wasm"))),rate=44100,q=88,bin=rate/10,threshold=10**(-84/20);
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
function wav(a){const b=Buffer.alloc(44+2*a.length);b.write("RIFF",0);b.writeUInt32LE(36+2*a.length,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(2*a.length,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function trial(size,damp,pre,change,stop){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,105,1,80,0,0,0),1);
 e.sim_experimental_reverb_parameters(size,damp,pre);assert.equal(e.sim_fm_sends(0,0,0,70),1);for(let i=0;i<250;i++)e.sim_render(q);[8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<250;i++)e.sim_render(q);assert.equal(e.sim_fm_sends(0,0,0,0),1);
 const frames=8*rate,restart=5*rate,changeAt=4.5*rate,offAt=5.3*rate,pcm=new Float32Array(frames*2);let frame=0,wetPeak=0,quiet=0,stoppedAt=null,reactivated=null,gatesBefore=null;
 while(frame<frames){
  if(frame===changeAt&&change)e.sim_experimental_reverb_parameters(127,0,pre);
  if(frame===restart){const s=new Uint8Array(e.memory.buffer,e.sim_debug_snapshot(),31);gatesBefore=Array.from(s.slice(10,13));assert.equal(e.sim_fm_sends(0,0,0,70),1);e.sim_key(17,1);}
  if(frame===offAt)e.sim_key(17,0);
  const edges=[frames,(Math.floor(frame/bin)+1)*bin,changeAt,restart,offAt].filter(x=>x>frame),n=Math.min(q,...edges.map(x=>x-frame));e.sim_render(n);
  const l=new Float32Array(e.memory.buffer,e.sim_out_l(),n),r=new Float32Array(e.memory.buffer,e.sim_out_r(),n);for(let i=0;i<n;i++){pcm[2*(frame+i)]=l[i];pcm[2*(frame+i)+1]=r[i];}
  if(frame<restart)wetPeak=Math.max(wetPeak,e.sim_experimental_reverb_peak()/32768);frame+=n;
  if(frame<restart&&frame%bin===0){quiet=wetPeak<threshold?quiet+1:0;wetPeak=0;if(stop&&stoppedAt===null&&frame>=rate&&quiet>=5&&e.sim_experimental_reverb_active()>0){e.sim_experimental_reverb_stop();stoppedAt=frame/rate;}}
  if(frame===restart+bin&&stoppedAt!==null){reactivated=e.sim_experimental_reverb_active()>0;assert(reactivated);}
 }
 assert.equal(gatesBefore[0],3,"the dry chord must still have its three gates");return {pcm,stoppedAt,reactivated,gatesBefore};
}
function difference(a,b,start,end){let sq=0,peak=0,n=0;for(let i=start*rate*2;i<end*rate*2;i++){const d=a[i]-b[i];sq+=d*d;peak=Math.max(peak,Math.abs(d));n++;}return {rmsDbfs:db(Math.sqrt(sq/n)),peakDbfs:db(peak)};}
await mkdir(join(dir,"audio"),{recursive:true});const cases=[];
for(const [size,damp] of [[32,100],[80,100],[127,0]])for(const pre of [0,127])for(const change of [false,true]){
 const a=await trial(size,damp,pre,change,false),b=await trial(size,damp,pre,change,true);assert.deepEqual(a.gatesBefore,b.gatesBefore);
 cases.push({size,damp,pre,change,stoppedAt:b.stoppedAt,reactivated:b.reactivated,gatesBefore:b.gatesBefore,beforeRestart:difference(a.pcm,b.pcm,0,5),afterRestart:difference(a.pcm,b.pcm,5,8)});
 if(size===80&&pre===0&&change){const from=4*rate*2,end=8*rate*2,x=a.pcm.subarray(from,end),y=b.pcm.subarray(from,end),gap=Math.round(rate*.4)*2,cmp=new Float32Array(x.length+y.length+gap);cmp.set(x);cmp.set(y,x.length+gap);await writeFile(join(dir,"audio","80-100-mudanca-comparacao.wav"),wav(cmp));}
}
const report={scope:"External WASM probe of wet Q15 peak every audio block, with dry Strings notes held; stop after 0.5s below -84 dB Q15 and minimum 1s without send, restart send and add a note after 5s. Frozen state, no fade. Half the cases change parameters before restart. Not a real-time implementation, physical CPU measurement or calibrated audibility threshold.",cases};
await writeFile(join(dir,"resultados-detector.json"),JSON.stringify(report,null,2)+"\n");console.log(`Compared ${cases.length} wet-return stop/restart cases: ${dir}`);
