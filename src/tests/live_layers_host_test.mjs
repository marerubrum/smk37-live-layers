import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const wav = readFileSync(new URL('../build/host/live-layers.wav', import.meta.url));
assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
const rate = wav.readUInt32LE(24);
let data = -1;
for (let p = 12; p + 8 <= wav.length;) {
  const size = wav.readUInt32LE(p + 4);
  if (wav.toString('ascii', p, p + 4) === 'data') { data = p + 8; break; }
  p += 8 + size + (size & 1);
}
assert(data >= 0, 'PCM data chunk missing');
const frameBytes = (wav.readUInt16LE(22) * wav.readUInt16LE(34)) / 8;
assert.equal(frameBytes, 4, 'expected stereo PCM16');
const peak = (start, end) => {
  let value = 0;
  for (let p = data + Math.floor(start * rate / 1000) * frameBytes;
       p < Math.min(data + Math.floor(end * rate / 1000) * frameBytes, wav.length); p += 2)
    value = Math.max(value, Math.abs(wav.readInt16LE(p)));
  return value;
};
const muted = peak(5000, 5500);
const padOn = peak(6100, 6300);
const masterOff = peak(6600, 6900);
const masterOn = peak(7100, 7400);
assert.equal(muted, 0, 'disabled EP1/EP2/pad layers still produced local audio');
assert(padOn > 0, 'turning on the pad layer did not produce audio');
assert.equal(masterOff, 0, 'fader 4 did not mute the master output');
assert(masterOn > 0, 'fader 4 did not restore the master output');
console.log(`Three-layer host: muted (${muted}), pad only (${padOn}), master off/on (${masterOff}/${masterOn})`);
