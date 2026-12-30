// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const { instance } = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
const x = instance.exports;
assert.equal(x.sim_init(44100), 0);
const run = (ms) => { for (let i = 0; i < ms; i += 2) x.sim_render(88); };
const pixels = () => new Uint16Array(x.memory.buffer, x.sim_fb(), 240 * 240);
const pixel = (a, b) => pixels()[b * 240 + a];
const blue = ((20 >> 3) << 11) | ((128 >> 2) << 5) | (255 >> 3);
const locations = [[30,150],[38,95],[60,150],[68,95],[90,150],[120,150],[128,95],[150,150],[158,95],[180,150],[188,95],[210,150]];
const save = (name) => {
  const rgb = Buffer.alloc((240 * 3 + 1) * 240), fb = pixels();
  for (let y = 0; y < 240; y++) for (let col = 0; col < 240; col++) {
    const p = fb[y * 240 + col], i = y * 721 + 1 + col * 3;
    rgb[i] = ((p >> 11) & 31) * 255 / 31; rgb[i + 1] = ((p >> 5) & 63) * 255 / 63; rgb[i + 2] = (p & 31) * 255 / 31;
  }
  const crc = (b) => { let c = 0xffffffff; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return (c ^ 0xffffffff) >>> 0; };
  const chunk = (s, b) => { const t = Buffer.from(s), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(b.length); c.writeUInt32BE(crc(Buffer.concat([t,b]))); return Buffer.concat([n,t,b,c]); };
  const hdr = Buffer.alloc(13); hdr.writeUInt32BE(240); hdr.writeUInt32BE(240,4); hdr[8] = 8; hdr[9] = 2;
  mkdirSync(new URL('../build/shots/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../build/shots/controller-' + name + '.png', import.meta.url), Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR',hdr), chunk('IDAT',deflateSync(rgb)), chunk('IEND',Buffer.alloc(0))]));
};
run(800);
save('home');
assert.notEqual(pixel(30,150), 0xffff, 'home does not display the piano');
x.sim_battery_raw(620); run(600); save('battery');
const green = ((90 >> 3) << 11) | ((220 >> 2) << 5) | (120 >> 3);
for (let i = 0; i < 3; i++) assert.equal(pixel(209 + 6 * i, 11), green, 'full battery: three bars');
x.sim_battery_raw(545); run(600);
assert.notEqual(pixel(215,11), green, 'middle and last battery bars turn off at low ADC values');
for (let note = 0; note < 12; note++) {
  x.sim_key(note, 1); run(25);
  for (let other = 0; other < 12; other++) assert.equal(pixel(...locations[other]) === blue, note === other, `pitch ${note}: key ${other}`);
  x.sim_key(note, 0); run(25);
}
x.sim_key(0, 1); x.sim_key(4, 1); x.sim_key(7, 1); run(50); save('keys');
x.sim_key(0, 0); x.sim_key(4, 0); run(1700);
assert.equal(pixel(...locations[7]), blue, 'keyboard remains visible while a note is held');
x.sim_key(0, 0); x.sim_key(4, 0); x.sim_key(7, 0); run(50);
x.sim_enc(0, 4); run(100); save('knob');
x.sim_fader(0, 25); x.sim_fader(1, 50); x.sim_fader(2, 75); x.sim_fader(3, 100); run(120); save('faders');
for (let i = 0; i < 4; i++) assert.notEqual(pixel(32 + i * 53, 100), 0, 'all four faders visible');
x.sim_wheel(0, 1023); run(120); const pitch = x.sim_fb_hash(); save('pitch');
x.sim_wheel(1, 485); run(120); assert.notEqual(x.sim_fb_hash(), pitch, 'modulation opens a different view'); save('mod');
x.sim_pad(0, 90); x.sim_pad_pressure(0, 30); run(120); const p30 = x.sim_fb_hash();
const sent = x.sim_sent_midi_count();
x.sim_pad_pressure(0, 100); run(120); assert.notEqual(x.sim_fb_hash(), p30, 'pad pressure changes display while held');
assert.equal(x.sim_sent_midi_count(), sent + 1, 'pressure sends one MIDI channel aftertouch');
assert.equal(x.sim_sent_midi_byte(sent, 0), 0xd9); assert.equal(x.sim_sent_midi_byte(sent, 1), 100); save('pad');
x.sim_pad(0, 0); run(120); assert.notEqual(x.sim_fb_hash(), p30, 'release updates pad pressure');
run(1700); assert.notEqual(pixel(30,150), 0xffff, 'returns to home after control display');
console.log('Controller graphics: home, 12 pitch classes, held keys, wheels, faders, pad pressure and return OK');
