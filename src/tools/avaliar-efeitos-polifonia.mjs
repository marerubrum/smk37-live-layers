// SPDX-License-Identifier: GPL-3.0-only
// Effect sends: listening and host-only performance comparisons.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
const [input,out]=process.argv.slice(2);assert(input&&out,"usage: node tools/avaliar-efeitos-polifonia.mjs <release150-wasm> <output-directory>");
const module=await WebAssembly.compile(await readFile(input)),rate=44100,q=88,names=["seco","chorus","delay","reverb","todos"];
const sends={seco:[0,0,0],chorus:[70,0,0],delay:[0,35,0],reverb:[0,0,35],todos:[70,35,35]};
function wav(a){let b=Buffer.alloc(44+2*a.length);b.write("RIFF",0);b.writeUInt32LE(36+2*a.length,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(2*a.length,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function boot(effect){const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();e.sim_policy_priority(0);assert.equal(e.sim_fm_layer(2,105,1,80,0,0,0),1);assert.equal(e.sim_fm_chorus(40,50,80),1);for(let p=0;p<3;p++)assert.equal(e.sim_fm_sends(p,...sends[effect]),1);for(let i=0;i<250;i++)e.sim_render(q);return e;}
async function sound(effect,pedal){const e=await boot(effect),pcm=new Float32Array(1200*q*2),snapshots=[];
 for(let n=0;n<1200;n++){
  if(n===0)[8,12,15].forEach(k=>e.sim_key(k,1));if(n===100&&pedal)e.sim_pedal(1000);if(n===150)[8,12,15].forEach(k=>e.sim_key(k,0));
  if(n===225)[10,14,17].forEach(k=>e.sim_key(k,1));if(n===375)[10,14,17].forEach(k=>e.sim_key(k,0));if(n===500)e.sim_pedal(0);e.sim_render(q);
  const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);for(let i=0;i<q;i++){let j=2*(n*q+i);pcm[j]=l[i];pcm[j+1]=r[i];}if([125,200,275,425,600].includes(n))snapshots.push(e.sim_voices());
 }return {pcm,snapshots};}
async function benchmark(effect){const e=await boot(effect);e.sim_pedal(1000);for(let i=0;i<75;i++)e.sim_render(q);for(let k of [8,12,15])e.sim_key(k,1);for(let i=0;i<250;i++)e.sim_render(q);let initial=e.sim_voices(),start=performance.now();for(let i=0;i<2000;i++){if(i>0&&i%400===0)for(let k of [8,12,15])e.sim_key(k,0);if(i>0&&i%400===15)for(let k of [8,12,15])e.sim_key(k,1);e.sim_render(q);}return {hostMs:performance.now()-start,initialVoices:initial};}
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;
await mkdir(out,{recursive:true});const report={scope:"Release 150/30 prototype, three FM6 layers, eight shared voices; global returns unchanged and specified equal sends. WASM/Node host times do not measure device CPU or latency.",sends,order:names,comparisonGapMs:400,scenarios:{}};
for(const pedal of [false,true]){const label=pedal?"pedal":"sem-pedal",runs={};report.scenarios[label]={};
 for(const n of names){runs[n]=await sound(n,pedal);await writeFile(join(out,`${label}-${n}.wav`),wav(runs[n].pcm));}
 const silence=Math.round(rate*.4)*2,len=runs.seco.pcm.length,cmp=new Float32Array(len*names.length+silence*(names.length-1));let pos=0;
 for(const n of names){cmp.set(runs[n].pcm,pos);pos+=len+silence;let sq=0,peak=0;for(let i=0;i<len;i++){const d=runs[n].pcm[i]-runs.seco.pcm[i];sq+=d*d;peak=Math.max(peak,Math.abs(d));}if(n!=="seco")assert(peak>0,`${n} must change output`);report.scenarios[label][n]={gatedSnapshots:runs[n].snapshots,differenceVsDryRmsDbfs:db(Math.sqrt(sq/len)),differenceVsDryPeakDbfs:db(peak)};}
 await writeFile(join(out,`${label}-comparacao.wav`),wav(cmp));
}
const timings=Object.fromEntries(names.map(n=>[n,[]]));for(const n of names)await benchmark(n);for(let i=0;i<8;i++)for(const n of i%2?[...names].reverse():names)timings[n].push(await benchmark(n));report.hostBenchmark={simulatedMs:2000*q*1000/rate,timings};
await writeFile(join(out,"resultados.json"),JSON.stringify(report,null,2)+"\n");console.log(`Saved effect comparisons to ${out}`);
