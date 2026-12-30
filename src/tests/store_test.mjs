// SPDX-License-Identifier: GPL-3.0-only
// Storage image (T1.9): a saved favorite survives a restart, a bad CRC / wrong size falls back to the defaults,
// a stale patch id is emptied by the sanitizer.
//   sh web/sim/build.sh && node tests/store_test.mjs
import { readFileSync } from "node:fs";
const wasm = readFileSync(new URL("../build/sim-site/lgs.wasm", import.meta.url));
let fail = 0;
const check = (n, ok, i = "") => { console.log((ok ? "  ok    " : "  FAIL  ") + n + (i !== "" ? "  (" + i + ")" : "")); if (!ok) fail++; };
const boot = async (img) => {
  const { instance } = await WebAssembly.instantiate(wasm, {});
  const ex = instance.exports;
  if (img) { new Uint8Array(ex.memory.buffer, ex.sim_stage(), img.length).set(img); ex.sim_stage_set(img.length); }
  ex.sim_init(44100);                        // the start-up reads the staged image
  for (let i = 0; i < 300; i += 2) ex.sim_render(88);
  return ex;
};
const run = (ex, ms) => { for (let i = 0; i < ms; i += 2) ex.sim_render(88); };

let a = await boot();
check("defaults at first boot", a.sim_fav(0) > 0 && a.sim_fav(15) === 0);
const button = (ex, b) => { ex.sim_button(b, 1); run(ex, 30); ex.sim_button(b, 0); run(ex, 30); };
a.sim_fm_layers_begin(); run(a, 50); button(a, 0); button(a, 3);
for (let i = 0; i < 100; i++) {
  const id = a.sim_catalog(3);
  if (id && !Array.from({ length: 128 }, (_, j) => a.sim_fav(j)).includes(id)) break;
  a.sim_enc(0, 1); run(a, 30);
}
const selected = a.sim_catalog(3);
const slot = Array.from({ length: 128 }, (_, i) => a.sim_fav(i)).indexOf(0);
check("new catalog patch and free favorite slot found", selected > 0 && slot >= 0 && !Array.from({ length: 128 }, (_, i) => a.sim_fav(i)).includes(selected));
button(a, 17);
const saved = a.sim_fav(slot);
check("favorite saved in RAM", saved === selected);
check("dirty flag raised", a.sim_db_dirty() === 1 && a.sim_db_dirty() === 0);
const n = a.sim_db_size();
const img = new Uint8Array(a.memory.buffer, a.sim_db_export(), n).slice();

let b = await boot(img);
check("image restored after restart", b.sim_fav(slot) === saved, "" + b.sim_fav(slot));
check("restored image is not dirty", b.sim_db_dirty() === 0);

const bad = img.slice(); bad[100] ^= 0xff;
let c = await boot(bad);
check("bad CRC -> defaults", c.sim_fav(slot) === 0);
let d = await boot(img.slice(0, n - 4));
check("wrong size -> defaults", d.sim_fav(slot) === 0);

const stale = img.slice();
const dv = new DataView(stale.buffer);
dv.setUint16(a.sim_db_offset(0) + 9 * 2, 9999, true);       // fav[9].patch = an id that is not in the catalog
const sum = (() => { let cr = 0xffffffff; for (let i = 0; i < n - 4; i++) { cr ^= stale[i]; for (let k = 0; k < 8; k++) cr = cr & 1 ? (cr >>> 1) ^ 0xedb88320 : cr >>> 1; } return (~cr) >>> 0; })();
dv.setUint32(n - 4, sum, true);
let e = await boot(stale);
check("stale patch id is emptied by the sanitizer", e.sim_fav(9) === 0 && e.sim_fav(0) > 0, "" + e.sim_fav(9));

// an image written with the first numbering of the patch ids (up to 0.1.12) is mapped once to the current one
{
  const old = img.slice(), dv2 = new DataView(old.buffer);
  const crc = () => { let cr = 0xffffffff; for (let i = 0; i < n - 4; i++) { cr ^= old[i]; for (let k = 0; k < 8; k++) cr = cr & 1 ? (cr >>> 1) ^ 0xedb88320 : cr >>> 1; } dv2.setUint32(n - 4, (~cr) >>> 0, true); };
  dv2.setUint32(12, dv2.getUint32(12, true) & 0xff, true);       // db.theme: the generation byte back to 0
  dv2.setUint16(a.sim_db_offset(0) + 0 * 2, 451, true);                          // Classic Piano (first numbering)
  dv2.setUint16(a.sim_db_offset(0) + 1 * 2, 449, true);                          // Rhapsody Piano: removed
  dv2.setUint16(a.sim_db_offset(0) + 2 * 2, 1, true);                            // SYN Tape Keys
  dv2.setUint16(a.sim_db_offset(1), 417, true);                         // performance 1, line 1: DRM Deep Boom
  crc();
  const m = await boot(old);
  check("old numbering: a kept patch gets its new number", m.sim_fav(0) === 22 && m.sim_fav(2) === 38, `${m.sim_fav(0)} ${m.sim_fav(2)}`);
  check("old numbering: a removed patch leaves its slot empty", m.sim_fav(1) === 0, "" + m.sim_fav(1));
  check("old numbering: performance lines are mapped too", m.sim_perf(0, 0) === 345, "" + m.sim_perf(0, 0));
  check("old numbering: the image is marked for saving", m.sim_db_dirty() === 1);
  const again = new Uint8Array(m.memory.buffer, m.sim_db_export(), n).slice();
  const m2 = await boot(again);
  check("and is not mapped a second time", m2.sim_fav(0) === 22 && m2.sim_fav(2) === 38 && m2.sim_db_dirty() === 0, `${m2.sim_fav(0)} ${m2.sim_fav(2)}`);
}

// an image of the second numbering (0.1.13) is mapped once to the current one
{
  const old = img.slice(), dv2 = new DataView(old.buffer);
  const crc = () => { let cr = 0xffffffff; for (let i = 0; i < n - 4; i++) { cr ^= old[i]; for (let k = 0; k < 8; k++) cr = cr & 1 ? (cr >>> 1) ^ 0xedb88320 : cr >>> 1; } dv2.setUint32(n - 4, (~cr) >>> 0, true); };
  dv2.setUint32(12, (dv2.getUint32(12, true) & 0xff) | (1 << 8), true);   // db.theme: generation 1
  dv2.setUint16(a.sim_db_offset(0) + 0 * 2, 22, true);                           // Classic Piano
  dv2.setUint16(a.sim_db_offset(0) + 2 * 2, 30, true);                           // first E-Piano
  dv2.setUint16(a.sim_db_offset(1), 211, true);                         // performance 1, line 1: DRM Deep Boom
  crc();
  const m = await boot(old);
  check("second numbering: patches get their new numbers", m.sim_fav(0) === 22 && m.sim_fav(2) === 38 && m.sim_perf(0, 0) === 345, `${m.sim_fav(0)} ${m.sim_fav(2)} ${m.sim_perf(0, 0)}`);
  check("second numbering: the image is marked for saving", m.sim_db_dirty() === 1);
}

process.exit(fail ? 1 : 0);
