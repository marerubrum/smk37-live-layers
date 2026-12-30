// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const bytes = readFileSync(new URL("../build/sim-site/lgs.wasm", import.meta.url));
async function boot() {
  const {instance} = await WebAssembly.instantiate(bytes, {}), e = instance.exports;
  assert.equal(e.sim_init(44100), 0); for (let i=0;i<200;i++) e.sim_render(88);
  e.sim_fm_layers_begin(); for (let i=0;i<500;i++) e.sim_render(88);
  return e;
}
const a = await boot(), b = await boot();
for (const x of [a,b]) { assert.equal(x.sim_fm_layer(0,30,0,80,0,0,0),1); x.sim_key(12,1); }
assert.equal(b.sim_fm_sends(0,127,0,0),1);
assert.equal(b.sim_fm_chorus(90,100,127),1);
assert.equal(b.sim_part(1,1),0,"pad layer chorus send defaults to zero");
let maxDiff=0, peak=0;
for(let j=0;j<500;j++){a.sim_render(88);b.sim_render(88);const x=new Float32Array(a.memory.buffer,a.sim_out_l(),88), y=new Float32Array(b.memory.buffer,b.sim_out_l(),88);for(let i=0;i<88;i++){maxDiff=Math.max(maxDiff,Math.abs(x[i]-y[i]));peak=Math.max(peak,Math.abs(x[i]));}}
assert.ok(peak>0.001,"pad layer sounds");
assert.equal(maxDiff,0,"changing EP chorus does not alter a dry pad");
const padA = await boot(), padB = await boot();
for (const x of [padA,padB]) { x.sim_fm_layer(0,30,0,80,0,0,0); x.sim_fm_layer(1,31,0,80,0,0,0); x.sim_fm_layer(2,105,1,80,0,0,0); x.sim_key(12,1); }
padB.sim_fm_chorus(90,100,127); padB.sim_fm_sends(0,127,0,0);
let padDiff=0, padPeak=0;
for(let j=0;j<500;j++){padA.sim_render(88);padB.sim_render(88);const x=new Float32Array(padA.memory.buffer,padA.sim_out_l(),88), y=new Float32Array(padB.memory.buffer,padB.sim_out_l(),88);for(let i=0;i<88;i++){padDiff=Math.max(padDiff,Math.abs(x[i]-y[i]));padPeak=Math.max(padPeak,Math.abs(x[i]));}}
assert.ok(padPeak>0.001,'third-layer pad produces audio');
assert.equal(padDiff,0,'EP chorus leaves the third-layer dry pad unchanged');
const c=await boot(),d=await boot();
for (const x of [c,d]) { x.sim_fm_layer(1,31,0,80,0,0,0); x.sim_key(12,1); }
d.sim_fm_chorus(70,90,127); d.sim_fm_sends(0,127,0,0);
let total=0;
for(let j=0;j<500;j++){c.sim_render(88);d.sim_render(88);const x=new Float32Array(c.memory.buffer,c.sim_out_l(),88), y=new Float32Array(d.memory.buffer,d.sim_out_l(),88);for(let i=0;i<88;i++)total+=Math.abs(x[i]-y[i]);}
assert.ok(total>0.1,"chorus send changes the EP sound");
assert.equal(d.sim_fm_sends(0,128,0,0),0,"invalid send rejected");
const e=await boot();
e.sim_fm_sends(0,64,32,32); e.sim_fm_sends(1,0,0,20);
for(const k of [12,16,19,24])e.sim_key(k,1);
let clipped=0, stereoEnergy=0, monoEnergy=0;
for(let j=0;j<1000;j++){
  e.sim_render(88);
  const l=new Float32Array(e.memory.buffer,e.sim_out_l(),88),r=new Float32Array(e.memory.buffer,e.sim_out_r(),88);
  for(let i=0;i<88;i++) { if(Math.abs(l[i])>=32767/32768 || Math.abs(r[i])>=32767/32768)clipped++; stereoEnergy+=l[i]*l[i]+r[i]*r[i]; monoEnergy+=((l[i]+r[i])/2)**2; }
}
assert.equal(clipped,0,"four-note two-layer chord does not hit the output rail at test levels");
assert.ok(monoEnergy/stereoEnergy>0.05,"selected stereo chorus mix retains useful mono energy");
console.log("FX: dry pad isolation, audible EP chorus and validation OK");
