// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const profileSource = readFileSync(new URL("../web/sim/midi-profile.js", import.meta.url), "utf8");
const protocolSource = readFileSync(new URL("../web/sim/midi-protocol.js", import.meta.url), "utf8");
const context = { console, JSON, Number, String, Array, Uint8Array, Error, Date, setTimeout, clearTimeout, Promise };
runInNewContext(profileSource, context);
runInNewContext(protocolSource, context);
const profiles = context.FMLiveMidiProfiles;
const protocol = context.FMLiveMidiProtocol;

assert.deepEqual(Array.from(protocol.frame(protocol.CMD.DEBUG_READ, [1])),
  [0xf0,0x00,0x32,0x4d,0x0a,0x00,0x00,0x40,0x00,0x7e,0x01,0xf7],
  "diagnostic request uses the firmware's full eight-bit checksum before SysEx packing");
const hardwareReply = "f0-00-32-51-7a-01-00-40-00-01-02-40-00-00-00-00-00-00-00-00-00-00-00-00-00-00-74-30-00-00-09-03-00-2c-5a-00-00-00-00-00-00-00-00-64-07-f7".split("-").map(x => parseInt(x, 16));
assert.equal(protocol.parseFrame(hardwareReply)?.command, protocol.CMD.DEBUG_REPLY, "accept actual device checksum");

const bytes = Uint8Array.from(Array.from({ length: 255 }, (_, i) => i));
assert.deepEqual(Array.from(protocol.unpack7(protocol.pack7(bytes))), Array.from(bytes));
for (const command of [protocol.CMD.CAPABILITIES, protocol.CMD.BEGIN, protocol.CMD.DATA, protocol.CMD.FINISH]) {
  const message = protocol.frame(command, [1, 2, 3, 127]);
  const parsed = protocol.parseFrame(message);
  assert.equal(parsed.command, command);
  assert.deepEqual(Array.from(parsed.body), [1, 2, 3, 127]);
  message[message.length - 2] ^= 1;
  assert.equal(protocol.parseFrame(message), null, "checksum rejects corrupt messages");
}

function fixture(options = {}) {
  const state = { staging: null, voiceStaging: null, voiceBank: Array(48).fill(null), sceneBank: Array(16).fill(null), sceneStaging: null, active: Array(4).fill(null), saved: Array(4).fill(null), device: Array.from({ length: 4 }, (_, i) => protocol.profileBytes(profiles.defaults().profiles[i], i, profiles)), commands: [] };
  if (options.colors) state.device = Array.from({ length: 4 }, (_, i) => protocol.profileWireBytes(profiles.defaults().profiles[i], i, profiles, protocol.COLOR_SCHEMA));
  const input = { state: "connected", onmidimessage: null };
  const output = {
    state: "connected",
    send(packet) {
      const request = protocol.parseFrame(packet);
      assert.ok(request, "host sends valid SysEx frame");
      state.commands.push(request.command);
      const reply = (command, body) => setTimeout(() => input.onmidimessage?.({ data: protocol.frame(command, body) }), 0);
      const ack = (command, tx, status = 0) => reply(protocol.CMD.ACK, [command, tx, status]);
      if (request.command === protocol.CMD.DEBUG_READ) {
        const u21 = (v) => [v & 127, (v >> 7) & 127, (v >> 14) & 127];
        reply(protocol.CMD.DEBUG_REPLY, [request.body[0],1,1,16,0,0,0, 2,2,1, 1,1,1, 1,1,0, ...u21(4000),...u21(5219),...u21(5804),...u21(7), 1,1,1]);
        return;
      }
      const b = request.body;
      if (request.command === protocol.CMD.CAPABILITIES) { const schema = options.colors ? protocol.COLOR_SCHEMA : protocol.PROFILE_SCHEMA; const size = options.colors ? protocol.COLOR_BYTES : protocol.PROFILE_BYTES; reply(protocol.CMD.CAPABILITIES_REPLY, [0x46, 0x4d, 0x4c, 1, schema, 4, size & 127, size >> 7]); }
      else if (request.command === protocol.CMD.READ_PROFILE) {
        const tx = b[0], slot = b[1], bytes = state.device[slot];
        for (let offset = 0; offset < bytes.length; offset += 27) {
          const chunk = Array.from(bytes.slice(offset, offset + 27));
          reply(protocol.CMD.PROFILE_DATA, [tx, slot, offset & 127, offset >> 7, chunk.length, ...chunk]);
        }
        ack(request.command, tx);
      }
      else if (request.command === protocol.CMD.BEGIN) {
        const expected = b[4] | (b[5] << 7) | (b[6] << 14);
        state.staging = { tx: b[0], slot: b[1], length: b[2] | (b[3] << 7), expected, bytes: [] };
        ack(request.command, b[0]);
      } else if (request.command === protocol.CMD.DATA) {
        const tx = b[0], offset = b[1] | (b[2] << 7), length = b[3];
        if (options.dropDataOffset === offset) return;
        if (!state.staging || tx !== state.staging.tx || offset !== state.staging.bytes.length || b.length !== length + 4) { ack(request.command, tx, 2); return; }
        state.staging.bytes.push(...b.slice(4));
        ack(request.command, tx);
      } else if (request.command === protocol.CMD.FINISH) {
        const s = state.staging;
        if (!s || s.tx !== b[0] || s.slot !== b[1] || s.bytes.length !== s.length || protocol.crc16(s.bytes) !== s.expected) { ack(request.command, b[0], 3); return; }
        state.staged = { slot: s.slot, bytes: Uint8Array.from(s.bytes) };
        state.staging = null;
        ack(request.command, b[0]);
      } else if (request.command === protocol.CMD.APPLY) {
        if (!state.staged || state.staged.slot !== b[1]) { ack(request.command, b[0], 4); return; }
        state.active[b[1]] = state.staged.bytes.slice();
        ack(request.command, b[0]);
      } else if (request.command === protocol.CMD.SAVE) {
        if (!state.staged || state.staged.slot !== b[1]) { ack(request.command, b[0], 4); return; }
        state.saved[b[1]] = state.staged.bytes.slice();
        ack(request.command, b[0]);
      } else if (request.command === protocol.CMD.ABORT) {
        state.staging = null;
      } else if (request.command === protocol.CMD.VOICE_CAPABILITIES) {
        reply(protocol.CMD.VOICE_CAPABILITIES_REPLY, [0x46,0x4d,0x4c,1,1,48,16,0,1,1]);
      } else if (request.command === protocol.CMD.VOICE_INSPECT) {
        const voice = state.voiceBank[b[1]];
        reply(protocol.CMD.VOICE_INFO, [b[0],b[1],voice ? 1 : 0, ...(voice ? [1,0,0,0,0] : [0,0,0,0,0]),0,0]);
      } else if (request.command === protocol.CMD.VOICE_BEGIN) {
        state.voiceStaging = { tx:b[0], slot:b[1], crc:b[4] | b[5] << 7 | b[6] << 14, bytes:[] }; ack(request.command,b[0]);
      } else if (request.command === protocol.CMD.VOICE_DATA) {
        state.voiceStaging.bytes.push(...b.slice(4)); ack(request.command,b[0]);
      } else if (request.command === protocol.CMD.VOICE_FINISH) {
        const stage=state.voiceStaging;
        if (!stage || stage.bytes.length!==128 || protocol.crc16(stage.bytes)!==stage.crc) { ack(request.command,b[0],3); return; }
        state.voiceStaged=stage; state.voiceStaging=null; ack(request.command,b[0]);
      } else if (request.command === protocol.CMD.VOICE_COMMIT) {
        if (!state.voiceStaged || state.voiceStaged.slot!==b[1] || (state.voiceBank[b[1]]&&!b[2])) { ack(request.command,b[0],4); return; }
        state.voiceBank[b[1]]=Uint8Array.from(state.voiceStaged.bytes); state.voiceStaged=null; ack(request.command,b[0]);
      } else if (request.command === protocol.CMD.VOICE_READ) {
        const data=state.voiceBank[b[1]];
        if (!data) { ack(request.command,b[0],1); return; }
        for(let offset=0;offset<data.length;offset+=27){const chunk=Array.from(data.slice(offset,offset+27));reply(protocol.CMD.VOICE_READ_DATA,[b[0],b[1],offset&127,offset>>7,chunk.length,...chunk]);}
        ack(request.command,b[0]);
      } else if (request.command === protocol.CMD.VOICE_ABORT) {
        state.voiceStaging=null; state.voiceStaged=null;

      }
    },
  };
  return { state, input, output, link: new protocol.MidiConfigLink(input, output, options.timeoutMs || 60) };
}

const profile = profiles.defaults().profiles[0];
const diagnostic = fixture();
const snapshot = await protocol.readDiagnostics(diagnostic.link, 19, 60);
assert.equal(snapshot.peakUs, 5219);
assert.equal(snapshot.budgetUs, 5804);
assert.equal(snapshot.overruns, 7);
assert.deepEqual(Array.from(snapshot.gated), [1, 1, 1]);
assert.deepEqual(Array.from(snapshot.release), [1, 1, 0]);
assert.deepEqual(Array.from(diagnostic.state.commands), [protocol.CMD.DEBUG_READ], "diagnostics is a single read-only request");
diagnostic.link.close();
profile.pad.assignments[0] = { behavior: "momentary-cc", number: 21, channel: 3 };
profile.knobs[0].behavior = "relative-cc";
profile.faders[0].behavior = "disabled";
assert.equal(protocol.profileBytes(profile, 0, profiles).length, 130);
const read = fixture();
read.state.device[0] = protocol.profileBytes(profile, 0, profiles);
const returned = await protocol.readProfile(read.link, 0, profiles, 5, 60, profile.name);
assert.deepEqual(Array.from(protocol.profileBytes(returned, 0, profiles)), Array.from(protocol.profileBytes(profile, 0, profiles)), "device readback reconstructs every mapping field");
read.link.close();

const ok = fixture();
const result = await protocol.transferProfile(ok.link, profile, 0, profiles, 7, 60);
assert.deepEqual({ profile: result.profile, transaction: result.transaction, bytes: result.bytes }, { profile: 0, transaction: 7, bytes: 130 });
assert.equal(ok.state.active[0], null, "staging does not apply the mapping");
assert.equal(ok.state.saved[0], null, "staging does not persist the mapping");
assert.equal(ok.state.commands.includes(protocol.CMD.APPLY), false);
assert.equal(ok.state.commands.includes(protocol.CMD.SAVE), false);
await protocol.explicitAction(ok.link, "apply", 0, 7, 60);
assert.ok(ok.state.active[0]);
assert.equal(ok.state.saved[0], null, "apply remains temporary");
await protocol.explicitAction(ok.link, "save", 0, 7, 60);
assert.ok(ok.state.saved[0]);
ok.link.close();

const colorLink = fixture({ colors: true });
profile.pad.colors = Array(16).fill('#000000');
profile.pad.colors[0] = '#ff8040'; profile.pad.colors[15] = '#0033ff';
const colorResult = await protocol.transferProfile(colorLink.link, profile, 0, profiles, 17, 100);
assert.equal(colorResult.bytes, 178);
assert.equal(colorLink.state.saved[0], null);
await protocol.explicitAction(colorLink.link, 'save', 0, 17, 100);
colorLink.state.device[0] = colorLink.state.saved[0];
const colorRead = await protocol.readProfile(colorLink.link, 0, profiles, 18, 100);
assert.deepEqual(Array.from(protocol.profileWireBytes(colorRead, 0, profiles, protocol.COLOR_SCHEMA)), Array.from(protocol.profileWireBytes(profile, 0, profiles, protocol.COLOR_SCHEMA)), 'colored profile survives transfer, explicit save and readback');
colorLink.link.close();
const colorInterrupted = fixture({ colors: true, dropDataOffset: 140 });
await assert.rejects(protocol.transferProfile(colorInterrupted.link, profile, 0, profiles, 19, 30), /Timed out/);
assert.equal(colorInterrupted.state.saved[0], null, 'an interrupted color transfer never saves a partial profile');
assert.ok(colorInterrupted.state.commands.includes(protocol.CMD.ABORT));
colorInterrupted.link.close();

const timeout = fixture({ dropDataOffset: 28, timeoutMs: 20 });
await assert.rejects(protocol.transferProfile(timeout.link, profile, 0, profiles, 9, 20), /Timed out/);
assert.equal(timeout.state.active[0], null);
assert.equal(timeout.state.saved[0], null);
assert.equal(timeout.state.staging, null, "abort clears incomplete staged data");
assert.ok(timeout.state.commands.includes(protocol.CMD.ABORT));
timeout.link.close();

const disconnected = fixture();
disconnected.output.state = "disconnected";
await assert.rejects(protocol.requestCapabilities(disconnected.link, 20), /Could not send/);
disconnected.link.close();

const voiceTransfer = fixture();
const packedVoice = Uint8Array.from(Array.from({length:128},(_,i)=>i&127));
const prepared = await protocol.transferVoice(voiceTransfer.link,packedVoice,7,31,60);
assert.equal(prepared.slot,7);
assert.equal(voiceTransfer.state.voiceBank[7],null,"staging does not persist a timbre");
const returnedVoice = await protocol.commitVoice(voiceTransfer.link,7,31,false,60);
assert.deepEqual(Array.from(returnedVoice),Array.from(packedVoice),"readback checks each packed byte");
assert.deepEqual(Array.from(voiceTransfer.state.voiceBank[7]),Array.from(packedVoice));
voiceTransfer.link.close();

console.log("MIDI protocol: framing, profiles, FM6 voice staging and explicit commits, and readback OK");
