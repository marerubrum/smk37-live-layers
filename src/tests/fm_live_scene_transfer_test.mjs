// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const context = { globalThis: null, JSON, Number, Array, Uint8Array, Error };
context.globalThis = context;
runInNewContext(readFileSync(new URL("../web/sim/performance.js", import.meta.url), "utf8"), context);
context.DX7File = { packVoice: (data) => data.slice(0, 128) };
runInNewContext(readFileSync(new URL("../web/sim/scene-transfer.js", import.meta.url), "utf8"), context);
const voice = { name: "Imported", packed: true, data: Array.from({ length: 128 }, (_, i) => i & 127) };
const scene = context.FMPerformance.validate({
  version: 4,
  layers: [
    { patch: 30, enabled: true, volume: 80, pan: -12, octave: -1, cents: 14, chorus: 2, delay: 3, reverb: 4, dx7: null, bank: [], bankIndex: 0 },
    { patch: 31, enabled: false, volume: 70, pan: 0, octave: 0, cents: 0, chorus: 0, delay: 0, reverb: 0, dx7: null, bank: [], bankIndex: 0 },
    { patch: 105, enabled: true, volume: 55, pan: 12, octave: 1, cents: -9, chorus: 1, delay: 2, reverb: 3, dx7: voice, bank: [], bankIndex: 0 },
  ], chorus: { rate: 20, depth: 30, mix: 40 }, padCutoff: 90,
});
const resolved = [];
const bytes = await context.FMLiveSceneTransfer.encode(scene, [30, 31, 105].map((id) => ({ id, engine: 6 })), [0, 0, 7], async (slot, packed) => {
  resolved.push({ slot, packed: Array.from(packed) }); return { revision: 0x12345678 };
});
assert.equal(bytes.length, 89);
assert.equal(bytes[0],3);
assert.equal(bytes[42],120); assert.equal(bytes[63],60); assert.equal((bytes[76] >> 2) | ((bytes[21] & 64) ? 64 : 0),90);
assert.deepEqual(Array.from(bytes.slice(64,67)),[20,30,40]);
assert.equal(bytes[1],30); assert.equal(bytes[1+13],80); assert.equal(bytes[1+16],244);
const dx=1+2*21; assert.equal(bytes[dx],7); assert.equal(bytes[dx+1],128);
assert.deepEqual(Array.from(bytes.slice(dx+2,dx+6)),[64,64,0,7]);
assert.deepEqual(Array.from(bytes.slice(85,89)),[0x78,0x56,0x34,0x12]);
assert.equal(resolved.length,1); assert.equal(resolved[0].slot,7); assert.deepEqual(resolved[0].packed,voice.data);
const mixed=await context.FMLiveSceneTransfer.encode(scene,[30,31,105].map(id=>({id,engine:id===31?3:6})),[null,null,null],async slot=>{assert.equal(slot,null);return {slot:9,revision:1};});
assert.equal(mixed[1+21],31); assert.equal(mixed[dx],9);
const withDefaults=await context.FMLiveSceneTransfer.encode(scene,[30,31,105].map(id=>({id,engine:6,tweaks:[4,12,80,111]})),[0,0,7],async()=>({revision:1}));
assert.deepEqual(Array.from(withDefaults.slice(3,7)),[4,12,80,111]);
const badPan = JSON.parse(JSON.stringify(scene)); badPan.layers[0].pan = 64;
await assert.rejects(context.FMLiveSceneTransfer.encode(badPan, [30, 31, 105].map((id) => ({ id, engine: 6 })), [0, 0, 7], async () => ({ revision: 1 })), /pan deve ficar/);
console.log("FM-Live scene transfer: compact layer references, imported voice verification and signed controls OK");
