// SPDX-License-Identifier: GPL-3.0-only
// Probe new input during or immediately after adaptive reverb fade-out.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
const [root,out]=process.argv.slice(2);assert(root&&out,"usage: node tools/avaliar-reverb-reversao-fade.mjs <experiments-root> <output-dir>");
const q=88,rate=44100,specs=[{name:"93ms",dir:"reverb-adaptativo-01",step:8},{name:"23ms",dir:"reverb-fade-step32-01",step:32},{name:"12ms",dir:"reverb-fade-step64-01",step:64},{name:"6ms",dir:"reverb-fade-step128-01",step:128}];
const original=await WebAssembly.compile(await readFile(join(root,"reverb-adaptativo-01","original.wasm"))),modules=Object.fromEntries(await Promise.all(specs.map(async s=>[s.name,await WebAssembly.compile(await readFile(join(root,s.dir,"adaptativo.wasm")))])));
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
function wav(a){const b=Buffer.alloc(44+2*a.length);b.write("RIFF",0);b.writeUInt32LE(36+2*a.length,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(2*a.length,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function trial(module,size,target,knownFrame){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,105,1,80,0,0,0),1);e.sim_experimental_reverb_parameters(size,100,0);assert.equal(e.sim_fm_sends(0,0,0,70),1);for(let i=0;i<250;i++)e.sim_render(q);
 [8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<250;i++)e.sim_render(q);assert.equal(e.sim_fm_sends(0,0,0,0),1);
 const blocks=3500,pcm=new Float32Array(blocks*q*2);let trigger=null,gainAtTrigger=null,stopsAtTrigger=null,fullAfter=null,activeAfter=null;
 for(let block=0;block<blocks;block++){
  if(trigger===null){const gain=e.sim_experimental_reverb_gain();if((knownFrame!==null&&block===knownFrame)||(knownFrame===null&&gain<32768&&gain<=target)){trigger=block;gainAtTrigger=gain;stopsAtTrigger=e.sim_experimental_reverb_stops();assert.equal(e.sim_fm_sends(0,0,0,70),1);e.sim_key(17,1);}}
  if(trigger!==null&&block===trigger+150)e.sim_key(17,0);e.sim_render(q);
  if(trigger!==null&&block>trigger&&fullAfter===null&&e.sim_experimental_reverb_gain()===32768)fullAfter=block;
  if(trigger!==null&&block===trigger+50)activeAfter=e.sim_experimental_reverb_active()>0;
  const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);for(let i=0;i<q;i++){let j=2*(block*q+i);pcm[j]=l[i];pcm[j+1]=r[i];}
 }
 assert.notEqual(trigger,null,"fade did not reach target");assert(activeAfter,"reverb did not reactivate");return {pcm,trigger,gainAtTrigger,stopsAtTrigger,fullAfter};
}
function metrics(a,b,frame){let sq=0,peak=0,sa=0,sb=0,n=0;for(let i=Math.max(1,frame-Math.floor(.05*rate));i<Math.min(a.length/2,frame+Math.floor(.15*rate));i++)for(let ch=0;ch<2;ch++){let j=2*i+ch,d=a[j]-b[j];sq+=d*d;peak=Math.max(peak,Math.abs(d));sa=Math.max(sa,Math.abs(a[j]-a[j-2]));sb=Math.max(sb,Math.abs(b[j]-b[j-2]));n++;}return {differenceRmsDbfs:db(Math.sqrt(sq/n)),differencePeakDbfs:db(peak),referenceMaxStepDbfs:db(sa),candidateMaxStepDbfs:db(sb)};}
await mkdir(out,{recursive:true});const cases=[];
for(const size of [32,80])for(const s of specs)for(const fraction of [.75,.25]){
 const b=await trial(modules[s.name],size,Math.round(32768*fraction),null),a=await trial(original,size,0,b.trigger);assert.equal(a.trigger,b.trigger);
 const triggerFrame=b.trigger*q;cases.push({size,damp:100,variant:s.name,targetFraction:fraction,triggerSeconds:triggerFrame/rate,gainAtTrigger:b.gainAtTrigger,stopsAtTrigger:b.stopsAtTrigger,fullAfterBlocks:b.fullAfter-b.trigger,metrics:metrics(a.pcm,b.pcm,triggerFrame)});
 if(size===80&&s.name==="12ms"&&fraction===.25){const from=Math.max(0,triggerFrame-Math.floor(.5*rate))*2,to=Math.min(a.pcm.length,(triggerFrame+Math.floor(1.5*rate))*2),x=a.pcm.subarray(from,to),y=b.pcm.subarray(from,to),gap=Math.round(rate*.4)*2,cmp=new Float32Array(x.length+y.length+gap);cmp.set(x);cmp.set(y,x.length+gap);await writeFile(join(out,"comparacao-12ms.wav"),wav(cmp));}
}
const report={scope:"New note and send during attempted adaptive fade-out, three held dry Strings notes. Gain probe sees whole rendered audio blocks; very short fades may already have stopped when observed. Sample-step is not a listening test or proof of clicks. WASM only.",cases};
await writeFile(join(out,"resultados.json"),JSON.stringify(report,null,2)+"\n");console.log(`Compared ${cases.length} fade-reversal cases: ${out}`);
