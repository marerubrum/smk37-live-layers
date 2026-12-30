// SPDX-License-Identifier: GPL-3.0-only
// Compare adaptive reverb gain ramps after a quiet stop; WASM only.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
const [root,out]=process.argv.slice(2);assert(root&&out,"usage: node tools/avaliar-reverb-fades.mjs <experiments-root> <output-dir>");
const specs=[{name:"original",dir:"reverb-adaptativo-01",file:"original.wasm",step:0},{name:"93ms",dir:"reverb-adaptativo-01",file:"adaptativo.wasm",step:8},{name:"23ms",dir:"reverb-fade-step32-01",file:"adaptativo.wasm",step:32},{name:"12ms",dir:"reverb-fade-step64-01",file:"adaptativo.wasm",step:64},{name:"6ms",dir:"reverb-fade-step128-01",file:"adaptativo.wasm",step:128}],rate=44100,q=88,bin=rate/10;
const modules=Object.fromEntries(await Promise.all(specs.map(async s=>[s.name,await WebAssembly.compile(await readFile(join(root,s.dir,s.file)))])));
function wav(a){const b=Buffer.alloc(44+2*a.length);b.write("RIFF",0);b.writeUInt32LE(36+2*a.length,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(2*a.length,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function trial(module,adaptive,change,addNote){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,105,1,80,0,0,0),1);e.sim_experimental_reverb_parameters(80,100,0);assert.equal(e.sim_fm_sends(0,0,0,70),1);for(let i=0;i<250;i++)e.sim_render(q);
 [8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<250;i++)e.sim_render(q);assert.equal(e.sim_fm_sends(0,0,0,0),1);
 const frames=7*rate,pcm=new Float32Array(frames*2),restart=5*rate,changeAt=4.5*rate,offAt=5.3*rate;let frame=0,stopAt=null,gainFirst=null,gainFull=null;
 while(frame<frames){if(frame===changeAt&&change)e.sim_experimental_reverb_parameters(127,0,0);if(frame===restart){assert.equal(e.sim_fm_sends(0,0,0,70),1);if(addNote)e.sim_key(17,1);}if(frame===offAt&&addNote)e.sim_key(17,0);
  const edges=[frames,(Math.floor(frame/bin)+1)*bin,changeAt,restart,offAt].filter(x=>x>frame),n=Math.min(q,...edges.map(x=>x-frame));e.sim_render(n);const l=new Float32Array(e.memory.buffer,e.sim_out_l(),n),r=new Float32Array(e.memory.buffer,e.sim_out_r(),n);for(let i=0;i<n;i++){pcm[2*(frame+i)]=l[i];pcm[2*(frame+i)+1]=r[i];}frame+=n;
  if(frame<restart&&stopAt===null&&e.sim_experimental_reverb_stops()>0)stopAt=frame/rate;
  if(adaptive&&frame>restart&&gainFull===null){const gain=e.sim_experimental_reverb_gain();if(gain>0&&gainFirst===null)gainFirst=frame/rate;if(gain===32768)gainFull=frame/rate;}
 }
 if(adaptive){assert.notEqual(stopAt,null);assert.notEqual(gainFull,null);}return {pcm,stopAt,gainFirst,gainFull};
}
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
function metrics(a,b,start,end){let sq=0,peak=0,sa=0,sb=0,n=0;for(let f=Math.max(1,Math.floor(start*rate));f<Math.floor(end*rate);f++)for(let ch=0;ch<2;ch++){let j=2*f+ch,d=a[j]-b[j];sq+=d*d;peak=Math.max(peak,Math.abs(d));sa=Math.max(sa,Math.abs(a[j]-a[j-2]));sb=Math.max(sb,Math.abs(b[j]-b[j-2]));n++;}return {rmsDifferenceDbfs:db(Math.sqrt(sq/n)),peakDifferenceDbfs:db(peak),referenceMaxStepDbfs:db(sa),candidateMaxStepDbfs:db(sb)};}
await mkdir(out,{recursive:true});const cases=[];
for(const change of [false,true])for(const addNote of [false,true]){
 const runs={};for(const s of specs)runs[s.name]=await trial(modules[s.name],s.step!==0,change,addNote);
 for(const s of specs.slice(1))cases.push({variant:s.name,step:s.step,nominalFadeMs:32768/s.step*1000/rate,change,addNote,stopAt:runs[s.name].stopAt,gainFirst:runs[s.name].gainFirst,gainFull:runs[s.name].gainFull,first100ms:metrics(runs.original.pcm,runs[s.name].pcm,5,5.1),firstSecond:metrics(runs.original.pcm,runs[s.name].pcm,5,6)});
 if(change&&!addNote){const gap=Math.round(rate*.4)*2,segments=specs.map(s=>runs[s.name].pcm.subarray(Math.floor(4.5*rate)*2,Math.floor(6.5*rate)*2)),cmp=new Float32Array(segments.reduce((a,b)=>a+b.length,0)+gap*(segments.length-1));let pos=0;for(const x of segments){cmp.set(x,pos);pos+=x.length+gap;}await writeFile(join(out,"comparacao-fades.wav"),wav(cmp));}
}
const report={scope:"Full-rate adaptive reverb; 80/100, three held dry Strings notes, send off 5 seconds then restored; optional parameter change before restart and optional new note. Fade steps change both fade-out and fade-in. Sample steps are not click or audibility proof. WASM only.",order:specs.map(s=>s.name),comparisonGapMs:400,cases};
await writeFile(join(out,"resultados.json"),JSON.stringify(report,null,2)+"\n");console.log(`Compared ${cases.length} reverb fade cases: ${out}`);
