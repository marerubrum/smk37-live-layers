// SPDX-License-Identifier: GPL-3.0-only
// Compare reference, naive retry and output-cleared retry without normalization.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";

const [plain, cleared, output] = process.argv.slice(2);
assert(plain && cleared && output, "usage: node tools/ouvir-falha-threads.mjs <fault-dir> <clear-dir> <output.wav>");
const inputs = await Promise.all([join(plain, "fault-original-0.raw"), join(plain, "fault-candidate-0.raw"),
  join(cleared, "fault-candidate-0.raw")].map(path => readFile(path)));
assert(inputs.every(b => b.length === inputs[0].length && b.length % 8 === 0));
const otherReference = await readFile(join(cleared, "fault-original-0.raw"));
assert(inputs[0].equals(otherReference), "reference renders must match");
const rate = 44100, gap = Math.round(0.4 * rate) * 2, samples = inputs[0].length / 4;
const pcmSamples = samples * inputs.length + gap * 2, out = Buffer.alloc(44 + pcmSamples * 2);
out.write("RIFF", 0); out.writeUInt32LE(out.length - 8, 4); out.write("WAVEfmt ", 8);
out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22);
out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34);
out.write("data", 36); out.writeUInt32LE(pcmSamples * 2, 40);
let pos = 44;
for (let n = 0; n < inputs.length; n++) {
  const input = inputs[n];
  for (let i = 0; i < samples; i++) {
    const sample = input.readInt32LE(4 * i);
    assert(sample >= -32768 && sample <= 32767, "PCM conversion would clip");
    out.writeInt16LE(sample, pos); pos += 2;
  }
  if (n + 1 < inputs.length) pos += gap * 2;
}
assert.equal(pos, out.length);
await writeFile(output, out);
console.log(`Saved comparison: ${output}`);
