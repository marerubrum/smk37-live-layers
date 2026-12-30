// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const profileSource = readFileSync(new URL("../web/sim/midi-profile.js", import.meta.url), "utf8");
const editorSource = readFileSync(new URL("../web/sim/midi-editor.js", import.meta.url), "utf8");
const storage = new Map();

function page() {
  const elements = new Map();
  const listeners = {};
  const get = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      id: selector.slice(1), value: "", innerHTML: "", textContent: "", dataset: {}, handlers: {},
      addEventListener(type, fn) { this.handlers[type] = fn; },
      matches(selectorText) { return selectorText === "[data-midi-path]" && !!this.dataset.midiPath; },
    });
    return elements.get(selector);
  };
  const document = {
    querySelector: get,
    addEventListener(type, fn) { listeners[type] = fn; },
  };
  const localStorage = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
  };
  const context = { document, localStorage, console, JSON, Number, String, Array };
  runInNewContext(profileSource, context);
  runInNewContext(editorSource, context);
  return { get, listeners };
}

const ui = page();
assert.match(ui.get("#midiPadsTable").innerHTML, /Pad 16/);
assert.match(ui.get("#midiPadsTable").innerHTML, /CC momentâneo/);
assert.match(ui.get("#midiKnobsTable").innerHTML, /Banco/);
assert.match(ui.get("#midiFadersTable").innerHTML, /CC absoluto/);
assert.match(ui.get("#midiProfilePreview").textContent, /prévia local; ainda não enviado/);

const channel = ui.get("#midiKeyChannel");
channel.value = "4";
ui.listeners.change({ target: channel });
let saved = JSON.parse(storage.get("smk-fm-live-midi-profiles-v03"));
assert.equal(saved.profiles[0].key.channel, 4);

const padNote = ui.get("#midiPadsTable");
padNote.matches = () => true;
padNote.dataset.midiPath = "pad.assignments.0.number";
padNote.value = "40";
ui.listeners.change({ target: padNote });
saved = JSON.parse(storage.get("smk-fm-live-midi-profiles-v03"));
assert.equal(saved.profiles[0].pad.assignments[0].number, 40);
padNote.dataset.midiPath = "pad.assignments.0.behavior";
padNote.value = "momentary-cc";
ui.listeners.change({ target: padNote });
saved = JSON.parse(storage.get("smk-fm-live-midi-profiles-v03"));
assert.equal(saved.profiles[0].pad.assignments[0].behavior, "momentary-cc");

const selector = ui.get("#midiProfileSelect");
selector.value = "2";
ui.listeners.change({ target: selector });
const name = ui.get("#midiProfileName");
name.value = "Stage B";
ui.listeners.change({ target: name });
saved = JSON.parse(storage.get("smk-fm-live-midi-profiles-v03"));
assert.equal(saved.selected, 2);
assert.equal(saved.profiles[2].name, "Stage B");

const reloaded = page();
assert.equal(reloaded.get("#midiProfileSelect").value, "2");
assert.equal(reloaded.get("#midiProfileName").value, "Stage B");
assert.equal(reloaded.get("#midiKeyChannel").value, 1);
console.log("MIDI profile editor: local edits, profile selection, and reload persistence OK");
