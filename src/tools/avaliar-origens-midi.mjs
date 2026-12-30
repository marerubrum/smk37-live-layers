// SPDX-License-Identifier: GPL-3.0-only
// Overlap a keyboard key and MIDI input at the same pitch in synth mode.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-origens-midi.mjs <experiment-directory>");
const names=process.argv[3]==="origens"?["mais-antiga","origens-separadas"]:["mais-antiga","repetida-primeiro"],rate=44100,q=88,results={};
async function trial(bytes,first,releaseFirst){
 const {instance}=await WebAssembly.instantiate(bytes,{}),e=instance.exports;assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);
 const run=n=>{for(let i=0;i<n;i++)e.sim_render(q)};run(250);e.sim_fm_layers_begin();e.sim_policy_priority(0);
 for(let p=0;p<2;p++)assert.equal(e.sim_fm_layer(p,31,1,80,0,0,0),1);run(250);
 const act=(source,on)=>source==="teclado"?e.sim_key(7,on?1:0):e.sim_midi(on?0x90:0x80,55,on?100:0);
 const snapshot=()=>{const s=new Uint8Array(e.memory.buffer,e.sim_debug_snapshot(),31);return {gated:Array.from(s.slice(10,12)),keysHeld:Array.from(s.slice(28,30)),voices:[0,1].map(p=>e.sim_probe_part_note(p,55))};};
 const second=first==="teclado"?"midi":"teclado";
 const released=releaseFirst?first:second,remaining=releaseFirst?second:first;
 act(first,true);run(30);const firstDown=snapshot();act(second,true);run(30);const bothDown=snapshot();act(released,false);run(30);const firstStillDown=snapshot();act(remaining,false);run(30);const bothUp=snapshot();
 assert.deepEqual(firstDown.gated,[1,1]);assert.deepEqual(bothDown.gated,[1,1]);
 act(first,true);run(30);e.sim_fm_layers_begin();run(250);act(first,false);run(30);act(first,true);run(30);const afterSceneResetAndRetrigger=snapshot();act(first,false);run(30);
 return {first,second,released,remaining,firstDown,bothDown,oneStillDown:firstStillDown,bothUp,afterSceneResetAndRetrigger,expectedGatesWhileOneDown:[1,1],preservedWhileOneDown:firstStillDown.gated.every(x=>x===1)};
}
for(const n of names){const bytes=await readFile(join(dir,`${n}.wasm`));results[n]=[];for(const first of ["teclado","midi"])for(const releaseFirst of [false,true])results[n].push(await trial(bytes,first,releaseFirst));}
if(names.includes("origens-separadas")){for(const x of results["origens-separadas"]){assert.equal(x.preservedWhileOneDown,true);assert.deepEqual(x.bothUp.gated,[0,0]);assert.deepEqual(x.afterSceneResetAndRetrigger.gated,[1,1]);}}
const report={scope:"WASM synth mode, Piano 2, two layers, pedal up, one keyboard key and one MIDI input of the same pitch; no voice pressure. Gate counts are sampled after each input. Does not test controller/MIDI mode or hardware.",results};
await writeFile(join(dir,"resultados-origens-midi.json"),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));
