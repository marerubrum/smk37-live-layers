// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const catalog = JSON.parse(readFileSync(new URL('../catalog/catalog.json', import.meta.url)));
const replacements = JSON.parse(readFileSync(new URL('../catalog/sampler-replacements.json', import.meta.url)));
assert.equal(replacements.length, 33);
assert.equal(new Set(replacements.map((p) => p.id)).size, 33);
assert.ok(catalog.patches.every((p) => p.engine !== 'sp'));
for (const r of replacements) {
  const p = catalog.patches.find((x) => x.id === r.id);
  const donor = catalog.patches.find((x) => x.id === r.fmSourceId);
  assert.ok(p && donor && p.engine === 'fm6' && donor.engine === 'fm6');
  assert.equal(p.name, r.replacement); assert.equal(p.factory, donor.factory);
  if (p.cat === 2) assert.match(donor.name, /^FM6 Piano /);
}
const wasm = readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url));
const create = async (image) => {
  const { instance } = await WebAssembly.instantiate(wasm, {}); const e = instance.exports;
  if (image) { new Uint8Array(e.memory.buffer, e.sim_stage(), image.length).set(image); e.sim_stage_set(image.length); }
  assert.equal(e.sim_init(44100), 0); for (let i=0;i<250;i++) e.sim_render(88); return e;
};
const a = await create(); const n = a.sim_db_size();
const old = new Uint8Array(a.memory.buffer, a.sim_db_export(), n).slice();
const dv = new DataView(old.buffer); dv.setUint16(16, 1, true);
dv.setUint32(12, (dv.getUint32(12, true) & 0xff) | (2 << 8), true);
old.fill(0, 18, 22);
let crc = 0xffffffff;
for (let i=0;i<n-4;i++) { crc ^= old[i]; for (let k=0;k<8;k++) crc = crc & 1 ? (crc>>>1)^0xedb88320 : crc>>>1; }
dv.setUint32(n-4, (~crc)>>>0, true);
const b = await create(old); assert.equal(b.sim_fav(0), 1, 'legacy favorite keeps its ID');
const restored = new Uint8Array(b.memory.buffer, b.sim_db_export(), n).slice();
assert.ok(restored.slice(18,22).some((v) => v !== 0), `legacy sampler controls are replaced by FM defaults: ${restored.slice(18,22)}`);
assert.deepEqual(restored.slice(22,26), old.slice(22,26), 'migration preserves the old effects sends');
assert.deepEqual(restored.slice(26,36), old.slice(26,36), 'unrelated favorites keep their data');
restored[18] = 11;
let nextCrc = 0xffffffff;
for (let i=0;i<n-4;i++) { nextCrc ^= restored[i]; for (let k=0;k<8;k++) nextCrc = nextCrc & 1 ? (nextCrc>>>1)^0xedb88320 : nextCrc>>>1; }
new DataView(restored.buffer).setUint32(n-4, (~nextCrc)>>>0, true);
const c = await create(restored);
assert.equal(new Uint8Array(c.memory.buffer, c.sim_db_export(), n)[18], 11, 'new FM edits are not reset on subsequent reload');
b.sim_load_patch(b.sim_fav(0));
b.sim_velocity(100); b.sim_key(21, 1); let peak = 0;
for (let i=0;i<500;i++) { b.sim_render(88); for (const x of new Float32Array(b.memory.buffer, b.sim_out_l(), 88)) peak = Math.max(peak, Math.abs(x)); }
assert.ok(peak > 0.001, 'legacy favorite with a sampler ID sounds as an FM mock');
console.log('Sampler migration: 33 stable IDs, FM donors and restored legacy favorite OK');
