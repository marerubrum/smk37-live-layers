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
assert.equal(e.sim_init(44100), 0); e.sim_fm_layers_begin();
e.sim_line_load(0, 6, 1, 7); run(300);
button(8);
for (let osc = 1; osc <= 2; osc++) {
  assert.match(row(0), new RegExp(`OSC ${osc}`));
  e.sim_enc(0, -10); run(1800);
  const shapes = [];
  for (let i = 0; i < (osc === 1 ? 5 : 4); i++) {
    if (i) { e.sim_enc(0, 1); run(1800); }
    const graphic = cell(0);
    assert.ok(!shapes.some(previous => previous.every((pixel, j) => pixel === graphic[j])), `OSC ${osc} shape ${i} has a distinct preview`);
    shapes.push(graphic);
  }
  e.sim_enc(0, -10); run(1800); e.sim_enc(0, 2); run(1800);
  const pulse = cell(0); e.sim_enc(1, 10); run(1800);
  assert.notDeepEqual(cell(0), pulse, `OSC ${osc} pulse preview responds to K2`);
  for (let k = 2; k < 4; k++) {
    const before = cell(k); e.sim_enc(k, k === 3 && osc === 1 ? 1 : -1); run(1800);
    assert.notDeepEqual(cell(k), before, `OSC ${osc} K${k + 1} updates`);
  }
  button(8);
}
assert.match(row(0), /OSC MOD/, 'SCALE continues to the existing next page');
e.sim_line_load(0, 1, 1, 7); run(100); button(8); button(8); button(8);
assert.equal(e.sim_ui(21), -1, 'non-SYN restriction remains');
console.log('OSC: previews, pulse width, controls and page navigation OK');
