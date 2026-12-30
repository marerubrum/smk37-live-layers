// SPDX-License-Identifier: GPL-3.0-only
// Inventory fixed-mode operators in built-in FM6 catalog patches; WASM only.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-fm-fixos-catalogo.mjs <experiment-directory>");
const module=await WebAssembly.compile(await readFile(join(dir,"original.wasm"))),q=88;
async function init(){const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(44100),0);e.sim_splash_set(0);for(let n=0;n<250;n++)e.sim_render(q);return e;}
const catalog=await init(),count=catalog.sim_patch_n(),fmEngine=Array.from({length:count},(_,i)=>i).find(i=>catalog.sim_patch_id(i)===31);
assert.notEqual(fmEngine,undefined);const engine=catalog.sim_patch_engine(fmEngine),items=[];
function cstring(e,p){const data=new Uint8Array(e.memory.buffer);let end=p;while(data[end])end++;return new TextDecoder().decode(data.subarray(p,end));}
for(let i=0;i<count;i++)if(catalog.sim_patch_engine(i)===engine){
 const id=catalog.sim_patch_id(i),name=cstring(catalog,catalog.sim_patch_name(i)),e=await init();e.sim_fm_layers_begin();
 assert.equal(e.sim_fm_layer(1,31,0,80,0,0,0),1);assert.equal(e.sim_fm_layer(0,id,1,80,0,0,0),1);for(let n=0;n<250;n++)e.sim_render(q);
 e.sim_velocity(100);e.sim_key(12,1);for(let n=0;n<50;n++)e.sim_render(q);const mask=e.sim_experimental_fm6_voice_fixed(0);assert(mask<64,`no active FM note in patch ${id}`);
 items.push({id,name,fixedMask:mask,fixedOperators:mask.toString(2).replaceAll("0","").length});
}
const histogram=Object.fromEntries(Array.from({length:7},(_,n)=>[n,items.filter(x=>x.fixedOperators===n).length]));
const report={scope:"Built-in FM6 catalog, one sustained simulated key per patch; custom DX7 voices are not included. Catalog patch ID 31 identifies the FM6 engine.",fmPatches:items.length,histogram,items};
await writeFile(join(dir,"catalogo-fixos.json"),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify({fmPatches:items.length,histogram}));
