// SPDX-License-Identifier: GPL-3.0-only
// Reverb rate and send levels: listening and host-only timing.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-reverb-taxa.mjs <experiment-directory>");
const rate=44100,q=88,levels=[0,1,35,70],divs=[1,2],modules=Object.fromEntries(await Promise.all(divs.map(async n=>[n,await WebAssembly.compile(await readFile(join(dir,`reverb-${n}.wasm`)))])));
function wav(a){let b=Buffer.alloc(44+2*a.length);b.write("RIFF",0);b.writeUInt32LE(36+2*a.length,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*4,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(2*a.length,40);for(let i=0;i<a.length;i++){assert(Math.abs(a[i])<1,"WAV would clip");b.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(a[i]*32767))),44+2*i);}return b;}
async function boot(module,level){const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();e.sim_policy_priority(0);assert.equal(e.sim_fm_layer(2,105,1,80,0,0,0),1);for(let p=0;p<3;p++)assert.equal(e.sim_fm_sends(p,0,0,level),1);for(let i=0;i<250;i++)e.sim_render(q);return e;}
async function sound(module,level,pedal){const e=await boot(module,level),pcm=new Float32Array(1500*q*2),counts=[];
 for(let n=0;n<1500;n++){if(n===0)[8,12,15].forEach(k=>e.sim_key(k,1));if(n===100&&pedal)e.sim_pedal(1000);if(n===150)[8,12,15].forEach(k=>e.sim_key(k,0));if(n===225)[10,14,17].forEach(k=>e.sim_key(k,1));if(n===375)[10,14,17].forEach(k=>e.sim_key(k,0));if(n===500)e.sim_pedal(0);e.sim_render(q);const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);for(let i=0;i<q;i++){let j=2*(n*q+i);pcm[j]=l[i];pcm[j+1]=r[i];}if([125,200,275,425,600].includes(n))counts.push(e.sim_voices());}return {pcm,counts};}
async function bench(module,level){const e=await boot(module,level);e.sim_pedal(1000);for(let i=0;i<75;i++)e.sim_render(q);[8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<250;i++)e.sim_render(q);const voices=e.sim_voices(),start=performance.now();for(let i=0;i<2000;i++){if(i>0&&i%400===0)[8,12,15].forEach(k=>e.sim_key(k,0));if(i>0&&i%400===15)[8,12,15].forEach(k=>e.sim_key(k,1));e.sim_render(q);}return {hostMs:performance.now()-start,voices};}
const db=x=>x>0?Number((20*Math.log10(x)).toFixed(2)):null;await mkdir(join(dir,"audio"),{recursive:true});
const report={scope:"Release 150/30 prototype, three FM6 layers, eight voices, reverb only, equal per-layer sends. REV_DIV 1 vs 2. Host timing is not device CPU; signal difference is not an audibility test.",levels,comparisonOrder:["taxa-original","meia-taxa"],comparisonGapMs:400,cases:[]};
for(const pedal of [false,true])for(const level of levels){const results={};for(const div of divs)results[div]=await sound(modules[div],level,pedal);
 let sq=0,peak=0;for(let i=0;i<results[1].pcm.length;i++){let d=results[1].pcm[i]-results[2].pcm[i];sq+=d*d;peak=Math.max(peak,Math.abs(d));}assert.deepEqual(results[1].counts,results[2].counts);if(level===0)assert.equal(peak,0,"dry audio should be unchanged");else assert(peak>0,"wet audio should differ");
 if(level===35||level===70){let silence=Math.round(rate*.4)*2,len=results[1].pcm.length,cmp=new Float32Array(len*2+silence);cmp.set(results[1].pcm);cmp.set(results[2].pcm,len+silence);await writeFile(join(dir,"audio",`${pedal?"pedal":"sem-pedal"}-reverb-${level}-comparacao.wav`),wav(cmp));}
 report.cases.push({pedal,level,gatedSnapshots:results[1].counts,differenceRmsDbfs:db(Math.sqrt(sq/results[1].pcm.length)),differencePeakDbfs:db(peak)});
}
report.hostBenchmark={simulatedMs:2000*q*1000/rate,timings:{}};
for(const level of levels){let runs={1:[],2:[]};for(const div of divs)await bench(modules[div],level);for(let i=0;i<10;i++)for(const div of i%2?[2,1]:divs)runs[div].push(await bench(modules[div],level));report.hostBenchmark.timings[level]=runs;}
await writeFile(join(dir,"resultados.json"),JSON.stringify(report,null,2)+"\n");console.log(`Saved reverb rate comparison to ${dir}`);
