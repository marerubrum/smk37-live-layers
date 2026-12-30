// SPDX-License-Identifier: GPL-3.0-only
const assert = require("node:assert/strict");
const { validate } = require("../web/sim/performance.js");
const voice = { name: "EP", packed: false, data: Array(155).fill(0) };
const layer = { patch: 30, enabled: true, volume: 80, pan: 0, octave: 0, cents: 0, chorus: 0, delay: 0, reverb: 0, dx7: voice, bank: [voice], bankIndex: 0 };
const scene = { version: 1, layers: [layer, layer], chorus: { rate: 40, depth: 50, mix: 127 } };
const copy = validate(scene); copy.layers[0].volume = 10;
assert.equal(scene.layers[0].volume, 80, "validated performance is independent of the source");
assert.equal(copy.version, 4); assert.equal(copy.padCutoff, 127); assert.equal(copy.layers.length, 3); assert.equal(copy.layers[2].enabled, false); assert.equal(copy.layers[2].chorus, 0);
assert.equal(scene.version, 1); assert.equal(scene.layers.length, 2, "migration leaves original data untouched");
assert.equal(validate(copy).layers.length, 3);
const v2 = { ...scene, version: 2, layers: [layer, layer, null, null] };
assert.equal(validate(v2).layers[2].enabled, false);
const v3 = { ...scene, version: 3, layers: [layer,layer,layer] };
assert.equal(validate(v3).padCutoff, 127);
for (const change of [
  (s) => { s.version = 3; },
  (s) => { s.layers[0].pan = 65; },
  (s) => { s.layers[0].bankIndex = 1; },
  (s) => { s.layers[0].dx7.data[3] = 128; },
  (s) => { s.chorus.mix = -1; },
]) {
  const bad = JSON.parse(JSON.stringify(scene)); change(bad);
  assert.throws(() => validate(bad), /Invalid performance/);
}
const reserved = { ...v2, layers: [layer, layer, layer, null] };
assert.throws(() => validate(reserved), /Invalid performance/, "unsupported third layer is never silently discarded");
const badCutoff = validate(v3); badCutoff.padCutoff = 128;
assert.throws(() => validate(badCutoff), /Invalid performance/);
console.log("Performance: version, ranges, voice data and isolation OK");
