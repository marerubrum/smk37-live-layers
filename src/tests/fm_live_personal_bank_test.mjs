// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const wasm = readFileSync('build/sim-site/lgs.wasm');
const create = async (image) => {
  const e = (await WebAssembly.instantiate(wasm, {})).instance.exports;
  if (image) { new Uint8Array(e.memory.buffer, e.sim_stage(), image.length).set(image); e.sim_stage_set(image.length); }
  assert.equal(e.sim_init(44100), 0); for (let i = 0; i < 400; i++) e.sim_render(88);
  e.sim_fm_layers_begin(); for (let i = 0; i < 400; i++) e.sim_render(88); return e;
};
const crc32 = (buf) => { let c = 0xffffffff; for (const v of buf) { c ^= v; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return (c ^ 0xffffffff) >>> 0; };
const a = await create(), size = a.sim_db_size();
const image = new Uint8Array(a.memory.buffer, a.sim_db_export(), size).slice(), d = new DataView(image.buffer), offset = a.sim_db_offset(0);
image.fill(0, offset, offset + 256);
for (const [position, id] of [[0,30],[1,0x8000],[2,31],[3,53],[32,105]]) d.setUint16(offset + position * 2, id, true);
d.setUint32(size - 4, crc32(image.subarray(0, size - 4)), true);
const e = await create(image), run = () => { for (let i = 0; i < 20; i++) e.sim_render(88); };
assert.equal(e.sim_fm_layer(0,30,1,80,0,0,0), 1); run();
e.sim_enc(0,1); run(); assert.equal(e.sim_line(0,0),31,'knob skips unavailable DX7 positions');
const saved = new DataView(e.memory.buffer, e.sim_db_export(), size);
assert.equal(saved.getUint16(offset + 2,true),0x8000,'unavailable DX7 reference is preserved for recovery');
e.sim_button(3,1); run(); e.sim_button(3,0); run();
assert.equal(e.sim_line(0,0),31,'changing bank preserves playing patch');
e.sim_enc(0,1); run(); assert.equal(e.sim_line(0,0),105,'next turn selects from bank B');
e.sim_button(3,1); run(); e.sim_button(3,0); run();
e.sim_enc(0,1); run(); assert.equal(e.sim_line(0,0),105,'empty bank leaves layer unchanged');
console.log('Personal bank: migration image, sparse navigation, bank switching and empty bank OK');
