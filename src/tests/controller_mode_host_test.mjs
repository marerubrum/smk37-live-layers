import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const wav = readFileSync(new URL('../build/host/controller.wav', import.meta.url));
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
const midiPeak = peak(0, 3110);
const synthPeak = peak(3200, 3450);
assert.equal(midiPeak, 0, 'local synth audio leaked while MIDI MODE was active');
assert(synthPeak > 0, 'local synth did not resume after returning to SYNTH MODE');

const log = readFileSync(new URL('../build/host/controller.log', import.meta.url), 'utf8');
for (const message of [
  'MIDI USB 90 53 82', 'MIDI USB 80 53 0', 'MIDI USB 99 38 95', 'MIDI USB 89 38 0',
  'MIDI USB B0 20 96', 'MIDI USB E0 127 127', 'MIDI USB B0 1 127', 'MIDI USB B0 70 2',
  'MIDI USB B0 64 127', 'MIDI USB B0 64 0',
  'MIDI USB 90 48 84', 'MIDI USB 80 48 0', 'MIDI USB 90 84 86', 'MIDI USB 80 84 0',
  'MIDI USB 90 60 84', 'MIDI USB 80 60 0',
]) assert(log.includes(message), `missing controller message: ${message}`);
assert(!log.includes('MIDI USB 90 60 100'), 'MIDI input return triggered or echoed a local note');
assert.equal((log.match(/MIDI USB E0 127 127/g) ?? []).length, 1, 'unchanged pitch wheel value was not coalesced');
assert.equal((log.match(/MIDI USB B0 1 127/g) ?? []).length, 1, 'unchanged modulation value was not coalesced');
console.log(`Host MIDI mode: USB routing, silent local audio (${midiPeak}), synth return (${synthPeak}), and wheel coalescing OK`);
