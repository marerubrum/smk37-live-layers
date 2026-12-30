import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(resolve(root, "firmware/src/usb.c"), "utf8");
const store = readFileSync(resolve(root, "firmware/src/lgs_store.h"), "utf8");
const platform = readFileSync(resolve(root, "firmware/src/platform.c"), "utf8");
const playbackReset = source.slice(source.indexOf("static void uac_play_ep4_reset"), source.indexOf("static void uac_stream"));
assert.match(playbackReset, /sie_wr\(S_INDEX,\s*4\)[\s\S]*?sie_wr\(S_RXCSR1,\s*0x90\)[\s\S]*?sie_wr\(S_RXCSR2,\s*0x40\)/,
  "EP4 OUT must be configured for isochronous audio after its FIFO is flushed");
const playbackService = source.slice(source.indexOf("static void uac_play_service"), source.indexOf("static void usb_poll"));
assert.match(playbackService, /csr\s*=\s*\(csr\s*&\s*~0x164u\)\s*\|\s*0x10u[\s\S]*?sie_wr\(S_RXCSR2,\s*csr\s*>>\s*8\)/,
  "releasing an OUT packet must preserve EP4's isochronous mode");
assert.match(source, /s\[4\]\s*==\s*UAC_ASO_IF[\s\S]*?uac_play_ep4_reset\(\)[\s\S]*?uac_playback_stream\(wvalue\)/,
  "playback interface changes must reset EP4 before starting the stream");
const audioService = source.slice(source.indexOf("static void uac_service(void)\n{"), source.indexOf("static void uac_play_service(void)\n{"));
assert.match(audioService, /uac_playback\.active\)\s*uac_play_service\(\);[\s\S]*?if\s*\(!usb\.up\s*\|\|\s*!usb\.config\s*\|\|\s*!uac\.alt\)/,
  "playback packets must be serviced before the capture-only early return");
const timer = platform.slice(platform.indexOf("void fm1_timer5_irq(void)"), platform.indexOf("extern void isr_timer5(void)"));
assert.match(timer, /if\s*\(in_audio\)\s*\{\s*if\s*\(usb_due\)\s*UAC_ONLY\(uac_service\(\)\)/,
  "audio USB service must continue at the timer cadence during a render");
const start = source.indexOf("case 0x0009:");
const end = source.indexOf("case 0x8008:", start);
assert(start >= 0 && end > start, "SET_CONFIGURATION handler not found");
const body = source.slice(start, end);
assert.match(body, /midi_out_link\+\+\s*;[\s\S]*?usb\.config\s*=\s*s\[2\]\s*;/,
  "SET_CONFIGURATION must advance the USB MIDI link generation");
assert.match(
  body,
  /if\s*\(usb\.config\s*==\s*1u\)\s*\{\s*mo_r\s*=\s*mo_w\s*;[\s\S]*?ep1_config\s*\(\s*\)\s*;\s*\}/,
  "USB MIDI queue must be flushed before enabling EP1 for a new link",
);
const busReset = source.slice(source.indexOf("if (iu & 0x04u)"));
assert.match(busReset, /mo_r\s*=\s*mo_w\s*;/, "bus reset queue flush regressed");
assert.match(busReset, /usb\.config\s*=\s*0\s*;\s*midi_out_link\+\+\s*;/,
  "bus reset must invalidate pending USB MIDI senders");
const send = source.slice(source.indexOf("static int midi_out_try_link"), source.indexOf("static void midi_out_event"));
assert.match(send, /link\s*!=\s*midi_out_link[\s\S]*?w\s*-\s*mo_r\s*>=\s*MQ/,
  "USB MIDI enqueue must reject stale links and a full queue");
assert.match(send, /mo_w\s*=\s*w\s*\+\s*1u[\s\S]*?link\s*!=\s*midi_out_link[\s\S]*?mo_r\s*=\s*mo_w/,
  "USB MIDI enqueue must recheck the link after publishing");
const saveBegin = source.slice(source.indexOf("static int usb_audio_save_begin"), source.indexOf("static void usb_audio_save_end"));
assert.match(saveBegin, /fm1_irq_off\(\)[\s\S]*?uac\.alt[\s\S]*?uac_playback\.active[\s\S]*?usb_audio_save_reserved\s*=\s*1u[\s\S]*?fm1_irq_on\(\)/,
  "flash reservation must atomically reject active USB capture/playback before starting the save");
assert.match(source,
  /if\s*\(usb\.config\s*&&\s*s\[0\]\s*==\s*0x01u\s*&&\s*s\[1\]\s*==\s*0x0Bu\s*&&\s*wvalue\s*==\s*1u\s*&&[\s\S]*?!usb_audio_save_allow_alt\(s\[4\],\s*wvalue\)\)\s*return;[\s\S]*?switch/,
  "host SET_INTERFACE alt 1 must stay pending until the reservation clears");
assert.match(store,
  /if\s*\(!usb_audio_save_begin\(\)\)\s*return 0;[\s\S]*?rc\s*=\s*ab_commit[\s\S]*?usb_audio_save_end\(\)/,
  "the complete A/B commit must be protected by the USB audio reservation");
console.log("USB MIDI reconfiguration: stale events discarded before EP1 is enabled");
console.log("USB audio save gate: reserve inactive streams and defer alt 1: OK");
