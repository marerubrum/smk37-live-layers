// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { normalizePacked } = require('../web/sim/dx7.js');
let seed = 1234567;
const input = Buffer.alloc(128 * 256);
for (let i = 0; i < input.length; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; input[i] = seed >>> 25; }
const reference = spawnSync('build/dx7_normalize_firmware_test.exe', [], {input, maxBuffer:input.length * 2});
assert.equal(reference.status, 0, String(reference.stderr));
for (let i = 0; i < input.length; i += 128) {
  const normalized = normalizePacked(input.subarray(i, i + 128));
  assert.deepEqual(Buffer.from(normalized), reference.stdout.subarray(i, i + 128), `firmware decoder differs for record ${i / 128}`);
  assert.deepEqual(Buffer.from(normalizePacked(normalized)), Buffer.from(normalized));
}
console.log('DX7 normalization matches firmware decoder and packer for 256 varied voices');
