import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const wav = readFileSync(new URL('../build/host/custom-voice.wav', import.meta.url));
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
const segment = (startMs, endMs) => {
  const start = data + Math.floor(startMs * rate / 1000) * frameBytes;
  const end = Math.min(data + Math.floor(endMs * rate / 1000) * frameBytes, wav.length);
  let peak = 0, energy = 0, n = 0;
  for (let p = start; p < end; p += 2) {
    const x = wav.readInt16LE(p);
    peak = Math.max(peak, Math.abs(x)); energy += x * x; n++;
  }
  return { peak, rms: Math.sqrt(energy / Math.max(n, 1)), bytes: wav.subarray(start, end) };
};
const voice0 = segment(1250, 1500);
const voice1 = segment(2250, 2500);
assert(voice0.peak > 0 && voice1.peak > 0, 'custom FM6 voice produced silence');
assert.notDeepEqual(voice0.bytes, voice1.bytes, 'different packed DX7 voices rendered identical PCM');
console.log(`FM6 custom voice host: two packed voices rendered independently; peaks ${voice0.peak}/${voice1.peak}, RMS ${voice0.rms.toFixed(1)}/${voice1.rms.toFixed(1)}`);
