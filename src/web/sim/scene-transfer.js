// SPDX-License-Identifier: GPL-3.0-only
(function (root) {
  "use strict";
  async function encode(scene, patches, voiceSlots, resolveVoice, master = 724) {
    const clean = root.FMPerformance.validate(scene), bytes = new Uint8Array(89);
    const put32 = (at, value) => { for (let b = 0; b < 4; b++) bytes[at + b] = (value >>> (8 * b)) & 255; };
    if (!Number.isInteger(master) || master < 0 || master > 1023) throw Error("Volume geral inválido.");
    bytes[0] = 3;
    bytes.set([clean.chorus.rate, clean.chorus.depth, clean.chorus.mix, 3, 50, 70, 127, 80, 60, 20, 127], 64);
    bytes[75] = master & 255; bytes[76] = (master >>> 8) | (26 << 2);
    bytes[21] = 64; bytes[42] = 120; bytes[63] = 60;
    for (let p = 0; p < 3; p++) {
      const layer = clean.layers[p], at = 1 + p * 21;
      const patch = patches.find((candidate) => candidate.id === layer.patch);
      if (!patch) throw Error(`${["EP1", "EP2", "PAD"][p]} usa um timbre desconhecido.`);
      let id = layer.patch, revision = 0;
      if (layer.dx7) {
        if (patch.engine !== 6) throw Error(`O timbre DX7 em ${["EP1", "EP2", "PAD"][p]} precisa de uma camada FM6.`);
        const slot = voiceSlots[p];
        if (slot !== null && (!Number.isInteger(slot) || slot < 0 || slot >= 48)) throw Error(`Espaço DX7 inválido em ${["EP1", "EP2", "PAD"][p]}.`);
        const packed = layer.dx7.packed ? Uint8Array.from(layer.dx7.data) : Uint8Array.from(root.DX7File.packVoice(layer.dx7.data));
        const physical = await resolveVoice(slot, packed);
        id = 0x8000 + (slot === null ? physical.slot : slot); revision = physical.revision;
      }
      if (layer.pan < -64 || layer.pan > 63) throw Error(`${["EP1", "EP2", "PAD"][p]} pan deve ficar entre -64 e +63 para o formato do teclado.`);
      bytes[at] = id & 255; bytes[at + 1] = id >>> 8;
      if (layer.dx7) bytes.set([64, 64, 0, 7], at + 2);
      else if (Array.isArray(patch.tweaks) && patch.tweaks.length === 4) bytes.set(patch.tweaks, at + 2);
      bytes[at + 6] = layer.chorus; bytes[at + 7] = layer.delay; bytes[at + 8] = 0; bytes[at + 9] = layer.reverb;
      bytes[at + 10] = 0; bytes[at + 11] = 0; bytes[at + 12] = 10; bytes[at + 13] = layer.volume;
      bytes[at + 14] = 3 | (layer.octave & 7) << 5; bytes[at + 15] = layer.enabled ? 1 : 0;
      bytes[at + 16] = layer.pan & 255; bytes[at + 17] = layer.cents & 255; bytes[at + 18] = (layer.cents >> 8) & 255;
      bytes[at + 19] = p === 2 ? clean.padCutoff : 127;
      put32(77 + p * 4, revision);
    }
    return bytes;
  }
  root.FMLiveSceneTransfer = { encode };
})(globalThis);
