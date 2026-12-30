// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {instance} = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
const e = instance.exports;
const run = ms => { for (let i=0;i<ms;i+=2) e.sim_render(88); };
const button = b => { e.sim_button(b,1); run(30); e.sim_button(b,0); run(30); };
const pad = p => { e.sim_pad(p,100); run(30); e.sim_pad(p,0); run(50); };
assert.equal(e.sim_init(44100),0); e.sim_fm_layers_begin(); run(2000);
button(14); assert.equal(e.sim_ui(20),-1); assert.equal(e.sim_ui(21),5);
const general = e.sim_fb_hash(), beforeRate=e.sim_param(52);
e.sim_enc(0,1); run(100); assert.notEqual(e.sim_param(52),beforeRate,'global K1 changes chorus rate');
const mixBefore=[0,1,2].map(p=>e.sim_line(p,10));
e.sim_enc(4,2); run(100);
assert.deepEqual([0,1,2].map(p=>e.sim_line(p,10)),[Math.min(127,mixBefore[0]+2),Math.min(127,mixBefore[1]+2),mixBefore[2]],'global K5 adjusts EP1 and EP2 only');
button(14); assert.equal(e.sim_ui(21),-1,'FX closes global');
e.sim_enc(0,0); run(2000); pad(15); assert.equal(e.sim_ui(20),-1);
const viaPad=e.sim_fb_hash(); button(14); run(2000); button(14); run(2000);
assert.equal(e.sim_fb_hash(),viaPad,'pad 16 and FX open the same global page');
assert.notEqual(viaPad,general,'global rate update was visible');
button(14); pad(12); assert.equal(e.sim_ui(20),0);
const rate=e.sim_param(52), sends=[10,11,12,13], baseline=sends.map(i=>e.sim_line(0,i));
for(let i=0;i<4;i++){
  const untouched=[1,2].map(p=>e.sim_line(p,sends[i]));
  e.sim_enc(i,1); run(100);
  assert.equal(e.sim_line(0,sends[i]),Math.min(127,baseline[i]+1),`K${i+1} adjusts individual effect ${i}`);
  assert.deepEqual([1,2].map(p=>e.sim_line(p,sends[i])),untouched,'other layers stay unchanged');
  assert.equal(e.sim_param(52),rate,'individual adjustments do not change global chorus');
}
const individual=e.sim_fb_hash(); button(3); assert.equal(e.sim_fb_hash(),individual,'arrows do not change individual screen');
pad(12); assert.equal(e.sim_ui(21),-1,'same layer pad closes individual screen');
pad(14); assert.equal(e.sim_ui(20),2);
const cutoff=e.sim_line(2,8); e.sim_enc(4,-1); run(100);
assert.equal(e.sim_line(2,8),cutoff-1,'PAD cutoff is on K5');
button(14); assert.equal(e.sim_ui(21),-1,'FX closes individual');
button(14); assert.equal(e.sim_ui(20),-1,'FX reopens global without stale focus');
const beforeNext=e.sim_fb_hash(); button(3); assert.equal(e.sim_fb_hash(),beforeNext,'arrows do not cycle global effects');
pad(15); assert.notEqual(e.sim_fb_hash(),beforeNext,'pad 16 advances global effects');
for(let i=0;i<2;i++) pad(15);
assert.equal(e.sim_ui(21),5,'last global page remains open');
pad(15); assert.equal(e.sim_ui(21),-1,'pad 16 closes after last global page');
button(14); assert.equal(e.sim_ui(21),5,'FX opens global again');
for(let i=0;i<4;i++) {
  const prior=[0,1,2].map(p=>e.sim_line(p,sends[i]));
  e.sim_enc(4,1); run(40);
  assert.deepEqual([0,1,2].map(p=>e.sim_line(p,sends[i])),[Math.min(127,prior[0]+1),Math.min(127,prior[1]+1),prior[2]],`K5 adjusts the shared send for effect ${i}`);
  e.sim_enc(5,-1); run(40); assert.ok(e.sim_fx_debug(0)&(1<<i),`K6 disables effect ${i}`);
  e.sim_enc(5,1); run(40); assert.equal(e.sim_fx_debug(0)&(1<<i),0,`K6 enables effect ${i}`);
  if(i<3) pad(15);
}
button(14); assert.equal(e.sim_ui(21),-1,'FX still closes global');
console.log('FX: global and individual navigation, isolated sends and PAD cutoff OK');
