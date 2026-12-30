// SPDX-License-Identifier: GPL-3.0-only
(function (root) {
  const integer = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
  const voice = (v) => v && typeof v.name === "string" && v.name.length <= 64 && typeof v.packed === "boolean" && Array.isArray(v.data) && v.data.length === (v.packed ? 128 : 155) && v.data.every((n) => integer(n, 0, 127));
  const layer = (v) => v && integer(v.patch, 1, 65535) && typeof v.enabled === "boolean" && integer(v.volume, 0, 99) && integer(v.pan, -64, 64) && integer(v.octave, -2, 2) && integer(v.cents, -50, 50) && [v.chorus, v.delay, v.reverb].every((n) => integer(n, 0, 127)) && (v.dx7 === null || voice(v.dx7)) && Array.isArray(v.bank) && v.bank.length <= 32 && v.bank.every(voice) && integer(v.bankIndex, 0, Math.max(0, v.bank.length - 1));
  const defaultPad = () => ({ patch: 105, enabled: false, volume: 80, pan: 0, octave: 0, cents: 0, chorus: 0, delay: 0, reverb: 0, dx7: null, bank: [], bankIndex: 0 });
  function validate(v) {
    if (!v || !Array.isArray(v.layers) || !v.chorus || ![v.chorus.rate, v.chorus.depth, v.chorus.mix].every((n) => integer(n, 0, 127))) throw Error("Invalid performance file");
    if (v.version === 1 && v.layers.length === 2 && v.layers.every(layer)) return JSON.parse(JSON.stringify({ ...v, version: 4, layers: [...v.layers, defaultPad()], padCutoff: 127 }));
    if (v.version === 2 && v.layers.length === 4 && v.layers.slice(0, 2).every(layer) && v.layers[2] === null && v.layers[3] === null) return JSON.parse(JSON.stringify({ ...v, version: 4, layers: [...v.layers.slice(0, 2), defaultPad()], padCutoff: 127 }));
    if (v.version === 3 && v.layers.length === 3 && v.layers.every(layer)) return JSON.parse(JSON.stringify({ ...v, version: 4, padCutoff: 127 }));
    if (v.version !== 4 || v.layers.length !== 3 || !v.layers.every(layer) || !integer(v.padCutoff, 0, 127)) throw Error("Invalid performance file");
    return JSON.parse(JSON.stringify(v));
  }
  if (typeof module !== "undefined") module.exports = { validate };
  else root.FMPerformance = { validate };
})(globalThis);
