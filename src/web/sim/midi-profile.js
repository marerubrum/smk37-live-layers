// SPDX-License-Identifier: GPL-3.0-only
(function (root) {
  "use strict";

  const SCHEMA = 3;
  const PROFILE_COUNT = 4;
  const DEFAULT_CURVE = 0;
  const CHANNEL_OK = (v) => Number.isInteger(v) && v >= 1 && v <= 16;
  const NOTE_OK = (v) => Number.isInteger(v) && v >= 0 && v <= 127;
  const CC_OK = (v) => Number.isInteger(v) && v >= 0 && v <= 119;
  const CURVE_OK = (v) => Number.isInteger(v) && v >= 0 && v <= 3;

  function createProfile(index) {
    return {
      name: `Perfil ${String.fromCharCode(65 + index)}`,
      key: { behavior: "note", channel: 1, baseNote: 48, curve: DEFAULT_CURVE },
      pad: {
        channel: 10,
        curve: DEFAULT_CURVE,
        assignments: Array.from({ length: 16 }, (_, i) => ({ behavior: "note", number: 36 + i, channel: 10 })),
      },
      knobs: Array.from({ length: 14 }, (_, i) => ({ behavior: "absolute-cc", cc: i < 7 ? 70 + i : 102 + i - 7, channel: 1 })),
      faders: Array.from({ length: 8 }, (_, i) => ({ behavior: "absolute-cc", cc: 20 + i, channel: 1 })),
      master: { behavior: "absolute-cc", cc: 7, channel: 1 },
      pedal: { behavior: "momentary-cc", cc: 64, channel: 1 },
      mod: { behavior: "absolute-cc", cc: 1, channel: 1 },
      pitch: { behavior: "pitch-bend", channel: 1 },
    };
  }

  function defaults() {
    return { schema: SCHEMA, selected: 0, profiles: Array.from({ length: PROFILE_COUNT }, (_, i) => createProfile(i)) };
  }

  function validPad(entry) {
    return !!entry && CHANNEL_OK(entry.channel) &&
      ((entry.behavior === "note" && NOTE_OK(entry.number)) ||
       ((entry.behavior === "momentary-cc" || entry.behavior === "toggle-cc") && CC_OK(entry.number)) ||
       (entry.behavior === "disabled" && NOTE_OK(entry.number)));
  }

  function validControl(entry, allowed = ["absolute-cc"]) {
    return !!entry && CHANNEL_OK(entry.channel) && allowed.includes(entry.behavior) &&
      (entry.behavior === "disabled" || CC_OK(entry.cc));
  }

  function migrateV2(raw) {
    const next = JSON.parse(JSON.stringify(raw));
    next.schema = SCHEMA;
    for (const p of next.profiles) {
      p.pad.assignments = (p.pad.notes || []).map((x) => ({ behavior: "note", number: x.note, channel: x.channel }));
      delete p.pad.notes;
      p.key.behavior = "note";
      for (const x of p.knobs) x.behavior = x.behavior || "absolute-cc";
      for (const x of p.faders) x.behavior = x.behavior || "absolute-cc";
      p.master.behavior = p.master.behavior || "absolute-cc";
      p.pedal.behavior = p.pedal.behavior || "momentary-cc";
      p.mod.behavior = p.mod.behavior || "absolute-cc";
      p.pitch.behavior = "pitch-bend";
    }
    return next;
  }

  function validProfile(p) {
    return !!p && typeof p.name === "string" && p.name.trim().length > 0 && p.name.length <= 24 &&
      p.key && p.key.behavior === "note" && CHANNEL_OK(p.key.channel) && Number.isInteger(p.key.baseNote) && p.key.baseNote >= 0 && p.key.baseNote <= 91 && CURVE_OK(p.key.curve) &&
      p.pad && CHANNEL_OK(p.pad.channel) && CURVE_OK(p.pad.curve) && Array.isArray(p.pad.assignments) && p.pad.assignments.length === 16 && p.pad.assignments.every(validPad) &&
      Array.isArray(p.knobs) && p.knobs.length === 14 && p.knobs.every((x) => validControl(x, ["absolute-cc", "relative-cc", "disabled"])) &&
      Array.isArray(p.faders) && p.faders.length === 8 && p.faders.every((x) => validControl(x, ["absolute-cc", "disabled"])) &&
      validControl(p.master) && validControl(p.pedal, ["momentary-cc", "disabled"]) && validControl(p.mod) && p.pitch && p.pitch.behavior === "pitch-bend" && CHANNEL_OK(p.pitch.channel);
  }

  function fromLegacy(legacy) {
    const c = defaults();
    const p = c.profiles[0];
    if (legacy && Number.isInteger(legacy.keys) && legacy.keys >= 0 && legacy.keys < 16) p.key.channel = legacy.keys + 1;
    if (legacy && Number.isInteger(legacy.pads) && legacy.pads >= 0 && legacy.pads < 16) {
      p.pad.channel = legacy.pads + 1;
      for (const item of p.pad.assignments) item.channel = p.pad.channel;
    }
    if (legacy && Array.isArray(legacy.faders) && legacy.faders.length === 4) {
      for (let i = 0; i < 4; i++) if (CC_OK(legacy.faders[i])) p.faders[i].cc = legacy.faders[i];
    }
    return c;
  }

  function load(raw, legacy) {
    if (raw && raw.schema === SCHEMA - 1 && Number.isInteger(raw.selected) && raw.selected >= 0 && raw.selected < PROFILE_COUNT && Array.isArray(raw.profiles) && raw.profiles.length === PROFILE_COUNT) {
      try {
        const migrated = migrateV2(raw);
        if (migrated.profiles.every(validProfile)) return migrated;
      } catch (_) {}
    }
    if (raw && raw.schema === SCHEMA && Number.isInteger(raw.selected) && raw.selected >= 0 && raw.selected < PROFILE_COUNT &&
        Array.isArray(raw.profiles) && raw.profiles.length === PROFILE_COUNT && raw.profiles.every(validProfile)) {
      return JSON.parse(JSON.stringify(raw));
    }
    return fromLegacy(legacy);
  }

  function summary(p) {
    if (!validProfile(p)) return "Perfil inválido";
    const faders = p.faders.map((x) => x.cc).join("/");
    const knobsA = p.knobs.slice(0, 7).map((x) => x.cc).join("/");
    const knobsB = p.knobs.slice(7).map((x) => x.cc).join("/");
    const pads = p.pad.assignments.map((x) => `${x.behavior}:${x.number}/ch${x.channel}`).join(" ");
    return `Teclas: canal ${p.key.channel}, base ${p.key.baseNote}. Pads (nota/canal): ${pads}. Knobs CC ${knobsA} | ${knobsB}. Faders CC ${faders}. K8 controla o volume de saída; pedal CC${p.pedal.cc}; mod CC${p.mod.cc}; pitch bend canal ${p.pitch.channel}.`;
  }

  root.FMLiveMidiProfiles = { SCHEMA, PROFILE_COUNT, createProfile, defaults, validProfile, load, summary };
})(globalThis);
