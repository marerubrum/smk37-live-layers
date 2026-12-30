// SPDX-License-Identifier: GPL-3.0-only
// LiveGomezSynth in an AudioWorklet: lgs.wasm is the firmware (firmware/src/lgs_app.c) on a simulated SMK-37
// (web/sim/sim.c). Each 128-frame render quantum runs the device's clock: the ISR's 256-frame blocks are served out of
// sim_render, the main loop runs once per millisecond of it. ~30 times a second the screen (when it changed), the LEDs
// and a few state probes go to the page.
// After SMKSYNTH / Makkuro37 / winampFM web simulators (GPL-3.0).
class LGS extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions || {};
    this.ex = null;
    this.fbHash = -1;
    this.lastPost = 0;
    try {
      const mod = new WebAssembly.Module(o.wasm);
      this.ex = new WebAssembly.Instance(mod, {}).exports;
      // the image must be in place before sim_init: the firmware's start-up reads it
      if (o.db && o.db.byteLength >= 16 && o.db.byteLength <= this.ex.sim_db_size()) {
        new Uint8Array(this.ex.memory.buffer, this.ex.sim_stage(), o.db.byteLength).set(new Uint8Array(o.db));
        this.ex.sim_stage_set(o.db.byteLength);
      }
      this.ex.sim_splash_set(5000);   // the start-up splash, like the keyboard
      if (this.ex.sim_init(44100) !== 0) throw new Error("sim_init failed");
      this.ex.sim_start_synth();
      if (o.master !== undefined) this.ex.sim_master(o.master);
      const keyCurve = Number.isInteger(o.keyCurve) ? o.keyCurve : (o.curve | 0);
      const padCurve = Number.isInteger(o.padCurve) ? o.padCurve : (o.curve | 0);
      this.ex.sim_velocity_curves(keyCurve, padCurve);
      if (o.midiMap && !this.ex.sim_midi_map(o.midiMap.keys, o.midiMap.pads, ...o.midiMap.faders)) throw Error("Invalid MIDI map");
      this.ex.sim_mode(o.mode === 1 ? 1 : 0);
      const mem = new Uint8Array(this.ex.memory.buffer);
      const patches = [];
      for (let i = 0; i < this.ex.sim_patch_n(); i++) {
        const p = this.ex.sim_patch_name(i); let end = p;
        while (mem[end]) end++;
        let name = ""; for (let j = p; j < end; j++) name += String.fromCharCode(mem[j]);
        const id = this.ex.sim_patch_id(i);
        patches.push({ id, name, engine: this.ex.sim_patch_engine(i), tweaks: Array.from({length:4}, (_, n) => this.ex.sim_patch_default_tweak(id, n)) });
      }
      this.port.postMessage({ t: "ready", patches });
    } catch (err) {
      this.ex = null;
      this.port.postMessage({
        t: "error",
        message: String((err && err.message) || err),
      });
    }
    this.port.onmessage = (e) => this.onMessage(e.data);
  }
  onMessage(m) {
    const ex = this.ex;
    if (!ex) return;
    if (m.t === "key") ex.sim_key(m.k, m.down ? 1 : 0);
    else if (m.t === "btn") ex.sim_button(m.b, m.down ? 1 : 0);
    else if (m.t === "enc") ex.sim_enc(m.e, m.steps | 0);
    else if (m.t === "midi") ex.sim_midi(m.d[0] | 0, m.d[1] | 0, m.d[2] | 0);
    else if (m.t === "master") ex.sim_master(m.v | 0);
    else if (m.t === "pad") ex.sim_pad(m.p, m.v | 0);
    else if (m.t === "fader") ex.sim_fader(m.f, m.v | 0);
    else if (m.t === "wheel") ex.sim_wheel(m.w, m.v | 0);
    else if (m.t === "pedal") ex.sim_pedal(m.v | 0);
    else if (m.t === "vel") ex.sim_velocity(m.v | 0);
    else if (m.t === "curve") ex.sim_velocity_curve(m.v | 0);
    else if (m.t === "curves") ex.sim_velocity_curves(m.keys | 0, m.pads | 0);
    else if (m.t === "mode") ex.sim_mode(m.v | 0);
    else if (m.t === "midiMap") ex.sim_midi_map(m.keys, m.pads, ...m.faders);
    else if (m.t === "midiProfile") {
      const bytes = Uint8Array.from(m.bytes || []);
      if (bytes.length === 130) {
        new Uint8Array(ex.memory.buffer, ex.sim_midi_profile_stage(), bytes.length).set(bytes);
        if (!ex.sim_midi_profile_apply(bytes[1])) this.port.postMessage({ t: "error", message: "Perfil MIDI inválido" });
      }
    }
    else if (m.t === "fmStart") ex.sim_fm_layers_begin();
    else if (m.t === "fmLayer") ex.sim_fm_layer(m.p | 0, m.patch | 0, m.enabled ? 1 : 0, m.volume | 0, m.pan | 0, m.octave | 0, m.cents | 0);
    else if (m.t === "fmSends") ex.sim_fm_sends(m.p | 0, m.chorus | 0, m.delay | 0, m.reverb | 0);
    else if (m.t === "fmChorus") ex.sim_fm_chorus(m.rate | 0, m.depth | 0, m.mix | 0);
    else if (m.t === "padCutoff") ex.sim_pad_filter(m.value | 0);
    else if (m.t === "previewPatch") { ex.sim_panic(); ex.sim_load_patch(m.patch | 0); }
    else if (m.t === "previewVoice") {
      const bytes = Uint8Array.from(m.data || []);
      if (bytes.length === (m.packed ? 128 : 155)) {
        ex.sim_panic(); ex.sim_fm_layers_begin();
        ex.sim_fm_layer(0, m.patch | 0, 1, 80, 0, 0, 0);
        ex.sim_fm_layer(1, m.patch | 0, 0, 80, 0, 0, 0);
        ex.sim_fm_layer(2, m.patch | 0, 0, 80, 0, 0, 0);
        new Uint8Array(ex.memory.buffer, ex.sim_dx7_stage(), bytes.length).set(bytes);
        ex.sim_dx7_import(0, m.packed ? 1 : 0);
      }
    }
    else if (m.t === "fmImport") {
      const bytes = Uint8Array.from(m.data || []);
      if (bytes.length === (m.packed ? 128 : 155)) {
        new Uint8Array(ex.memory.buffer, ex.sim_dx7_stage(), bytes.length).set(bytes);
        ex.sim_dx7_import(m.p | 0, m.packed ? 1 : 0);
      }
    }
    else if (m.t === "panic") ex.sim_panic();
  }
  publish() {
    const ex = this.ex,
      tr = [];
    const msg = {
      t: "frame",
      leds: ex.sim_leds_buttons(),
      pads: [],
      prog: ex.sim_prog(),
      voices: ex.sim_voices(),
      peak: ex.sim_peak(),
      master: ex.sim_master_current(),
      ms: ex.sim_ms(),
      midi: [],
      midiOverflow: ex.sim_output_overflow(),
      layers: [0, 1, 2].map((i) => !!ex.sim_line(i, 9)),
    };
    for (let event; (event = ex.sim_output_next()) !== 0;) msg.midi.push(event);
    for (let i = 0; i < 16; i++) msg.pads.push(ex.sim_pad_rgb(i));
    const h = ex.sim_fb_hash();
    if (h !== this.fbHash) {
      this.fbHash = h;
      msg.fb = new Uint16Array(
        ex.memory.buffer,
        ex.sim_fb(),
        240 * 240,
      ).slice();
      tr.push(msg.fb.buffer);
    }
    if (ex.sim_db_dirty()) {
      const db = new Uint8Array(ex.memory.buffer, ex.sim_db_export(), ex.sim_db_size()).slice();
      msg.db = db.buffer;
      tr.push(msg.db);
    }
    this.port.postMessage(msg, tr);
  }
  process(inputs, outputs) {
    const ex = this.ex;
    if (!ex) return true;
    const out = outputs[0],
      n = out[0].length;
    ex.sim_render(n);
    out[0].set(new Float32Array(ex.memory.buffer, ex.sim_out_l(), n));
    if (out[1])
      out[1].set(new Float32Array(ex.memory.buffer, ex.sim_out_r(), n));
    if (currentTime - this.lastPost >= 1 / 30) {
      this.lastPost = currentTime;
      this.publish();
    }
    return true;
  }
}
registerProcessor("lgs", LGS);
