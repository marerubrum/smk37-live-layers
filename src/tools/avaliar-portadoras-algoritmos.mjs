// SPDX-License-Identifier: GPL-3.0-only
// Compare FM audio across all algorithms and a live algorithm change.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2],second=process.argv[3]||"tabela";assert(dir&&["tabela","isolado"].includes(second),"usage: node tools/avaliar-portadoras-algoritmos.mjs <experiment-directory> [tabela|isolado]");
const q=88,modules=Object.fromEntries(await Promise.all(["original",second].map(async n=>[n,await WebAssembly.compile(await readFile(join(dir,`${n}.wasm`)))])));
async function trial(module,alg,patch,pedal){
 const {exports:e}=await WebAssembly.instantiate(module,{});assert.equal(e.sim_init(44100),0);e.sim_splash_set(0);for(let i=0;i<250;i++)e.sim_render(q);e.sim_fm_layers_begin();
 const parts=second==="isolado"?[0,1,2]:[0];assert.equal(e.sim_fm_layer(1,31,parts.length>1?1:0,80,0,0,0),1);for(const p of parts)assert.equal(e.sim_fm_layer(p,patch,1,80,0,0,0),1);for(let i=0;i<250;i++)e.sim_render(q);
 for(const p of parts)e.sim_experimental_fm6_algorithm(p,alg);for(let i=0;i<30;i++)e.sim_render(q);for(const p of parts)assert.equal(e.sim_experimental_fm6_active_alg(p),alg);
 const keys=second==="isolado"?[12,15,19]:[12];if(pedal)e.sim_pedal(1000);e.sim_velocity(100);for(const k of keys)e.sim_key(k,1);const audio=new Float32Array(500*q*2),voices=[];let peak=0;
 for(let n=0;n<500;n++){
  if(n===120)for(const p of parts)e.sim_experimental_fm6_algorithm(p,(alg+1)%32);if(n===200)for(const k of keys)e.sim_key(k,0);if(pedal&&n===350)e.sim_pedal(0);
  e.sim_render(q);if(n===50&&second==="isolado")assert.equal(e.sim_voices(),8,"three FM layers must saturate the eight-voice limit");if(n===140)for(const p of parts)assert.equal(e.sim_experimental_fm6_active_alg(p),(alg+1)%32);
  const l=new Float32Array(e.memory.buffer,e.sim_out_l(),q),r=new Float32Array(e.memory.buffer,e.sim_out_r(),q);
  for(let i=0;i<q;i++){const j=2*(n*q+i);audio[j]=l[i];audio[j+1]=r[i];peak=Math.max(peak,Math.abs(l[i]),Math.abs(r[i]));}if(n%25===0)voices.push(e.sim_voices());
 }
 assert(peak>0,"render must contain audio");return {audio,voices,peak};
}
const cases=[];
for(let alg=0;alg<32;alg++)for(const patch of [31,105])for(const pedal of [false,true]){
 const a=await trial(modules.original,alg,patch,pedal),b=await trial(modules[second],alg,patch,pedal);
 assert(Buffer.from(a.audio.buffer).equals(Buffer.from(b.audio.buffer)),`audio mismatch alg ${alg} patch ${patch} pedal ${pedal}`);assert.deepEqual(a.voices,b.voices);
 cases.push({algorithm:alg+1,changedTo:(alg+1)%32+1,patch,pedal,frames:a.audio.length/2,peak:a.peak,float32BitIdentical:true});
}
const report={scope:`Each of 32 FM algorithms, two patches and pedal on/off, changed to the next algorithm while held; ${second==="isolado"?"three layers and three keys, eight-voice limit":"one layer and one key"}. WASM exact float32 comparison, not hardware timing or proof of all performances.`,cases};
await writeFile(join(dir,second==="isolado"?"resultados-algoritmos-isolado.json":"resultados-algoritmos.json"),JSON.stringify(report,null,2)+"\n");console.log(`Compared ${cases.length} FM algorithm scenarios: ${dir}`);
