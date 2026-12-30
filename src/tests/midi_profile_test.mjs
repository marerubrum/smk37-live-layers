// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";

runInThisContext(readFileSync(new URL("../web/sim/midi-profile.js", import.meta.url), "utf8"));
const api = globalThis.FMLiveMidiProfiles;
const defaults = api.defaults();
assert.equal(defaults.schema, 3);
assert.equal(defaults.profiles.length, 4);
for (const profile of defaults.profiles) {
  assert.equal(profile.pad.assignments.length, 16);
  assert.equal(profile.knobs.length, 14);
  assert.equal(profile.faders.length, 8);
  assert.equal(api.validProfile(profile), true);
}

const legacy = api.load(null, { keys: 2, pads: 8, faders: [30, 31, 32, 33] });
assert.equal(legacy.profiles[0].key.channel, 3);
assert.equal(legacy.profiles[0].pad.channel, 9);
assert.equal(legacy.profiles[0].pad.assignments[0].channel, 9);
assert.deepEqual(legacy.profiles[0].faders.slice(0, 4).map((x) => x.cc), [30, 31, 32, 33]);
assert.equal(legacy.profiles[1].faders[0].cc, 20);

const saved = api.defaults();
saved.profiles[2].knobs[9].cc = 55;
saved.selected = 2;
const restored = api.load(saved, null);
assert.equal(restored.selected, 2);
assert.equal(restored.profiles[2].knobs[9].cc, 55);
assert.notEqual(restored.profiles[2], saved.profiles[2], "loaded data is detached from storage input");

const schema2 = api.defaults();
schema2.schema = 2;
for (const profile of schema2.profiles) {
  profile.pad.notes = profile.pad.assignments.map((x) => ({ note: x.number, channel: x.channel }));
  delete profile.pad.assignments;
  delete profile.key.behavior;
  for (const x of [...profile.knobs, ...profile.faders, profile.master, profile.pedal, profile.mod, profile.pitch]) delete x.behavior;
}
const migrated2 = api.load(schema2, null);
assert.equal(migrated2.schema, 3);
assert.equal(migrated2.profiles[0].pad.assignments[0].number, 36);
assert.equal(migrated2.profiles[0].pad.assignments[0].behavior, "note");

for (const [mutate, label] of [
  [(p) => { p.key.channel = 17; }, "MIDI channel limit"],
  [(p) => { p.pad.assignments[0].number = 128; }, "pad note limit"],
  [(p) => { p.knobs[0].cc = 120; }, "reserved CC limit"],
  [(p) => { p.pedal.behavior = "absolute-cc"; }, "pedal behavior"],
  [(p) => { p.pad.assignments[0].behavior = "relative-cc"; }, "unsupported pad behavior"],
  [(p) => { p.faders.pop(); }, "control count"],
]) {
  const invalid = api.defaults();
  mutate(invalid.profiles[0]);
  assert.equal(api.validProfile(invalid.profiles[0]), false, label);
}

assert.match(api.summary(defaults.profiles[0]), /Pads \(nota\/canal\)/);
console.log("MIDI profile model: defaults, limits, legacy migration, and local restore OK");
