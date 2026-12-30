// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {instance} = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
const e = instance.exports;
const run = ms => { for (let i = 0; i < ms; i += 2) e.sim_render(88); };
const button = b => { e.sim_button(b, 1); run(30); e.sim_button(b, 0); run(30); };
const row = n => { const mem = new Uint8Array(e.memory.buffer), p = e.sim_row(n); let end = p; while (mem[end]) end++; return new TextDecoder().decode(mem.slice(p, end)); };
const cell = k => {
  const pixels = new Uint16Array(e.memory.buffer, e.sim_fb(), 240 * 240);
  const x = 5 + (k % 2) * 117, y = 58 + Math.floor(k / 2) * 76;
  return Array.from({length: 69}, (_, r) => pixels.slice((y + r) * 240 + x, (y + r) * 240 + x + 112)).flatMap(a => Array.from(a));
};
assert.equal(e.sim_init(44100), 0); e.sim_fm_layers_begin(); e.sim_line_load(0, 6, 1, 7); run(300);
button(8); button(8); button(8);
for (const title of ['OSC MOD', 'FILTER', 'FILTER +']) {
  assert.ok(row(0).endsWith(title), `${title} is open`);
  for (let k = 0; k < 4; k++) {
    const before = cell(k); e.sim_enc(k, 1); run(1800);
    const after = cell(k);
    if (before.every((v, i) => v === after[i])) { e.sim_enc(k, -1); run(1800); }
    assert.notDeepEqual(cell(k), before, `${title} K${k + 1} updates its cell`);
  }
  button(8);
}
assert.equal(e.sim_ui(21), -1, 'SCALE closes after FILTER +');
button(8); assert.match(row(0), /OSC 1/, 'SCALE reopens group');
console.log('OSC MOD and filters: graphic controls and SCALE navigation OK');
