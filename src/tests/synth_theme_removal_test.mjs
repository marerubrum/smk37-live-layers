// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const wasm = readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url));
const run = (e, ms) => { for (let i = 0; i < ms; i += 2) e.sim_render(88); };
const boot = async (image) => {
  const { instance } = await WebAssembly.instantiate(wasm, {});
  const e = instance.exports;
  if (image) { new Uint8Array(e.memory.buffer, e.sim_stage(), image.length).set(image); e.sim_stage_set(image.length); }
  assert.equal(e.sim_init(44100), 0);
  e.sim_splash_set(0); e.sim_fm_layers_begin(); run(e, 400);
  return e;
};
const a = await boot();
const image = new Uint8Array(a.memory.buffer, a.sim_db_export(), a.sim_db_size()).slice();
const view = new DataView(image.buffer);
view.setUint32(12, (view.getUint32(12, true) & ~255) | 5, true);
let crc = 0xffffffff;
for (let i = 0; i < image.length - 4; i++) {
  crc ^= image[i];
  for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
}
view.setUint32(image.length - 4, (~crc) >>> 0, true);
const b = await boot(image);
const restored = new DataView(b.memory.buffer, b.sim_db_export(), b.sim_db_size());
assert.equal(restored.getUint32(12, true), view.getUint32(12, true), 'legacy theme and shared settings remain intact');
assert.equal(a.sim_fb_hash(), b.sim_fb_hash(), 'a legacy theme does not change the graphical screen');
for (const e of [a, b]) { e.sim_button(0, 1); run(e, 800); }
assert.equal(a.sim_ui(1), 5);
assert.equal(b.sim_ui(1), 5);
assert.equal(a.sim_fb_hash(), b.sim_fb_hash(), 'a legacy theme does not change the text screen');
for (const e of [a, b]) { e.sim_button(0, 0); run(e, 100); }
const before = b.sim_fb_hash();
const previousImage = new Uint8Array(b.memory.buffer, b.sim_db_export(), b.sim_db_size()).slice();
b.sim_button(15, 1); run(b, 30); b.sim_button(15, 0); run(b, 500);
assert.equal(b.sim_fb_hash(), before, 'SEQ does not change the appearance');
assert.equal(b.sim_leds_buttons() >>> 15 & 1, 0, 'SEQ theme indicator remains off');
assert.deepEqual(new Uint8Array(b.memory.buffer, b.sim_db_export(), b.sim_db_size()), previousImage, 'SEQ does not modify stored settings');
console.log('Synth appearance: legacy theme ignored; SEQ leaves display and settings unchanged.');
