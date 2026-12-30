// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
const {instance} = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
const x = instance.exports;
assert.equal(x.sim_init(44100), 0);
const run = ms => { for (let i=0; i<ms; i+=2) x.sim_render(88); };
run(800); x.sim_button(10, 1); run(40); x.sim_button(10, 0); run(100);
const fb = new Uint16Array(x.memory.buffer, x.sim_fb(), 240*240);
const border = ((8 >> 3) << 11) | ((40 >> 2) << 5) | (85 >> 3);
for (const y of [29,82,135]) for (const col of [5,122]) {
  assert.equal(fb[y*240+col], border, `panel at ${col},${y}`);
  assert.equal(fb[(y+48)*240+col+111], border, `panel corner at ${col},${y}`);
}
const rgb = Buffer.alloc((240*3+1)*240);
for (let y=0;y<240;y++) for (let c=0;c<240;c++) {
  const p=fb[y*240+c], i=y*721+1+c*3;
  rgb[i]=((p>>11)&31)*255/31; rgb[i+1]=((p>>5)&63)*255/63; rgb[i+2]=(p&31)*255/31;
}
const crc = b => { let c=0xffffffff; for(const v of b){c^=v;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);} return (c^0xffffffff)>>>0; };
const chunk=(s,b)=>{const t=Buffer.from(s),n=Buffer.alloc(4),c=Buffer.alloc(4);n.writeUInt32BE(b.length);c.writeUInt32BE(crc(Buffer.concat([t,b])));return Buffer.concat([n,t,b,c]);};
const hdr=Buffer.alloc(13);hdr.writeUInt32BE(240);hdr.writeUInt32BE(240,4);hdr[8]=8;hdr[9]=2;
mkdirSync(new URL('../build/shots/',import.meta.url),{recursive:true});
writeFileSync(new URL('../build/shots/midi-globe.png',import.meta.url),Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),chunk('IDAT',deflateSync(rgb)),chunk('IEND',Buffer.alloc(0))]));
console.log('MIDI GLOBAL: six aligned control panels and screenshot OK');
