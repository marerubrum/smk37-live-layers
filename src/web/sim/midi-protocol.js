// SPDX-License-Identifier: GPL-3.0-only
(function (root) {
  "use strict";

  const CMD = Object.freeze({ CAPABILITIES: 0x20, CAPABILITIES_REPLY: 0x21, BEGIN: 0x22, DATA: 0x23, FINISH: 0x24, APPLY: 0x25, SAVE: 0x26, ACK: 0x27, ABORT: 0x28, READ_PROFILE: 0x29, PROFILE_DATA: 0x2a,
    VOICE_CAPABILITIES: 0x40, VOICE_CAPABILITIES_REPLY: 0x41, VOICE_INSPECT: 0x42, VOICE_INFO: 0x43, VOICE_BEGIN: 0x44, VOICE_DATA: 0x45, VOICE_FINISH: 0x46, VOICE_COMMIT: 0x47, VOICE_ABORT: 0x48, VOICE_READ: 0x49, VOICE_READ_DATA: 0x4a,
    DEBUG_READ: 0x53, DEBUG_REPLY: 0x54, CPU_SESSION: 0x59, CPU_SESSION_REPLY: 0x5a,
    PANEL_READ: 0x60, PANEL_DATA: 0x61, PANEL_BEGIN: 0x62, PANEL_DATA_WRITE: 0x63, PANEL_FINISH: 0x64, PANEL_COMMIT: 0x65, PANEL_ABORT: 0x66, PANEL_APPLY: 0x67 });
  const PROFILE_SCHEMA = 1;
  const PROFILE_BYTES = 130;
  const COLOR_SCHEMA = 2;
  const COLOR_BYTES = 178;
  const DATA_BYTES = 28;

  function pack7(bytes) {
    const out = [];
    let acc = 0, bits = 0;
    for (const byte of bytes) {
      if (!Number.isInteger(byte) || byte < 0 || byte > 255) throw Error("Invalid 8-bit data");
      acc |= byte << bits;
      bits += 8;
      while (bits >= 7) { out.push(acc & 0x7f); acc >>>= 7; bits -= 7; }
    }
    if (bits) out.push(acc & 0x7f);
    return out;
  }

  function unpack7(bytes) {
    const out = [];
    let acc = 0, bits = 0;
    for (const byte of bytes) {
      if (!Number.isInteger(byte) || byte < 0 || byte > 127) throw Error("Invalid 7-bit data");
      acc |= byte << bits;
      bits += 7;
      if (bits >= 8) { out.push(acc & 0xff); acc >>>= 8; bits -= 8; }
    }
    if (bits && acc) throw Error("Nonzero trailing SysEx bits");
    return out;
  }

  function crc16(bytes) {
    let crc = 0;
    for (const byte of bytes) {
      crc ^= byte << 8;
      for (let bit = 0; bit < 8; bit++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
    return crc;
  }

  function frame(command, body = []) {
    if (!Number.isInteger(command) || command < 0 || command > 127 || body.length > 32 || body.some((x) => !Number.isInteger(x) || x < 0 || x > 127)) throw Error("Invalid MIDI configuration frame");
    const decoded = [0, 0x59, command, body.length & 127, (body.length >> 7) & 127, 0, ...body];
    let sum = 0;
    for (const byte of body) sum += byte;
    decoded.push((~sum) & 255);
    return Uint8Array.from([0xf0, ...pack7(decoded), 0xf7]);
  }

  function parseFrame(packet) {
    if (!packet || packet.length < 4 || packet[0] !== 0xf0 || packet[packet.length - 1] !== 0xf7) return null;
    let decoded;
    try { decoded = unpack7(Array.from(packet).slice(1, -1)); } catch (_) { return null; }
    if (decoded.length < 7 || decoded[0] !== 0 || decoded[1] !== 0x59) return null;
    const length = decoded[3] | (decoded[4] << 7) | (decoded[5] << 14);
    if (length > 32 || decoded.length !== length + 7) return null;
    const body = decoded.slice(6, 6 + length);
    let sum = 0;
    for (const byte of body) sum += byte;
    if (((~sum) & 255) !== decoded[6 + length]) return null;
    return { command: decoded[2], body };
  }

  function profileBytes(profile, index, profiles) {
    if (!profiles || !profiles.validProfile(profile) || !Number.isInteger(index) || index < 0 || index >= profiles.PROFILE_COUNT) throw Error("Invalid profile or slot");
    const out = [PROFILE_SCHEMA, index, profile.key.channel, profile.key.baseNote, profile.key.curve, profile.pad.curve];
    const padType = { disabled: 0, note: 1, "momentary-cc": 2, "toggle-cc": 3 };
    for (const item of profile.pad.assignments) out.push(padType[item.behavior], item.number, item.channel);
    const ccType = { disabled: 0, "absolute-cc": 1, "relative-cc": 2 };
    for (const item of profile.knobs) out.push(ccType[item.behavior], item.cc, item.channel);
    for (const item of profile.faders) out.push(item.behavior === "disabled" ? 0 : 1, item.cc, item.channel);
    for (const [item, activeType] of [[profile.master, 1], [profile.pedal, 2], [profile.mod, 1]]) out.push(item.behavior === "disabled" ? 0 : activeType, item.cc, item.channel);
    out.push(profile.pitch.channel);
    if (out.length !== PROFILE_BYTES || out.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 127)) throw Error("Profile cannot be encoded");
    return Uint8Array.from(out);
  }

  function profileWireBytes(profile, index, profiles, schema = PROFILE_SCHEMA) {
    const base = profileBytes(profile, index, profiles);
    if (schema === PROFILE_SCHEMA) return base;
    if (schema !== COLOR_SCHEMA) throw Error("Unsupported profile schema");
    const colors = profile.pad.colors || Array(16).fill("#3c8cff");
    if (!Array.isArray(colors) || colors.length !== 16 || !colors.every((c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c))) throw Error("Invalid pad colors");
    const out = new Uint8Array(COLOR_BYTES); out.set(base); out[0] = COLOR_SCHEMA;
    for (let i = 0; i < 16; i++) for (let ch = 0; ch < 3; ch++) out[PROFILE_BYTES + i * 3 + ch] = Math.round(parseInt(colors[i].slice(1 + 2 * ch, 3 + 2 * ch), 16) * 127 / 255);
    return out;
  }
  function supportedCaps(caps) {
    return caps.protocol === 1 && ((caps.profileSchema === PROFILE_SCHEMA && caps.profileBytes === PROFILE_BYTES) || (caps.profileSchema === COLOR_SCHEMA && caps.profileBytes === COLOR_BYTES));
  }

  function readAck(packet, request, transaction) {
    const parsed = parseFrame(packet);
    if (!parsed || parsed.command !== CMD.ACK || parsed.body.length !== 3 || parsed.body[0] !== request || parsed.body[1] !== transaction) return null;
    return parsed.body[2];
  }

  class MidiConfigLink {
    constructor(input, output, timeoutMs = 1500) {
      this.input = input;
      this.output = output;
      this.timeoutMs = timeoutMs;
      this.queue = [];
      this.waiter = null;
      this.closed = false;
      this.previousHandler = input.onmidimessage;
      this.handler = (event) => {
        if (this.previousHandler) this.previousHandler(event);
        if (event.data && event.data[0] === 0xf0) {
          if (this.queue.length === 16) this.queue.shift();
          this.queue.push(Uint8Array.from(event.data));
          if (this.waiter) { const resolve = this.waiter; this.waiter = null; resolve(); }
        }
      };
      input.onmidimessage = this.handler;
    }

    get lost() { return this.closed || this.input.state === "disconnected" || this.output.state === "disconnected"; }
    send(bytes) {
      if (this.lost) return false;
      try { this.output.send(bytes); return true; } catch (_) { return false; }
    }
    async read(timeoutMs = this.timeoutMs) {
      const end = Date.now() + timeoutMs;
      while (!this.queue.length && !this.lost) {
        const remaining = end - Date.now();
        if (remaining <= 0) return null;
        let timer;
        await Promise.race([new Promise((resolve) => { this.waiter = resolve; }), new Promise((resolve) => { timer = setTimeout(resolve, remaining); })]);
        clearTimeout(timer);
        this.waiter = null;
      }
      return this.queue.shift() || null;
    }
    drain() { this.queue.length = 0; }
    close() {
      this.closed = true;
      if (this.input.onmidimessage === this.handler) this.input.onmidimessage = this.previousHandler || null;
      if (this.waiter) { const resolve = this.waiter; this.waiter = null; resolve(); }
    }
  }

  async function nextCommand(link, command, timeoutMs) {
    const end = Date.now() + timeoutMs;
    while (!link.lost) {
      const packet = await link.read(Math.max(0, end - Date.now()));
      if (!packet) return null;
      const parsed = parseFrame(packet);
      if (parsed && parsed.command === command) return parsed.body;
      if (Date.now() >= end) return null;
    }
    throw Error("MIDI connection lost");
  }

  async function requestCapabilities(link, timeoutMs = link.timeoutMs) {
    link.drain();
    if (!link.send(frame(CMD.CAPABILITIES))) throw Error("Could not send capabilities request");
    const body = await nextCommand(link, CMD.CAPABILITIES_REPLY, timeoutMs);
    if (!body) throw Error("Keyboard did not answer capabilities request");
    if (body.length !== 8 || body[0] !== 0x46 || body[1] !== 0x4d || body[2] !== 0x4c) throw Error("Unknown MIDI configuration endpoint");
    return { protocol: body[3], profileSchema: body[4], profiles: body[5], profileBytes: body[6] | (body[7] << 7) };
  }

  async function readDiagnostics(link, transaction = 1, timeoutMs = link.timeoutMs) {
    if (!Number.isInteger(transaction) || transaction < 1 || transaction > 127) throw Error("Invalid diagnostic transaction");
    link.drain();
    if (!link.send(frame(CMD.DEBUG_READ, [transaction]))) throw Error("MIDI connection lost");
    const b = await nextCommand(link, CMD.DEBUG_REPLY, timeoutMs);
    if (!b) throw Error("O teclado não respondeu. A leitura de diagnóstico exige firmware 1.0.18 ou posterior.");
    if (b.length !== 31 || b[0] !== transaction || b[1] !== 1) throw Error("Resposta de diagnóstico incompatível");
    const u21 = (i) => b[i] | b[i + 1] << 7 | b[i + 2] << 14;
    return { schema: b[1], debug: !!b[2], voiceLimit: b[3], pedal: !!b[4], sustain: !!b[5], holdMask: b[6],
      voices: b.slice(7, 10), gated: b.slice(10, 13), release: b.slice(13, 16),
      renderUs: u21(16), peakUs: u21(19), budgetUs: u21(22), overruns: u21(25), keysHeld: b.slice(28, 31) };
  }

  async function cpuSession(link, transaction, operation, value = 0, timeoutMs = link.timeoutMs) {
    if (!Number.isInteger(transaction) || transaction < 1 || transaction > 127 || !Number.isInteger(operation) || operation < 0 || operation > 2 || !Number.isInteger(value) || value < 0 || value > (operation === 1 ? 4 : operation === 0 ? 4 : 0)) throw Error("Comando de diagnóstico inválido");
    link.drain();
    if (!link.send(frame(CMD.CPU_SESSION, [transaction, operation, value]))) throw Error("Conexão MIDI encerrada");
    const b = await nextCommand(link, CMD.CPU_SESSION_REPLY, timeoutMs);
    if (!b) throw Error("O firmware não respondeu à sessão de diagnóstico. Atualize o firmware do SMK.");
    if (b.length !== 29 || b[0] !== transaction || b[1] !== 1 || (operation === 0 && b[4] !== value)) throw Error("Resposta da sessão de diagnóstico incompatível");
    const values = Array.from({length: 6}, (_, i) => { const p = 5 + i * 4; return b[p] + b[p+1] * 128 + b[p+2] * 16384 + b[p+3] * 2097152; });
    return { active: !!b[2], group: b[3], page: b[4], values };
  }

  async function readCpuSession(link, nextTransaction) {
    const pages = [];
    for (let i = 0; i < 5; i++) pages.push(await cpuSession(link, nextTransaction(), 0, i));
    if (pages.some(p => p.active !== pages[0].active || p.group !== pages[0].group)) throw Error("A sessão mudou durante a leitura; pare a coleta e tente novamente.");
    const [a,b,c,d,e] = pages.map(p => p.values);
    return { active: pages[0].active, group: pages[0].group, blocks:a[0], totalUs:a[1], peakUs:a[2], over80:a[3], over90:a[4], over100:a[5], groupSamples:b[0], groupTotalUs:b[1], groupPeakUs:b[2], activeBlocks:b[3], releaseBlocks:b[4], clearingBlocks:b[5], fxBlocks:c.slice(0,4), workerJobs:c[4], fallbacks:c[5], maxVoices:d[0], maxRelease:d[1], fxState:d[2], budgetUs:d[3], workerPeakUs:d[4], waitPeakUs:d[5], irqBlocks:e[0], irqTotalUs:e[1], irqPeakUs:e[2], irqOver100:e[3] };
  }

  async function sendAndAck(link, command, body, transaction, timeoutMs) {
    if (!link.send(frame(command, body))) throw Error("MIDI connection lost while sending");
    const end = Date.now() + timeoutMs;
    while (!link.lost) {
      const packet = await link.read(Math.max(0, end - Date.now()));
      if (!packet) break;
      const status = readAck(packet, command, transaction);
      if (status !== null) {
        if (status) { const error = Error(`Keyboard rejected command ${command} (status ${status})`); error.command = command; error.status = status; throw error; }
        return;
      }
    }
    if (link.lost) throw Error("MIDI connection lost before acknowledgement");
    throw Error(`Timed out waiting for acknowledgement of command ${command}`);
  }

  async function transferProfile(link, profile, index, profiles, transaction = 1, timeoutMs = link.timeoutMs) {
    if (!Number.isInteger(transaction) || transaction < 1 || transaction > 127) throw Error("Invalid transfer id");
    const caps = await requestCapabilities(link, timeoutMs);
    if (!supportedCaps(caps) || caps.profiles <= index) throw Error("Keyboard profile format is incompatible");
    const bytes = profileWireBytes(profile, index, profiles, caps.profileSchema);
    const crc = crc16(bytes);
    const crc7 = [crc & 127, (crc >> 7) & 127, (crc >> 14) & 3];
    link.drain();
    await sendAndAck(link, CMD.BEGIN, [transaction, index, bytes.length & 127, (bytes.length >> 7) & 127, ...crc7], transaction, timeoutMs);
    try {
      for (let offset = 0; offset < bytes.length; offset += DATA_BYTES) {
        const chunk = Array.from(bytes.slice(offset, offset + DATA_BYTES));
        await sendAndAck(link, CMD.DATA, [transaction, offset & 127, (offset >> 7) & 127, chunk.length, ...chunk], transaction, timeoutMs);
      }
      await sendAndAck(link, CMD.FINISH, [transaction, index], transaction, timeoutMs);
      return { profile: index, transaction, bytes: bytes.length, crc };
    } catch (error) {
      link.send(frame(CMD.ABORT, [transaction]));
      throw error;
    }
  }

  function profileFromBytes(bytes, index, profiles, name) {
    const colored = bytes && bytes.length === COLOR_BYTES && bytes[0] === COLOR_SCHEMA;
    if (!bytes || (!colored && (bytes.length !== PROFILE_BYTES || bytes[0] !== PROFILE_SCHEMA)) || bytes[1] !== index) throw Error("Keyboard returned an invalid profile");
    const profile = profiles.createProfile(index);
    if (name) profile.name = name;
    profile.key.channel = bytes[2]; profile.key.baseNote = bytes[3]; profile.key.curve = bytes[4]; profile.pad.curve = bytes[5];
    let at = 6;
    const padType = ["disabled", "note", "momentary-cc", "toggle-cc"];
    for (const item of profile.pad.assignments) { item.behavior = padType[bytes[at++]]; item.number = bytes[at++]; item.channel = bytes[at++]; }
    profile.pad.channel = profile.pad.assignments[0].channel;
    const knobType = ["disabled", "absolute-cc", "relative-cc"];
    for (const item of profile.knobs) { item.behavior = knobType[bytes[at++]]; item.cc = bytes[at++]; item.channel = bytes[at++]; }
    for (const item of profile.faders) { item.behavior = bytes[at++] ? "absolute-cc" : "disabled"; item.cc = bytes[at++]; item.channel = bytes[at++]; }
    for (const [item, behavior] of [[profile.master, "absolute-cc"], [profile.pedal, "momentary-cc"], [profile.mod, "absolute-cc"]]) {
      item.behavior = bytes[at++] ? behavior : "disabled"; item.cc = bytes[at++]; item.channel = bytes[at++];
    }
    profile.pitch.channel = bytes[at++];
    if (at !== PROFILE_BYTES || !profiles.validProfile(profile)) throw Error("Keyboard profile is outside supported limits");
    if (colored) profile.pad.colors = Array.from({ length: 16 }, (_, i) => '#' + Array.from(bytes.slice(PROFILE_BYTES + 3 * i, PROFILE_BYTES + 3 * i + 3), (v) => Math.round(v * 255 / 127).toString(16).padStart(2, '0')).join(''));
    return profile;
  }

  async function readProfile(link, index, profiles, transaction = 1, timeoutMs = link.timeoutMs, name) {
    if (!Number.isInteger(index) || index < 0 || index >= profiles.PROFILE_COUNT || !Number.isInteger(transaction) || transaction < 1 || transaction > 127) throw Error("Invalid profile read request");
    const caps = await requestCapabilities(link, timeoutMs);
    if (!supportedCaps(caps) || caps.profiles <= index) throw Error("Keyboard profile format is incompatible");
    link.drain();
    if (!link.send(frame(CMD.READ_PROFILE, [transaction, index]))) throw Error("Could not request keyboard profile");
    const bytes = new Uint8Array(caps.profileBytes);
    let received = 0;
    const end = Date.now() + timeoutMs;
    while (!link.lost && received < bytes.length) {
      const packet = await link.read(Math.max(0, end - Date.now()));
      if (!packet) break;
      const parsed = parseFrame(packet);
      if (!parsed || parsed.command !== CMD.PROFILE_DATA || parsed.body.length < 6) continue;
      const [tx, slot, low, high, count] = parsed.body;
      const offset = low | high << 7;
      if (tx !== transaction || slot !== index || parsed.body.length !== count + 5 || offset !== received || count > 27 || received + count > bytes.length) throw Error("Keyboard returned a profile chunk out of order");
      bytes.set(parsed.body.slice(5), received);
      received += count;
    }
    if (received !== bytes.length) throw Error(link.lost ? "MIDI connection lost while reading profile" : "Timed out reading profile from keyboard");
    const ackEnd = Date.now() + timeoutMs;
    while (!link.lost) {
      const packet = await link.read(Math.max(0, ackEnd - Date.now()));
      if (!packet) break;
      const ack = readAck(packet, CMD.READ_PROFILE, transaction);
      if (ack !== null) {
        if (ack) throw Error(`Keyboard rejected profile read (status ${ack})`);
        return profileFromBytes(bytes, index, profiles, name);
      }
    }
    throw Error("Timed out waiting for profile read acknowledgement");
  }

  async function explicitAction(link, action, index, transaction = 1, timeoutMs = link.timeoutMs) {
    const command = action === "apply" ? CMD.APPLY : action === "save" ? CMD.SAVE : 0;
    if (!command || !Number.isInteger(index) || index < 0 || index > 3) throw Error("Invalid explicit profile action");
    await sendAndAck(link, command, [transaction, index], transaction, timeoutMs);
  }

  async function requestVoiceCapabilities(link, timeoutMs = link.timeoutMs) {
    link.drain();
    if (!link.send(frame(CMD.VOICE_CAPABILITIES))) throw Error("Could not query FM6 library capabilities");
    const body = await nextCommand(link, CMD.VOICE_CAPABILITIES_REPLY, timeoutMs);
    if (!body || body.length !== 10 || body[0] !== 0x46 || body[1] !== 0x4d || body[2] !== 0x4c || body[9] > 1) throw Error("Firmware does not expose the FM6 voice-library protocol");
    const caps = { protocol: body[3], schema: body[4], voices: body[5], scenes: body[6], voiceBytes: body[7] | body[8] << 7, initialized: body[9] === 1 };
    if (caps.protocol !== 1 || caps.schema !== 1 || caps.voiceBytes !== 128) throw Error("Incompatible FM6 voice-library format");
    return caps;
  }

  async function readFavorite(link, slot, transaction = 1, timeoutMs = link.timeoutMs) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 128) throw Error("Posição inválida");
    link.drain();
    if (!link.send(frame(0x5c, [transaction, slot]))) throw Error("Não foi possível consultar o banco");
    const body = await nextCommand(link, 0x5d, timeoutMs);
    if (!body || body.length !== 11 || body[10] !== 1 || body[0] !== transaction || body[1] !== slot || body[9] > 15) throw Error("Firmware sem suporte à lista única de favoritos. Atualize o SMK.");
    let crc = 0; for (let i = 0; i < 5; i++) crc += body[5 + i] * 2 ** (7 * i);
    return { slot, patch: body[2] | body[3] << 7 | body[4] << 14, crc };
  }
  async function writeFavorite(link, slot, op, other, patch, crc, transaction = 1, timeoutMs = link.timeoutMs, initialize = false) {
    if (![slot, op, other, patch, crc].every(Number.isInteger) || slot < 0 || slot >= 128 || op < 0 || op > 1 || other < 0 || other >= 128 || patch < 0 || patch > 65535 || crc < 0 || crc > 0xffffffff) throw Error("Alteração de banco inválida");
    const body = [transaction, slot, op, other, patch & 127, patch >> 7 & 127, patch >> 14 & 127];
    for (let i = 0; i < 5; i++) body.push(Math.floor(crc / 2 ** (7 * i)) & 127);
    if (initialize) body.push(1);
    await sendAndAck(link, 0x5e, body, transaction, timeoutMs);
  }

  async function inspectVoice(link, slot, transaction = 1, timeoutMs = link.timeoutMs) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 48) throw Error("Invalid FM6 slot");
    link.drain();
    if (!link.send(frame(CMD.VOICE_INSPECT, [transaction, slot]))) throw Error("Could not inspect FM6 slot");
    const body = await nextCommand(link, CMD.VOICE_INFO, timeoutMs);
    if (!body || body.length !== 10 || body[0] !== transaction || body[1] !== slot || body[2] > 1) throw Error("Invalid FM6 slot response");
    let revision = 0;
    for (let i = 0; i < 5; i++) revision += body[3 + i] * 2 ** (7 * i);
    return { used: !!body[2], revision, sceneMask: body[8] | body[9] << 7 };
  }

  async function readVoice(link, slot, transaction = 1, timeoutMs = link.timeoutMs) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 48) throw Error("Invalid FM6 slot");
    await requestVoiceCapabilities(link, timeoutMs);
    link.drain();
    if (!link.send(frame(CMD.VOICE_READ, [transaction, slot]))) throw Error("Could not read FM6 voice");
    const bytes = new Uint8Array(128); let received = 0;
    const end = Date.now() + timeoutMs;
    while (received < bytes.length && !link.lost) {
      const packet = await link.read(Math.max(0, end - Date.now()));
      if (!packet) break;
      const parsed = parseFrame(packet);
      if (!parsed || parsed.command !== CMD.VOICE_READ_DATA || parsed.body.length < 5) continue;
      const [tx, target, low, high, count] = parsed.body, offset = low | high << 7;
      if (tx !== transaction || target !== slot || count > 27 || parsed.body.length !== count + 5 || offset !== received || received + count > bytes.length) throw Error("FM6 voice data arrived out of order");
      bytes.set(parsed.body.slice(5), received); received += count;
    }
    if (received !== 128) throw Error("Timed out reading FM6 voice");
    const ackEnd = Date.now() + timeoutMs;
    while (!link.lost) {
      const packet = await link.read(Math.max(0, ackEnd - Date.now()));
      if (!packet) break;
      const ack = readAck(packet, CMD.VOICE_READ, transaction);
      if (ack !== null) { if (ack) throw Error(`FM6 voice read rejected (${ack})`); return bytes; }
    }
    throw Error("Timed out waiting for FM6 voice read acknowledgement");
  }

  async function transferVoice(link, packed, slot, transaction = 1, timeoutMs = link.timeoutMs) {
    if (!(packed instanceof Uint8Array) || packed.length !== 128 || packed.some((v) => v > 127)) throw Error("Invalid packed DX7 voice");
    const caps = await requestVoiceCapabilities(link, timeoutMs);
    if (slot >= caps.voices) throw Error("Slot exceeds firmware library capacity");
    const before = await inspectVoice(link, slot, transaction, timeoutMs), crc = crc16(packed);
    const crc7 = [crc & 127, crc >> 7 & 127, crc >> 14 & 3];
    link.drain();
    await sendAndAck(link, CMD.VOICE_BEGIN, [transaction, slot, 0, 1, ...crc7], transaction, timeoutMs);
    try {
      for (let offset = 0; offset < packed.length; offset += 27) {
        const chunk = Array.from(packed.slice(offset, offset + 27));
        await sendAndAck(link, CMD.VOICE_DATA, [transaction, offset & 127, offset >> 7 & 127, chunk.length, ...chunk], transaction, timeoutMs);
      }
      await sendAndAck(link, CMD.VOICE_FINISH, [transaction, slot], transaction, timeoutMs);
      return { slot, before, transaction, crc };
    } catch (error) {
      link.send(frame(CMD.VOICE_ABORT, [transaction]));
      throw error;
    }
  }

  async function commitVoice(link, slot, transaction, overwrite, timeoutMs = link.timeoutMs) {
    try { await sendAndAck(link, CMD.VOICE_COMMIT, [transaction, slot, overwrite ? 1 : 0], transaction, timeoutMs); }
    catch (error) { error.commitAcknowledged = false; error.commitRejected = /rejected/i.test(error.message); throw error; }
    try { return await readVoice(link, slot, transaction, timeoutMs); }
    catch (error) { error.commitAcknowledged = true; throw error; }
  }

  function panelCrc(bytes) {
    let c = 0xffffffff;
    for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
    return (c ^ 0xffffffff) >>> 0;
  }
  function upgradePanel(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length !== 89 || (bytes[0] !== 2 && bytes[0] !== 3)) throw Error("Invalid preset transfer");
    const out = bytes.slice();
    if (out[0] === 2) { out[0] = 3; out[21] |= 64; out[42] = 120; out[63] = 60; out[76] = (out[76] & 3) | (26 << 2); }
    return out;
  }
  const uint32_7 = value => Array.from({length:5}, (_, i) => Math.floor(value / 2 ** (7 * i)) & 127);
  async function readPanel(link, slot, transaction = 1, timeoutMs = link.timeoutMs) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 16 || !Number.isInteger(transaction) || transaction < 1 || transaction > 127) throw Error("Invalid panel preset request");
    link.drain();
    if (!link.send(frame(CMD.PANEL_READ, [transaction, slot]))) throw Error("Could not request panel preset");
    const wire = new Uint8Array(107); let received = 0; const end = Date.now() + timeoutMs;
    while (received < wire.length && !link.lost) {
      const packet = await link.read(Math.max(0, end - Date.now())); if (!packet) break;
      const earlyAck = readAck(packet, CMD.PANEL_READ, transaction);
      if (earlyAck !== null) {
        const error = Error(earlyAck === 7 ? "O banco principal do SMK não foi validado; não é possível ler os presets salvos." : earlyAck === 3 ? "O SMK ainda está salvando. Aguarde a conclusão antes de ler os presets." : `Leitura do preset recusada (${earlyAck}).`);
        error.command = CMD.PANEL_READ; error.status = earlyAck; throw error;
      }
      const parsed = parseFrame(packet);
      if (!parsed || parsed.command !== CMD.PANEL_DATA || parsed.body.length < 5) continue;
      const [tx, target, low, high, count] = parsed.body, offset = low | high << 7;
      if (tx !== transaction || target !== slot || !count || count > 26 || parsed.body.length !== count + 5 || offset !== received || received + count > wire.length) throw Error("Panel preset data arrived out of order");
      wire.set(parsed.body.slice(5), received); received += count;
    }
    if (received !== wire.length) throw Error("O firmware não respondeu com o novo banco único de presets. Atualize o firmware.");
    const endAck = Date.now() + timeoutMs;
    while (!link.lost) {
      const packet = await link.read(Math.max(0, endAck - Date.now())); if (!packet) break;
      const ack = readAck(packet, CMD.PANEL_READ, transaction);
      if (ack !== null) {
        if (ack) throw Error(`Panel preset read rejected (${ack})`);
        if (wire[4] > 15) throw Error("Invalid panel preset CRC");
        const crc = wire.slice(0,5).reduce((n, v, i) => n + v * 2 ** (7 * i), 0) >>> 0;
        const bytes = Uint8Array.from(unpack7(Array.from(wire.slice(5))));
        if (bytes.length !== 89 || (bytes[0] !== 2 && bytes[0] !== 3) || panelCrc(bytes) !== crc) throw Error("Preset checksum or version mismatch");
        return {slot, bytes, crc};
      }
    }
    throw Error("Timed out waiting for panel preset read acknowledgement");
  }
  async function transferPanel(link, bytes, slot, expectedCrc, voiceRevisions, transaction = 1, timeoutMs = link.timeoutMs) {
    if (!(bytes instanceof Uint8Array) || bytes.length !== 89 || (bytes[0] !== 2 && bytes[0] !== 3) || !Number.isInteger(slot) || slot < 0 || slot >= 16 || !Number.isInteger(expectedCrc) || expectedCrc < 0 || expectedCrc > 0xffffffff || !Array.isArray(voiceRevisions) || voiceRevisions.length !== 3 || voiceRevisions.some(v => !Number.isInteger(v) || v < 0 || v > 0xffffffff)) throw Error("Invalid preset transfer");
    const packed = Uint8Array.from(pack7(bytes)), crc = crc16(packed);
    if (packed.length !== 102) throw Error("Invalid preset encoding");
    await sendAndAck(link, CMD.PANEL_BEGIN, [transaction, slot, ...uint32_7(expectedCrc), crc & 127, crc >> 7 & 127, crc >> 14 & 3, ...voiceRevisions.flatMap(uint32_7)], transaction, timeoutMs);
    try {
      for (let off = 0; off < packed.length; off += 27) { const chunk = Array.from(packed.slice(off, off + 27)); await sendAndAck(link, CMD.PANEL_DATA_WRITE, [transaction, off & 127, off >> 7, chunk.length, ...chunk], transaction, timeoutMs); }
      await sendAndAck(link, CMD.PANEL_FINISH, [transaction, slot], transaction, timeoutMs);
    } catch (error) { link.send(frame(CMD.PANEL_ABORT, [transaction])); throw error; }
  }
  async function commitPanel(link, bytes, slot, transaction, overwrite, timeoutMs = link.timeoutMs, onBusy) {
    for (let attempt = 0; ; attempt++) {
      try { await sendAndAck(link, CMD.PANEL_COMMIT, [transaction, slot, overwrite ? 1 : 0], transaction, timeoutMs); break; }
      catch (error) {
        error.commitAcknowledged = false;
        if (error.command !== CMD.PANEL_COMMIT || error.status !== 3) throw error;
        if (attempt >= 19) {
          error.message = "O SMK está ocupado e não pode gravar agora. Solte as teclas e pads, aguarde o som terminar e feche aplicativos que estejam usando o áudio USB do SMK. Tente novamente.";
          throw error;
        }
        onBusy?.();
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
    try { const result = await readPanel(link, slot, transaction, timeoutMs); if (result.bytes.some((v, i) => v !== bytes[i])) throw Error("Panel preset readback did not match"); return result; }
    catch (error) { error.commitAcknowledged = true; throw error; }
  }
  async function applyPanelLive(link, slot, transaction, timeoutMs = link.timeoutMs) {
    try { await sendAndAck(link, CMD.PANEL_APPLY, [transaction, slot], transaction, timeoutMs); }
    catch (error) { if (!link.lost) link.send(frame(CMD.PANEL_ABORT, [transaction])); throw error; }
  }
  root.FMLiveMidiProtocol = { CMD, PROFILE_SCHEMA, PROFILE_BYTES, COLOR_SCHEMA, COLOR_BYTES, supportedCaps, profileWireBytes, DATA_BYTES, pack7, unpack7, crc16, frame, parseFrame, profileBytes, profileFromBytes, MidiConfigLink, requestCapabilities, readDiagnostics, cpuSession, readCpuSession, readProfile, transferProfile, explicitAction, requestVoiceCapabilities, inspectVoice, readVoice, transferVoice, commitVoice, readFavorite, writeFavorite, readPanel, upgradePanel, transferPanel, commitPanel, applyPanelLive };
})(globalThis);
