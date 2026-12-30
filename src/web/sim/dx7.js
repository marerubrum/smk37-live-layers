// SPDX-License-Identifier: GPL-3.0-only
// Strict Yamaha DX7 single-voice and 32-voice bank parser.
(function (root) {
  function parse(bytes) {
    const b = Uint8Array.from(bytes);
    if (b.length < 8 || b[0] !== 0xf0 || b[1] !== 0x43 || b[2] > 15 || b[b.length - 1] !== 0xf7) throw Error("Invalid DX7 SysEx header");
    const packed = b[3] === 9 && b[4] === 0x20 && b[5] === 0;
    const single = b[3] === 0 && b[4] === 1 && b[5] === 0x1b;
    const size = packed ? 4096 : single ? 155 : 0;
    if (!size || b.length !== size + 8) throw Error("Expected one DX7 voice or a 32-voice bank");
    let sum = 0;
    for (let i = 6; i < 6 + size; i++) { if (b[i] > 127) throw Error("Invalid data byte"); sum += b[i]; }
    if (((sum + b[6 + size]) & 127) !== 0 || b[6 + size] > 127) throw Error("DX7 checksum mismatch");
    const length = packed ? 128 : 155, voices = [];
    for (let i = 0; i < size; i += length) {
      const data = b.slice(6 + i, 6 + i + length), n = packed ? 118 : 145;
      const name = Array.from(data.slice(n, n + 10), (x) => x >= 32 && x <= 126 ? String.fromCharCode(x) : " ").join("").trim() || `Voice ${voices.length + 1}`;
      voices.push({ name, packed, data: Array.from(data) });
    }
    return voices;
  }
  function packVoice(voice) {
    if (!Array.isArray(voice) || voice.length !== 155 || voice.some((x) => !Number.isInteger(x) || x < 0 || x > 127)) throw Error("Expected one unpacked DX7 voice");
    const opMax = [99,99,99,99,99,99,99,99,99,99,99,3,3,7,3,7,99,1,31,99,14];
    const globalMax = [99,99,99,99,99,99,99,99,31,7,1,99,99,99,99,1,5,7,48];
    for (let i = 0; i < 155; i++) {
      const max = i < 126 ? opMax[i % 21] : i < 145 ? globalMax[i - 126] : 126;
      const min = i >= 145 ? 32 : 0;
      if (voice[i] < min || voice[i] > max) throw Error("DX7 voice parameter out of range");
    }
    const out = new Uint8Array(128);
    for (let k = 0; k < 6; k++) {
      const v = voice.slice(k * 21, k * 21 + 21), b = k * 17;
      for (let i = 0; i < 11; i++) out[b + i] = v[i];
      out[b + 11] = v[11] | (v[12] << 2); out[b + 12] = v[13] | (v[20] << 3);
      out[b + 13] = v[14] | (v[15] << 2); out[b + 14] = v[16];
      out[b + 15] = v[17] | (v[18] << 1); out[b + 16] = v[19];
    }
    for (let i = 0; i < 9; i++) out[102 + i] = voice[126 + i];
    out[111] = voice[135] | (voice[136] << 3);
    for (let i = 0; i < 4; i++) out[112 + i] = voice[137 + i];
    out[116] = voice[141] | (voice[142] << 1) | (voice[143] << 4); out[117] = voice[144];
    for (let i = 0; i < 10; i++) out[118 + i] = voice[145 + i];
    return out;
  }
  // Match the firmware's decoder, including its treatment of unused bits and
  // out-of-range values, so the packed record survives its round-trip check.
  function normalizePacked(record) {
    if (!record || record.length !== 128 || Array.from(record).some((x) => !Number.isInteger(x) || x < 0 || x > 127)) throw Error("Invalid packed DX7 voice");
    const v = Array(155).fill(0), opMax = [99,99,99,99,99,99,99,99,99,99,99,3,3,7,3,7,99,1,31,99,14];
    const globalMax = [99,99,99,99,99,99,99,99,31,7,1,99,99,99,99,1,5,7,48];
    for (let k = 0; k < 6; k++) {
      const b = k * 17, d = k * 21;
      for (let i = 0; i < 11; i++) v[d+i] = record[b+i];
      v[d+11] = record[b+11] & 3; v[d+12] = (record[b+11] >> 2) & 3;
      v[d+13] = record[b+12] & 7; v[d+20] = (record[b+12] >> 3) & 15;
      v[d+14] = record[b+13] & 3; v[d+15] = (record[b+13] >> 2) & 7;
      v[d+16] = record[b+14]; v[d+17] = record[b+15] & 1;
      v[d+18] = (record[b+15] >> 1) & 31; v[d+19] = record[b+16];
    }
    for (let i = 0; i < 9; i++) v[126+i] = record[102+i];
    v[134] &= 31; v[135] = record[111] & 7; v[136] = (record[111] >> 3) & 1;
    for (let i = 0; i < 4; i++) v[137+i] = record[112+i];
    v[141] = record[116] & 1; v[142] = (record[116] >> 1) & 7; v[143] = (record[116] >> 4) & 7; v[144] = record[117];
    for (let i = 0; i < 10; i++) v[145+i] = record[118+i];
    for (let i = 0; i < 145; i++) v[i] = Math.min(v[i], i < 126 ? opMax[i % 21] : globalMax[i-126]);
    for (let i = 145; i < 155; i++) if (v[i] < 32 || v[i] > 126) v[i] = 32;
    return packVoice(v);
  }
  if (typeof module !== "undefined") module.exports = { parse, packVoice, normalizePacked };
  else root.DX7File = { parse, packVoice, normalizePacked };
})(globalThis);
