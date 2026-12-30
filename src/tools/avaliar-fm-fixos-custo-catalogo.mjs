// SPDX-License-Identifier: GPL-3.0-only
// Paired host timings for actual catalog FM patches; not hardware timing.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-fm-fixos-custo-catalogo.mjs <experiment-directory>");
const q=88,names=["original","cache-fixo"],modules=Object.fromEntries(await Promise.all(names.map(async n=>[n,await WebAssembly.compile(await readFile(join(dir,`${n}.wasm`)))])));
const catalog=JSON.parse(await readFile(join(dir,"catalogo-fixos.json"))),ids=[30,31,111,145,314,327];
const patches=ids.map(id=>{const p=catalog.items.find(x=>x.id===id);assert(p,`missing catalog patch ${id}`);return p;});
async function trial(module,patch){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(44100),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();
 for(let p=0;p<3;p++)assert.equal(e.sim_fm_layer(p,patch.id,1,80,0,0,0),1);for(let i=0;i<250;i++)e.sim_render(q);
 e.sim_pedal(1000);for(let i=0;i<75;i++)e.sim_render(q);for(const k of [8,12,15])e.sim_key(k,1);for(let i=0;i<250;i++)e.sim_render(q);
 const voices=e.sim_voices(),mask=e.sim_experimental_fm6_voice_fixed(0);assert.equal(mask,patch.fixedMask,`wrong patch/mask for ${patch.id}`);
 const start=performance.now();for(let i=0;i<2000;i++){if(i>0&&i%400===0)for(const k of [8,12,15])e.sim_key(k,0);if(i>0&&i%400===15)for(const k of [8,12,15])e.sim_key(k,1);e.sim_render(q);}return {hostMs:performance.now()-start,voices,mask};
}
const median=a=>{const s=[...a].sort((x,y)=>x-y);return (s[(s.length/2)-1]+s[s.length/2])/2;};const cases=[];
for(const patch of patches){
 for(const n of names)await trial(modules[n],patch);
 const runs=Object.fromEntries(names.map(n=>[n,[]]));for(let i=0;i<12;i++)for(const n of i%2?[...names].reverse():names)runs[n].push(await trial(modules[n],patch));
 const deltas=runs.original.map((x,i)=>runs["cache-fixo"][i].hostMs-x.hostMs);
 cases.push({patch,simulatedMs:2000*q*1000/44100,medianOriginalMs:median(runs.original.map(x=>x.hostMs)),medianCacheMs:median(runs["cache-fixo"].map(x=>x.hostMs)),medianPairedDeltaMs:median(deltas),runs});
}
const report={scope:"Three copies of each actual catalog patch, three notes with pedal and retriggers, Node/WASM host timing in paired alternating order. Host elapsed times include simulator and scheduling; no SMK CPU or sustained stability inference.",cases};
await writeFile(join(dir,"custo-catalogo.json"),JSON.stringify(report,null,2)+"\n");console.log(`Saved ${cases.length} catalog host benchmarks to ${dir}`);
