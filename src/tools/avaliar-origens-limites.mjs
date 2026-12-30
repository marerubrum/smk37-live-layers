// SPDX-License-Identifier: GPL-3.0-only
// Probe input-source proof-of-concept limits, synth mode and offline only.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];assert(dir,"usage: node tools/avaliar-origens-limites.mjs <origens-midi-experiment>");
const names=["mais-antiga","origens-separadas"],q=88,rate=44100,results={};
async function trial(bytes,scenario){
 const {instance}=await WebAssembly.instantiate(bytes,{}),e=instance.exports;assert.equal(e.sim_init(rate),0);e.sim_splash_set(0);
 const wait=n=>{for(let i=0;i<n;i++)e.sim_render(q)};wait(250);e.sim_fm_layers_begin();e.sim_policy_priority(0);
 for(let p=0;p<2;p++)assert.equal(e.sim_fm_layer(p,31,1,80,0,0,0),1);wait(250);
 if(scenario!=="canais-midi"){e.sim_button(5,1);wait(20);e.sim_button(5,0);wait(20);assert.equal(e.sim_ui(13),1);}
 const snap=()=>{const s=new Uint8Array(e.memory.buffer,e.sim_debug_snapshot(),31);return {gated:Array.from(s.slice(10,12)),keysHeld:Array.from(s.slice(28,30)),voices55:[0,1].map(p=>e.sim_probe_part_note(p,55)),voices67:[0,1].map(p=>e.sim_probe_part_note(p,67))};};
 if(scenario==="canais-midi"){
  e.sim_midi(0x90,55,100);wait(30);e.sim_midi(0x91,55,100);wait(30);const both=snap();
  e.sim_midi(0x81,55,0);wait(30);const one=snap();e.sim_midi(0x80,55,0);wait(30);return {both,one,preservedWhileChannel1Down:one.gated.every(v=>v>0)};
 }
 e.sim_key(7,1);wait(30);const key=snap();
 const midiNote=scenario==="mesma-entrada-notas-distintas"?55:67;e.sim_midi(0x90,midiNote,100);wait(30);const both=snap();
 e.sim_midi(0x80,midiNote,0);wait(30);const one=snap();e.sim_key(7,0);wait(30);
 return {key,midiNote,both,one,keyboardPreservedAfterMidiOff:one.gated.every(v=>v>0),bothDistinctPitchesSound:scenario==="mesma-entrada-notas-distintas"?both.voices55.every(v=>v>0)&&both.voices67.every(v=>v>0):null};
}
for(const n of names){const bytes=await readFile(join(dir,`${n}.wasm`));results[n]={};for(const scenario of ["mesma-entrada-notas-distintas","entradas-distintas-mesma-nota","canais-midi"])results[n][scenario]=await trial(bytes,scenario);}
const report={scope:"WASM synth mode, Piano 2, two layers, pedal up; octave shifted +1 for keyboard cases, MIDI unshifted, no voice pressure. Voice counts include release tails; gated counts count active gates. No device timing.",results};
await writeFile(join(dir,"resultados-origens-limites.json"),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));
