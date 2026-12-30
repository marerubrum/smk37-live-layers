// SPDX-License-Identifier: GPL-3.0-only
// Host timing after an adaptive reverb may have stopped; not device CPU.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-reverb-adaptativo-custo.mjs <experiment-directory>");
const names=["original","adaptativo"],q=88,modules=Object.fromEntries(await Promise.all(names.map(async n=>[n,await WebAssembly.compile(await readFile(join(dir,`${n}.wasm`)))])));
async function trial(module,size,damp){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(44100),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,105,1,80,0,0,0),1);
 e.sim_experimental_reverb_parameters(size,damp,0);assert.equal(e.sim_fm_sends(0,0,0,70),1);for(let i=0;i<250;i++)e.sim_render(q);[8,12,15].forEach(k=>e.sim_key(k,1));for(let i=0;i<250;i++)e.sim_render(q);assert.equal(e.sim_fm_sends(0,0,0,0),1);for(let i=0;i<2500;i++)e.sim_render(q);
 const activeBefore=e.sim_experimental_reverb_active()>0,stops=e.sim_experimental_reverb_stops(),voices=e.sim_voices();assert.equal(voices,3,"dry notes must remain gated");
 const start=performance.now();for(let i=0;i<2000;i++)e.sim_render(q);return {hostMs:performance.now()-start,voices,activeBefore,stops};
}
const median=a=>{const v=[...a].sort((a,b)=>a-b);return (v[4]+v[5])/2;},cases=[];
for(const [size,damp] of [[80,100],[127,0]]){
 for(const n of names)await trial(modules[n],size,damp);const runs={original:[],adaptativo:[]};for(let i=0;i<10;i++)for(const n of i%2?[...names].reverse():names)runs[n].push(await trial(modules[n],size,damp));
 assert(runs.original.every(x=>x.activeBefore));if(size===80)assert(runs.adaptativo.every(x=>!x.activeBefore&&x.stops>0));else assert(runs.adaptativo.every(x=>x.activeBefore&&x.stops===0));
 const paired=runs.original.map((v,i)=>runs.adaptativo[i].hostMs-v.hostMs);cases.push({size,damp,medianOriginalMs:median(runs.original.map(x=>x.hostMs)),medianAdaptiveMs:median(runs.adaptativo.map(x=>x.hostMs)),medianPairedDeltaMs:median(paired),runs});
}
const report={scope:"Node/WASM: one Strings FM6 layer, three held notes, reverb input disabled for ~5 seconds before timing. Prototype keeps old reverb state frozen. Alternating paired host times include scheduling and do not measure SMK CPU or audio deadlines.",simulatedMs:2000*q*1000/44100,cases};
await writeFile(join(dir,"custo-apos-parada.json"),JSON.stringify(report,null,2)+"\n");console.log(`Measured ${cases.length} post-tail cases: ${dir}`);
