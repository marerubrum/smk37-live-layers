// SPDX-License-Identifier: GPL-3.0-only
(function (root) {
  "use strict";
  const integer = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const bytes = (a, n, max = 255) => Array.isArray(a) && a.length === n && a.every(x => integer(x, 0, max));
  const signed = n => n > 127 ? n - 256 : n;
  function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return (c ^ 0xffffffff) >>> 0; }
  function voices(v) {
    if (!Array.isArray(v) || v.length > 48) throw Error("Lista de vozes inválida.");
    const seen = new Set();
    for (const x of v) {
      if (!x || !integer(x.slot, 0, 47) || seen.has(x.slot) || !bytes(x.data, 128, 127)) throw Error("Voz ou posição DX7 inválida.");
      seen.add(x.slot);
    }
  }
  function preset(record) {
    if (!bytes(record, 89) || (record[0] !== 2 && record[0] !== 3)) throw Error("Preset inválido.");
    for (let p = 0; p < 3; p++) {
      const a = 1 + p * 21, flags = record[a + 14], ob = flags >> 5 & 7, oct = ob > 3 ? ob - 8 : ob;
      const raw = record[a + 17] | record[a + 18] << 8, cents = raw > 32767 ? raw - 65536 : raw;
      const id = record[a] | record[a+1] << 8, revision = record.slice(77+p*4,81+p*4).some(Boolean);
      const reserved = record[a+20];
      const invalidExtra = record[0] === 2 ? (p === 0 ? reserved > 15 : reserved !== 0) : (p === 0 ? reserved > 127 : p === 1 ? !integer(reserved,40,240) : reserved > 127);
      if (record.slice(a+2,a+10).some(n => n > 127) || record[a+10] > 128 || record[a+11] > 10 || record[a+12] > 10 || record[a+11] > record[a+12] || record[a+13] > 127 || (flags >> 2 & 7) >= 6 || !integer(oct,-2,2) || record[a+15] > 1 || !integer(signed(record[a+16]),-64,63) || !integer(cents,-100,100) || record[a+19] > 127 || invalidExtra || (!(id >= 0x8000 && id < 0x8030) && revision)) throw Error("Camada de preset inválida.");
    }
    if (record.slice(64,75).some(n => n > 127) || record[67] > 6 || (record[75] | (record[0] === 3 ? record[76] & 3 : record[76]) << 8) > 1023) throw Error("Efeitos ou volume do preset inválidos.");
  }
  function upgradePreset(record) {
    preset(record);
    const out = record.slice();
    if (out[0] === 2) { out[0] = 3; out[21] |= 64; out[42] = 120; out[63] = 60; out[76] = (out[76] & 3) | (26 << 2); }
    return out;
  }
  function validate(input, kind) {
    const b = typeof input === "string" ? JSON.parse(input) : input;
    if (!b || b.format !== "smk-fm-live-library" || (kind === "presets" ? b.version !== 3 : b.version !== 1) || b.kind !== kind) throw Error("Arquivo de backup incompatível.");
    voices(b.voices);
    if (kind === "favorites") {
      if (!Array.isArray(b.favorites) || b.favorites.length !== 128 || !b.favorites.every(x => integer(x, 0, 65535))) throw Error("Lista de favoritos inválida.");
      for (const id of b.favorites) if (id >= 0x8000 && id < 0x8030 && !b.voices.some(v => v.slot === id - 0x8000)) throw Error("Backup não contém um DX7 referenciado.");
    } else if (kind === "presets") {
      if (!Array.isArray(b.presets) || b.presets.length !== 16) throw Error("Backup de presets incompleto.");
      const seen = new Set();
      for (const item of b.presets) {
        if (!item || !integer(item.slot,0,15) || seen.has(item.slot) || typeof item.stale !== "boolean" || !integer(item.crc,0,0xffffffff)) throw Error("Posição de preset inválida.");
        seen.add(item.slot); preset(item.data);
        if (crc32(item.data) !== item.crc) throw Error("Checksum de preset inválido.");
        for (let p=0;p<3;p++) { const at=1+21*p, id=item.data[at] | item.data[at+1]<<8; if (!item.stale && id>=0x8000 && id<0x8030 && !b.voices.some(v=>v.slot===id-0x8000)) throw Error("Backup não contém um DX7 usado pelo preset."); }
      }
    } else if (kind !== "dx7") throw Error("Tipo de backup inválido.");
    return JSON.parse(JSON.stringify(b));
  }
  const api = { validate, preset, upgradePreset, crc32 };
  if (typeof module !== "undefined") module.exports = api; else root.FMLibraryBackup = api;
})(globalThis);
