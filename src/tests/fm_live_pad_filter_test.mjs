// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const wasm=readFileSync(new URL('../build/sim-site/lgs.wasm',import.meta.url));
async function boot(pad) {
  const {instance}=await WebAssembly.instantiate(wasm,{}), e=instance.exports;
  assert.equal(e.sim_init(44100),0); for(let i=0;i<200;i++)e.sim_render(88);
  e.sim_fm_layers_begin(); for(let i=0;i<500;i++)e.sim_render(88);
  if(pad){e.sim_fm_layer(0,30,0,80,0,0,0);e.sim_fm_layer(1,31,0,80,0,0,0);e.sim_fm_layer(2,105,1,80,0,0,0);}
  else {e.sim_fm_layer(1,31,0,80,0,0,0);}
  for(let i=0;i<150;i++)e.sim_render(88); e.sim_key(16,1); return e;
}
const [a,b]=await Promise.all([boot(true),boot(true)]);
assert.equal(b.sim_pad_filter(25),1); assert.equal(b.sim_pad_filter(128),0);
let diff=0, highA=0, highB=0, energyA=0, energyB=0, prevA=0,prevB=0;
for(let j=0;j<800;j++){
  a.sim_render(88);b.sim_render(88);
  const x=new Float32Array(a.memory.buffer,a.sim_out_l(),88),y=new Float32Array(b.memory.buffer,b.sim_out_l(),88);
  for(let i=0;i<88;i++){assert.ok(Number.isFinite(y[i])); if(j>100){diff+=Math.abs(x[i]-y[i]);highA+=(x[i]-prevA)**2;highB+=(y[i]-prevB)**2;energyA+=x[i]**2;energyB+=y[i]**2;}prevA=x[i];prevB=y[i];}
}
assert.ok(diff>1,'cutoff changes the pad'); assert.ok(energyA>0&&energyB>0,'pad remains audible');
assert.ok(highB/energyB < highA/energyA,`closed cutoff reduces high-frequency content (${highA/energyA} to ${highB/energyB})`);
const [c,d]=await Promise.all([boot(false),boot(false)]); d.sim_pad_filter(10);
for(let j=0;j<300;j++){c.sim_render(88);d.sim_render(88);const x=new Float32Array(c.memory.buffer,c.sim_out_l(),88),y=new Float32Array(d.memory.buffer,d.sim_out_l(),88);assert.deepEqual(x,y,'EP unchanged by pad cutoff');}
console.log('Pad cutoff: spectral attenuation, EP isolation and validated limits OK');
