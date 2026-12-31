// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

class Element {
  constructor(id) { this.id = id; this.value = ""; this.disabled = false; this.textContent = ""; this.listeners = {}; this.options = []; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  async emit(type) { for (const fn of this.listeners[type] || []) await fn({ target: this }); }
  replaceChildren(...items) { this.options = [...items]; this.value = ""; }
  add(option) { this.options.push(option); }
}

const elements = new Map();
const document = { getElementById(id) { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); } };
let savedDebug = [];
const staticSite = process.env.SMK_TEST_STATIC === "1";
const context = { console, JSON, Number, String, Array, Uint8Array, Error, Date, setTimeout: (fn, ms) => setTimeout(fn, ms === 1000 || ms === 250 ? 1 : ms), clearTimeout, Promise, document, Option: class { constructor(text, value) { this.text = text; this.value = value; } }, confirm: () => true,
  fetch: async (url, options) => { assert.equal(url, "/diagnostico"); savedDebug.push(JSON.parse(options.body)); if (savedDebug.length === 2) elements.get("midiDebugStop").listeners.click[0](); return { ok: true, json: async () => ({ arquivo: "diagnosticos_smk/test.json" }) }; } };
if (staticSite) context.location = { hostname: "marerubrum.github.io" };
context.globalThis = context;
runInNewContext(readFileSync(new URL("../web/sim/dx7.js", import.meta.url), "utf8"), context);
runInNewContext(readFileSync(new URL("../web/sim/midi-profile.js", import.meta.url), "utf8"), context);
runInNewContext(readFileSync(new URL("../web/sim/midi-protocol.js", import.meta.url), "utf8"), context);
const profiles = context.FMLiveMidiProfiles;
const local = profiles.defaults();
context.FMLiveMidiEditor = { getState: () => JSON.parse(JSON.stringify(local)) };
const protocol = context.FMLiveMidiProtocol;
const state = { commands: [], active: null, saved: null, staged: null, voiceBank: Array(48).fill(null), voiceStage: null, sceneBank: Array(16).fill(null), sceneStage: null, sceneLive: null };
state.panelBank = Array.from({length:16}, () => { const p = new Uint8Array(89); p[0] = 2; return p; });
const panelCrc = bytes => { let c=0xffffffff; for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^(0xedb88320&-(c&1));}return(c^0xffffffff)>>>0; };
state.personal = Array(128).fill(0); state.personal[0]=30; state.personal[1]=31; state.personal[127] = 30; state.personalCrc = 0xdeadbeef;
const confirmations = [];
const confirmReplies = [];
let confirmResult = true, bankInitialized = true;
const model = process.env.SMK_TEST_ELITE === '1' ? 'Elite' : 'Pro';
const input = { id: "smk-in", name: `SMK-37 ${model} Midi`, state: "connected", onmidimessage: null };
const output = {
  id: "smk-out", name: `SMK-37 ${model} Midi`, state: "connected",
  send(packet) {
    const request = protocol.parseFrame(packet), body = request.body;
    state.commands.push(request.command);
    const reply = (command, payload) => setTimeout(() => input.onmidimessage?.({ data: protocol.frame(command, payload) }), 0);
    const ack = (command, tx, status = 0) => reply(protocol.CMD.ACK, [command, tx, status]);
    if (request.command === 0x5c) {
      const patch = state.personal[body[1]], crc = state.personalCrc;
      reply(0x5d,[body[0],body[1],patch&127,patch>>7&127,patch>>14&127,...Array.from({length:5},(_,i)=>Math.floor(crc/2**(7*i))&127),...(state.legacyReply ? [] : [1])]);
    } else if (request.command === 0x5e) {
      const crc = body.slice(7,12).reduce((sum,v,i)=>sum+v*2**(7*i),0);
      if (crc !== state.personalCrc) { ack(request.command,body[0],2); return; }
      if (state.uninitialized && body[12] !== 1) { ack(request.command,body[0],7); return; }
      if (state.mainStoreInvalid && body[12] !== 1) { ack(request.command,body[0],7); return; }
      if (state.failInitialization && body[12] === 1) { ack(request.command,body[0],4); return; }
      if (body[12] === 1) { state.uninitialized = false; state.mainStoreInvalid = false; }
      const previous = state.personal.slice();
      if (body[2]) [state.personal[body[1]],state.personal[body[3]]] = [state.personal[body[3]],state.personal[body[1]]];
      else state.personal[body[1]] = body[4] | body[5]<<7 | body[6]<<14;
      if (previous.some((v,i)=>v!==state.personal[i])) state.personalCrc++;
      ack(request.command,body[0]);
    } else if (request.command === protocol.CMD.CAPABILITIES) reply(protocol.CMD.CAPABILITIES_REPLY, [0x46, 0x4d, 0x4c, 1, 1, 4, 130 & 127, 130 >> 7]);
    else if (request.command === protocol.CMD.DEBUG_READ) {
      reply(protocol.CMD.DEBUG_REPLY, [body[0],1,1,16,0,0,0, 2,2,1, 1,1,1, 1,1,0, 32,31,0, 99,40,0, 44,45,0, 0,0,0, 1,1,1]);
      if (staticSite && state.commands.filter((c) => c === protocol.CMD.DEBUG_READ).length === 24) elements.get("midiDebugStop").listeners.click[0]();
    }
    else if (request.command === protocol.CMD.VOICE_CAPABILITIES) reply(protocol.CMD.VOICE_CAPABILITIES_REPLY, [0x46,0x4d,0x4c,1,1,48,16,0,1,bankInitialized?1:0]);
    else if (request.command === protocol.CMD.VOICE_INSPECT) {
      const v=state.voiceBank[body[1]], revision=v?.revision||0;
      const sceneMask=v?.sceneMask||0;
      reply(protocol.CMD.VOICE_INFO,[body[0],body[1],v?1:0,revision&127,revision>>7&127,revision>>14&127,revision>>21&127,revision>>28&127,sceneMask&127,sceneMask>>7&127]);
    }
    else if (request.command === protocol.CMD.READ_PROFILE) {
      const bytes = protocol.profileBytes(local.profiles[body[1]], body[1], profiles);
      for (let offset = 0; offset < bytes.length; offset += 27) {
        const chunk = Array.from(bytes.slice(offset, offset + 27));
        reply(protocol.CMD.PROFILE_DATA, [body[0], body[1], offset & 127, offset >> 7, chunk.length, ...chunk]);
      }
      ack(request.command, body[0]);
    } else if (request.command === protocol.CMD.BEGIN) {
      state.staged = { slot: body[1], bytes: [] }; ack(request.command, body[0]);
    } else if (request.command === protocol.CMD.DATA) {
      state.staged.bytes.push(...body.slice(4)); ack(request.command, body[0]);
    } else if (request.command === protocol.CMD.FINISH) ack(request.command, body[0]);
    else if (request.command === protocol.CMD.APPLY) { state.active = body[1]; ack(request.command, body[0]); }
    else if (request.command === protocol.CMD.SAVE) { state.saved = body[1]; ack(request.command, body[0]); }
    else if (request.command === protocol.CMD.ABORT) state.staged = null;
    else if (request.command === protocol.CMD.VOICE_BEGIN) { state.voiceStage={tx:body[0],slot:body[1],crc:body[4]|body[5]<<7|body[6]<<14,data:[]}; ack(request.command,body[0]); }
    else if (request.command === protocol.CMD.VOICE_DATA) { state.voiceStage.data.push(...body.slice(4)); ack(request.command,body[0]); }
    else if (request.command === protocol.CMD.VOICE_FINISH) { state.voiceStaged=state.voiceStage; state.voiceStage=null; ack(request.command,body[0]); }
    else if (request.command === protocol.CMD.VOICE_COMMIT) {
      const old=state.voiceBank[body[1]];
      if(old&&!body[2]){ack(request.command,body[0],4);return;}
      state.voiceBank[body[1]]={data:Uint8Array.from(state.voiceStaged.data),revision:(old?.revision||0)+1,sceneMask:old?.sceneMask||0}; state.voiceStaged=null; ack(request.command,body[0]);
    }
    else if (request.command === protocol.CMD.VOICE_READ) {
      const data=state.voiceBank[body[1]]?.data;
      for(let offset=0;offset<data.length;offset+=27){const chunk=Array.from(data.slice(offset,offset+27));reply(protocol.CMD.VOICE_READ_DATA,[body[0],body[1],offset&127,offset>>7,chunk.length,...chunk]);}
      ack(request.command,body[0]);
    }
    else if (request.command === protocol.CMD.VOICE_ABORT) { state.voiceStage=null; state.voiceStaged=null; }
    else if (request.command === protocol.CMD.PANEL_READ) {
      if (state.mainStoreInvalid) { ack(request.command,body[0],7); return; }
      if (state.panelPending) { ack(request.command, body[0], 3); return; }
      const bytes=state.panelBank[body[1]], crc=(panelCrc(bytes) ^ (state.badPanelCrc ? 1 : 0)) >>> 0, wire=[...Array.from({length:5},(_,i)=>Math.floor(crc/2**(7*i))&127),...protocol.pack7(bytes)];
      for(let off=0;off<wire.length;off+=26){const chunk=wire.slice(off,off+26);reply(protocol.CMD.PANEL_DATA,[body[0],body[1],off&127,off>>7,chunk.length,...chunk]);}
      ack(request.command,body[0]);
    } else if (request.command === protocol.CMD.PANEL_BEGIN) {
      state.panelStage={slot:body[1],expected:body.slice(2,7).reduce((n,v,i)=>n+v*2**(7*i),0),data:[]}; ack(request.command,body[0]);
    } else if (request.command === protocol.CMD.PANEL_DATA_WRITE) { state.panelStage.data.push(...body.slice(4)); ack(request.command,body[0]); }
    else if (request.command === protocol.CMD.PANEL_FINISH) { if(panelCrc(state.panelBank[body[1]])!==state.panelStage.expected) ack(request.command,body[0],2); else ack(request.command,body[0]); }
    else if (request.command === protocol.CMD.PANEL_COMMIT) {
      if (state.busyPanelAttempts > 0) { state.busyPanelAttempts--; ack(request.command,body[0],3); return; }
      if (state.failPanelSlot === body[1]) { ack(request.command,body[0],3); return; }
      if(panelCrc(state.panelBank[body[1]])!==state.panelStage.expected){ack(request.command,body[0],2);return;}
      state.panelBank[body[1]]=Uint8Array.from(protocol.unpack7(state.panelStage.data));state.panelStage=null;ack(request.command,body[0]);
    } else if (request.command === protocol.CMD.PANEL_APPLY) { state.sceneLive=Uint8Array.from(protocol.unpack7(state.panelStage.data));state.panelStage=null;ack(request.command,body[0]);
    } else if (request.command === protocol.CMD.PANEL_ABORT) { state.panelStage=null; }
  },
};
context.confirm = (message) => { confirmations.push(message); return confirmReplies.length ? confirmReplies.shift() : confirmResult; };
context.navigator = { requestMIDIAccess: async (options) => { assert.equal(options.sysex, true); return { inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]]) }; } };
runInNewContext(readFileSync(new URL("../web/sim/midi-device.js", import.meta.url), "utf8"), context);

const el = (id) => document.getElementById(id);
assert.equal(el("midiDeviceTransfer").disabled, true);
await el("midiDeviceConnect").emit("click");
assert.match(el("midiDeviceStatus").textContent, /Conectado/);
assert.deepEqual(state.commands, [protocol.CMD.CAPABILITIES], "connecting only queries capabilities");
state.legacyReply = true;
await assert.rejects(context.FMLiveMidiDevice.listFavorites(),/Firmware sem suporte/,'old firmware bank must not be mistaken for unified favorites');
state.legacyReply = false;
const favorites = await context.FMLiveMidiDevice.listFavorites();
assert.equal(favorites.list.length,128); assert.equal(favorites.list[127].patch,30); assert.equal(favorites.crc,0xdeadbeef);
await context.FMLiveMidiDevice.changeFavorite(127,0,0,31,favorites.crc);
assert.equal(state.personal[127],31);
await assert.rejects(context.FMLiveMidiDevice.changeFavorite(0,0,0,30,favorites.crc));
state.uninitialized = true;
const currentFavorites = await context.FMLiveMidiDevice.listFavorites();
await assert.rejects(context.FMLiveMidiDevice.changeFavorite(0,0,0,31,currentFavorites.crc), e => e.command === 94 && e.status === 7);
assert.equal(state.personal[0],30,'uninitialized store is not written without explicit approval');
await context.FMLiveMidiDevice.changeFavorite(0,0,0,31,currentFavorites.crc,true);
assert.equal(state.personal[0],31,'explicit initialization is passed to the firmware');
await el("midiDebugCapture").emit("click");
assert.deepEqual(savedDebug.map((batch) => batch.amostras.length), staticSite ? [] : [12, 12], "static hosting makes no server writes; local capture uses bounded batches");
assert.equal(state.commands.filter((c) => c === protocol.CMD.DEBUG_READ).length, 24);
assert.match(el("midiDeviceStatus").textContent, staticSite ? /24 amostras no navegador/ : /24 amostras salvas/);
assert.equal(el("midiDebugExport").disabled, false);
if (staticSite) {
  let exported;
  context.Blob = Blob;
  context.URL = { createObjectURL(blob) { exported = blob; return "blob:test"; }, revokeObjectURL() {} };
  document.createElement = () => ({ click() {} });
  await el("midiDebugExport").emit("click");
  assert.equal(JSON.parse(await exported.text()).amostras.length, 24, "download contains all batches");
}
const canonical = (data) => Array.from(context.DX7File.normalizePacked(data));
const imported = { name:"Test DX7", packed:true, data:canonical(Array.from({length:128},(_,i)=>i&127)) };
const sent = await context.FMLiveMidiDevice.sendLibraryVoice(imported, 3, (message)=>{el("midiDeviceStatus").textContent=message;});
assert.equal(sent,true);
assert.deepEqual(Array.from(state.voiceBank[3].data),imported.data,"library voice commits only after confirmation and verifies readback");
assert.equal(confirmations.length,1,"empty target still requires explicit persistent-write confirmation");
const installed = await context.FMLiveMidiDevice.listLibrarySlots();
assert.equal(installed.initialized,true); assert.equal(installed.length,48);
assert.equal(installed[3].revision,1); assert.deepEqual(Array.from(installed[3].packed),imported.data,'installed DX7 bytes are captured for revalidation');
state.voiceBank[4]={data:Uint8Array.from(imported.data),revision:8,sceneMask:5};
const replacement={name:"Replacement DX7",packed:true,data:canonical(Array.from({length:128},(_,i)=>(127-i)&127))};
assert.equal(await context.FMLiveMidiDevice.sendLibraryVoice(replacement,4),true);
assert.deepEqual(Array.from(state.voiceBank[4].data),replacement.data);
assert.equal(state.voiceBank[4].revision,9,"confirmed replacement advances the voice revision");
assert.equal(confirmations.length,3,"occupied slot gets an impact prompt and a separate final-write confirmation");
assert.match(confirmations[1],/1, 3/,"overwrite prompt names the scenes that reference the destination");
const batchVoices=[{name:"Batch A",packed:true,data:canonical(Array.from({length:128},(_,i)=>i&127))},{name:"Batch B",packed:true,data:canonical(Array.from({length:128},(_,i)=>(i+3)&127))}];
const batchProgress=[];
const confirmationsBeforeBatch = confirmations.length;
const batchResult=await context.FMLiveMidiDevice.sendLibraryVoices(batchVoices,10,(message)=>{batchProgress.push(message); if(message.includes("Batch A foi gravada")) context.FMLiveMidiDevice.cancelLibraryVoiceBatch();});
assert.equal(batchResult.cancelled,true,"batch cancellation stops before starting the next item");
assert.equal(confirmations.length - confirmationsBeforeBatch, 1, "the whole batch needs just one confirmation");
assert.equal(batchResult.results.filter((item)=>item.ok).length,1,"batch reports each item separately");
assert.deepEqual(Array.from(state.voiceBank[10].data),batchVoices[0].data);
assert.equal(state.voiceBank[11],null,"cancelled batch leaves following slots untouched");
assert.ok(batchProgress.some((message)=>message.includes("1/2")),"batch reports item progress");
const beforeCompleteBatch = confirmations.length;
const completeBatch = await context.FMLiveMidiDevice.sendLibraryVoices([batchVoices[0], batchVoices[1], imported], 20, () => {});
assert.equal(completeBatch.results.filter((item) => item.ok).length, 3, 'all batch items are committed and read back');
assert.equal(confirmations.length - beforeCompleteBatch, 1, 'completed batch asks only once');
const sparseConfirmation = confirmations.length;
const sparse = await context.FMLiveMidiDevice.sendLibraryVoices(batchVoices, 0, () => {}, [35, 47]);
assert.deepEqual(Array.from(sparse.results, x => x.slot), [35, 47]);
assert.deepEqual(Array.from(state.voiceBank[35].data), batchVoices[0].data);
assert.deepEqual(Array.from(state.voiceBank[47].data), batchVoices[1].data);
assert.equal(state.voiceBank[36], null, 'sparse restore preserves empty intermediate slots');
assert.equal(confirmations.length - sparseConfirmation, 1, 'sparse batch has one confirmation');
const stableSlots = await context.FMLiveMidiDevice.listLibrarySlots(() => {}, true);
assert.equal(stableSlots[47].revision, 1, 'stable scan includes restored voice');
await assert.rejects(context.FMLiveMidiDevice.listLibrarySlots(message => {
  if (message.startsWith('Conferindo espaço 48 ')) state.voiceBank[47].revision++;
}, true), /mudou durante a leitura/, 'backup detects an altered DX7 bank');
const preset = new Uint8Array(89); preset[0]=3; preset[21]=64; preset[42]=120; preset[63]=60; preset[76]=104; preset[1]=30; preset[13]=10; preset[14]=80; preset[16]=1;
const before = await context.FMLiveMidiDevice.listPresets(() => {}); assert.equal(before.length,16);
assert.equal(await context.FMLiveMidiDevice.sendPreset(preset,4,[0,0,0],()=>{}),true);
assert.deepEqual(Array.from(state.panelBank[4]),Array.from(preset));
const legacy=preset.slice(); legacy[0]=2; legacy[21]=5; legacy[42]=0; legacy[63]=0; legacy[76]&=3;
assert.equal(await context.FMLiveMidiDevice.sendPreset(legacy,6,[0,0,0],()=>{}),true);
assert.equal(state.panelBank[6][0],3,'older records are converted before transfer');
assert.equal(state.panelBank[6][21]&15,5); assert.equal(state.panelBank[6][42],120); assert.equal(state.panelBank[6][63],60);
const after=await context.FMLiveMidiDevice.listPresets(()=>{}); assert.deepEqual(Array.from(after[4].data),Array.from(preset));
state.badPanelCrc=true; await assert.rejects(context.FMLiveMidiDevice.listPresets(()=>{}),/checksum/i); state.badPanelCrc=false;
state.panelPending=true; await assert.rejects(context.FMLiveMidiDevice.listPresets(()=>{}),/salvando/); state.panelPending=false;
const live=preset.slice();live[1]=31;assert.equal(await context.FMLiveMidiDevice.applyPresetLive(live,4,[0,0,0],()=>{}),true);
assert.deepEqual(Array.from(state.sceneLive),Array.from(live));assert.deepEqual(Array.from(state.panelBank[4]),Array.from(preset));
const restoreBank = Array.from({length:16}, (_,slot) => { const bytes=new Uint8Array(89); bytes[0]=3; bytes[21]=64; bytes[42]=120; bytes[63]=60; bytes[76]=104; if (slot !== 5) bytes[1]=30+slot; return {slot,bytes,revisions:[0,0,0]}; });
state.panelPending=true;
const beforePendingRestore=state.commands.length;
await assert.rejects(context.FMLiveMidiDevice.restorePresets(restoreBank,()=>{}),/ainda está salvando/);
assert(!state.commands.slice(beforePendingRestore).includes(0x5e),'a busy bank is never treated as an invalid bank');
state.panelPending=false;
let confirmationCount = confirmations.length;
confirmResult=false;
assert.equal(await context.FMLiveMidiDevice.restorePresets(restoreBank,()=>{}),false);
assert.equal(confirmations.length-confirmationCount,1,'one confirmation covers the entire backup');
assert.deepEqual(Array.from(state.panelBank[4]),Array.from(preset),'cancellation changes no preset');
confirmResult=true; confirmationCount=confirmations.length;
assert.equal(await context.FMLiveMidiDevice.restorePresets(restoreBank,()=>{}),true);
assert.equal(confirmations.length-confirmationCount,1);
for (let slot=0;slot<16;slot++) assert.deepEqual(Array.from(state.panelBank[slot]),Array.from(restoreBank[slot].bytes),'every position is restored, including empty ones');
confirmationCount=confirmations.length;
const commandsBeforeEqual=state.commands.length;
assert.equal(await context.FMLiveMidiDevice.restorePresets(restoreBank,()=>{}),true);
assert.equal(confirmations.length,confirmationCount,'identical backup does not prompt for a write');
assert(!state.commands.slice(commandsBeforeEqual).includes(protocol.CMD.PANEL_COMMIT),'identical backup does not write flash');
const changedBank=restoreBank.map(item=>({...item,bytes:item.bytes.slice()}));
for(let i=0;i<4;i++) changedBank[i].bytes[13]=8;
state.busyPanelAttempts=2;
assert.equal(await context.FMLiveMidiDevice.restorePresets(changedBank,()=>{}),true,'temporary busy status is retried safely');
assert.equal(state.busyPanelAttempts,0);
for(let i=0;i<4;i++) changedBank[i].bytes[13]=9;
state.failPanelSlot=3;
await assert.rejects(context.FMLiveMidiDevice.restorePresets(changedBank,()=>{}),/3\/16.*posição 4.*ocupado.*não foi gravada/,'persistent busy status reports the completed count and safe refusal');
delete state.failPanelSlot;
state.mainStoreInvalid=true;
const favoritesBeforeRecovery=state.personal.slice(), crcBeforeRecovery=state.personalCrc;
const commandsBeforeRecovery=state.commands.length;
await assert.rejects(context.FMLiveMidiDevice.listPresets(()=>{}),/banco principal.*não foi validado/,'an unreadable bank cannot be exported as a valid backup');
confirmResult=false;
assert.equal(await context.FMLiveMidiDevice.restorePresets(restoreBank,()=>{}),false,'initialization can be declined');
assert(!state.commands.slice(commandsBeforeRecovery).includes(0x5e),'cancellation does not initialize the bank');
assert.equal(state.mainStoreInvalid,true);
confirmResult=true; confirmationCount=confirmations.length;
assert.equal(await context.FMLiveMidiDevice.restorePresets(restoreBank,()=>{}),true,'restoration initializes an unreadable shared bank');
assert.equal(confirmations.length-confirmationCount,1,'one confirmation explains initialization and restoration');
assert.match(confirmations.at(-1),/favoritos e MIDI/);
assert.equal(state.mainStoreInvalid,false);
assert.deepEqual(state.personal,favoritesBeforeRecovery,'initialization preserves the in-memory favorites');
assert.equal(state.personalCrc,crcBeforeRecovery);
for (let slot=0;slot<16;slot++) assert.deepEqual(Array.from(state.panelBank[slot]),Array.from(restoreBank[slot].bytes));
state.mainStoreInvalid=true; state.failInitialization=true;
const commandsBeforeInitFail=state.commands.length;
await assert.rejects(context.FMLiveMidiDevice.restorePresets(restoreBank,()=>{}),/não conseguiu gravar o banco principal/,'failed initialization is reported');
assert(!state.commands.slice(commandsBeforeInitFail).includes(protocol.CMD.PANEL_COMMIT),'failed initialization never writes a preset');
delete state.failInitialization; delete state.mainStoreInvalid;
const voiceRef=await context.FMLiveMidiDevice.resolveSceneVoice(10,Uint8Array.from(batchVoices[0].data));
assert.equal(voiceRef.revision,1,"scene user-voice mapping returns the persisted revision after exact voice comparison");
bankInitialized=false; confirmResult=false;
const commandsBeforeUnknown = state.commands.length;
const unknown = await context.FMLiveMidiDevice.listLibrarySlots();
assert.equal(unknown.initialized,false); assert.equal(unknown.length,0,'invalid DX7 bank is not reported as empty slots');
assert(!state.commands.slice(commandsBeforeUnknown).includes(protocol.CMD.VOICE_INSPECT),'invalid bank is not scanned as empty');
const uninitializedPromptAt=confirmations.length;
assert.equal(await context.FMLiveMidiDevice.sendLibraryVoice(imported,5),false,"uninitialized bank can be declined before staging");
assert.equal(state.voiceBank[5],null,"declining first-bank initialization leaves memory untouched");
assert.match(confirmations[uninitializedPromptAt],/banco DX7 não foi validado/i);
assert.match(confirmations[uninitializedPromptAt],/dados anteriores podem ser substituídos/i);
confirmResult=true;
const beforeFreshCommit=confirmations.length;
confirmReplies.push(true,false);
assert.equal(await context.FMLiveMidiDevice.sendLibraryVoice(imported,5),false,'first-use final confirmation can still be declined');
assert.equal(state.voiceBank[5],null,'declining final confirmation leaves the first-use bank untouched');
assert.match(confirmations[beforeFreshCommit+1],/será inicializado/i);
confirmReplies.push(true,true);
assert.equal(await context.FMLiveMidiDevice.sendLibraryVoice(imported,5),true,'first-use send completes after both confirmations');
assert.deepEqual(Array.from(state.voiceBank[5].data),imported.data,'first-use send is read back exactly');
bankInitialized=true;
await el("midiDeviceRead").emit("click");
assert.match(el("midiDeviceDiff").textContent, /são iguais/);
await el("midiDeviceTransfer").emit("click");
assert.equal(state.active, null, "transfer does not apply the profile");
assert.equal(state.saved, null, "transfer does not persist the profile");
assert.equal(el("midiDeviceApply").disabled, false);
await el("midiDeviceApply").emit("click");
assert.equal(state.active, 0);
assert.equal(state.saved, null, "apply stays temporary");
await el("midiDeviceSave").emit("click");
assert.equal(state.saved, 0, "save requires the explicit confirmation path");
console.log("MIDI device UI: SysEx permission, capability probe, readback, staged transfer, and explicit apply/save OK");
