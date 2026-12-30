import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { instance } = await WebAssembly.instantiate(readFileSync(new URL('../build/sim-site/lgs.wasm', import.meta.url)), {});
const e = instance.exports;
const run = ms => { for (let i = 0; i < ms; i += 2) e.sim_render(88); };
const button = b => { e.sim_button(b, 1); run(20); e.sim_button(b, 0); run(20); };
const pad = p => { e.sim_pad(p, 100); run(20); e.sim_pad(p, 0); run(20); };
const enc = (i, n) => { e.sim_enc(i, n); run(30); };
assert.equal(e.sim_init(44100), 0);
e.sim_fm_layers_begin(); run(50);
assert.equal(e.sim_leds_buttons() & 3, 2, 'performance: FADER BANK on, KNOB BANK off');
enc(1, 1); // select EP2
const before = [0,1,2].map(i => e.sim_line(i, 0));
let volume = e.sim_line(1, 3);
button(0);
assert.equal(e.sim_ui(1), 6, 'catalog opens as overlay');
assert.equal(e.sim_leds_buttons() & 3, 1, 'catalog: KNOB BANK on, FADER BANK off');
assert.equal(e.sim_catalog(0), 1, 'destination is selected EP2');
button(5); assert.equal(e.sim_ui(13), 1, 'OCT+ raises catalog audition octave');
button(4); assert.equal(e.sim_ui(13), 0, 'OCT- lowers catalog audition octave');
button(4); button(4); button(4); assert.equal(e.sim_ui(13), -2, 'octave respects lower limit');
e.sim_button(4, 1); e.sim_button(5, 1); run(20); e.sim_button(4, 0); e.sim_button(5, 0); run(20);
assert.equal(e.sim_ui(13), 0, 'both octave buttons return to center');
enc(0, 1);
const selected = e.sim_catalog(3);
assert.notEqual(selected, before[1]);
assert.deepEqual([0,1,2].map(i => e.sim_line(i, 0)), before, 'audition does not mutate performance');
assert.equal(e.sim_line(1, 3), volume);
e.sim_fader(1, volume); run(30);
e.sim_fader(1, volume - 5); run(30);
volume -= 5;
assert.equal(e.sim_line(1, 3), volume, 'layer fader remains active while auditioning');
e.sim_key(10, 1); run(100);
assert.equal(e.sim_part(0, 5), 0, 'other layers are silent in catalog');
assert.ok(e.sim_part(1, 5) > 0, 'only target layer plays');
e.sim_key(10, 0); run(50);
button(13);
assert.equal(e.sim_ui(1), 6, 'PARA does not close the catalog');
button(1); // cancel
assert.deepEqual([0,1,2].map(i => e.sim_line(i, 0)), before);
assert.equal(e.sim_ui(1), 0);
assert.equal(e.sim_leds_buttons() & 3, 2, 'cancel restores performance LEDs');
button(0); enc(0, 1); const confirmed = e.sim_catalog(3); button(0);
assert.equal(e.sim_line(1, 0), confirmed, 'confirm assigns to target');
assert.equal(e.sim_leds_buttons() & 3, 2, 'confirm restores performance LEDs');
assert.equal(e.sim_line(1, 3), volume);
assert.equal(e.sim_line(0, 0), before[0]);
button(0); const first = e.sim_catalog(2); enc(1, 1);
assert.notEqual(e.sim_catalog(2), first, 'K2 moves 16-slot groups');
pad(2); assert.equal(e.sim_catalog(2) % 16, 2, 'pad selects within group');
const id = e.sim_catalog(3);
const present = () => Array.from({length:128}, (_, i) => e.sim_fav(i)).filter(v => v === id).length;
const wasFavorite = present() > 0;
button(17); assert.equal(present() > 0, !wasFavorite, 'REC toggles favorite');
button(17); assert.equal(present() > 0, wasFavorite, 'REC toggles favorite back');
button(1);
// Installed DX7 slots are listed even when they are not favorites.
assert.equal(e.sim_catalog_seed_dx7(7), 1);
button(0);
for (let i = 0; i < 16 && e.sim_catalog(1) !== 16; i++) button(3);
assert.equal(e.sim_catalog(1), 16);
assert.equal(e.sim_catalog(5), 1);
assert.equal(e.sim_catalog(3), 0x8000 + 7);
button(0);
assert.equal(e.sim_line(1, 0), 0x8000 + 7, 'DX7 is assignable to the layer');
// A knob event arriving with the confirmation release must not be interpreted
// as a performance shortcut and replace the just-confirmed patch with a favorite.
e.sim_fm_layers_begin(); run(30);
button(0); button(3);
const targetLayer = e.sim_catalog(0), desired = e.sim_catalog(3);
assert.ok(desired > 0 && e.sim_catalog(1) !== 1);
e.sim_button(0, 1); run(20);
e.sim_enc(targetLayer, 1); e.sim_button(0, 0); run(30);
assert.equal(e.sim_line(targetLayer, 0), desired, 'simultaneous encoder event must not overwrite confirmation');
for (let layer = 0; layer < 3; layer++) {
  for (let category = 2; category <= 15; category++) {
    e.sim_fm_layers_begin(); run(30);
    pad(12 + layer); pad(12 + layer); // select the layer without changing its patch
    const unchanged = [0,1,2].map(i => e.sim_line(i, 0));
    button(0);
    for (let attempts = 0; attempts < 16 && e.sim_catalog(1) !== category; attempts++) button(3);
    assert.equal(e.sim_catalog(1), category);
    const id = e.sim_catalog(3);
    assert.ok(id, `category ${category} contains a patch`);
    button(0);
    assert.equal(e.sim_line(layer, 0), id, `category ${category} confirms to layer ${layer}`);
    for (let other = 0; other < 3; other++) if (other !== layer) assert.equal(e.sim_line(other, 0), unchanged[other]);
  }
}
// Exercise unfavorited factory voices via both catalog encoders and pads.
for (let layer = 0; layer < 3; layer++) {
  for (const pickWithPad of [false, true]) {
    e.sim_fm_layers_begin(); run(40);
    if (layer === 2) { assert.equal(e.sim_fm_layer(2, e.sim_line(2, 0), 1, 80, 0, 0, 0), 1); run(30); }
    pad(12 + layer); pad(12 + layer);
    button(0);
    for (let guard = 0; guard < 100; guard++) {
      const id = e.sim_catalog(3);
      const isFavorite = Array.from({length:128}, (_, i) => e.sim_fav(i)).includes(id);
      if (id && !isFavorite && id !== e.sim_line(layer, 0)) break;
      enc(0, 1);
    }
    if (pickWithPad) {
      const base = Math.floor(e.sim_catalog(2) / 16) * 16;
      let found = false;
      for (let p = 0; p < 16; p++) {
        if (base + p >= e.sim_catalog(5)) break;
        pad(p);
        const id = e.sim_catalog(3);
        if (id && id !== e.sim_line(layer, 0) && !Array.from({length:128}, (_, i) => e.sim_fav(i)).includes(id)) { found = true; break; }
      }
      assert.ok(found, 'pad selected an unfavorited factory patch');
    }
    const expected = e.sim_catalog(3);
    assert.ok(expected && !Array.from({length:128}, (_, i) => e.sim_fav(i)).includes(expected), 'test patch is not a favorite');
    const preview = e.sim_part(layer, 13);
    button(0); run(300);
    assert.equal(e.sim_line(layer, 0), expected, 'unfavorited patch assigned to selected layer');
    assert.equal(e.sim_part(layer, 13), preview, 'part retains the auditioned sound after confirmation');
    e.sim_key(10, 1); run(100);
    assert.ok(e.sim_part(layer, 5) > 0, 'confirmed layer produces a voice');
    e.sim_key(10, 0); run(30);
    const favoriteSet = new Set(Array.from({length:128}, (_, i) => e.sim_fav(i)));
    enc(layer, 1);
    assert.ok(favoriteSet.has(e.sim_line(layer, 0)), 'performance knob still selects favorites');
  }
}
console.log('S01 catalog: audition, isolated routing, cancel, confirm, navigation, favorites and DX7 OK');
