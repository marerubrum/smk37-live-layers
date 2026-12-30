// SPDX-License-Identifier: GPL-3.0-only
// LiveGomezSynth simulator, the page: builds the SMK-37 panel (8 knobs, 4 faders, 16 RGB pads, 18 buttons, 37 keys),
// starts the AudioWorklet (worklet.js runs lgs.wasm, the firmware), draws its 240 x 240 screen, pad and button LEDs, and
// feeds it the mouse, touch, the computer keyboard and Web MIDI.
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  fetch("version.json")
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((j) => {
      $("#ver").textContent = "v" + j.version;
      $("#ver").title = "Simulator build " + j.built;
    })
    .catch(() => {
      $("#ver").textContent = "dev build";
    });

  // the firmware's numbers (firmware/src/platform.c: BTN_*; lgs_input.h: LGS_K*)
  const BTN = [
    ["KNOB BANK", 0],
    ["FADER BANK", 1],
    ["<", 2],
    [">", 3],
    ["OCT-", 4],
    ["OCT+", 5],
    ["ARP", 6],
    ["NOTE REPEAT", 7],
    ["SCALE", 8],
    ["CHORD", 9],
    ["GLOBE", 10],
    ["BT", 11],
    ["PATCH", 12],
    ["PARA", 13],
    ["FX", 14],
    ["SEQ", 15],
    ["SEQ PLAY", 16],
    ["SEQ REC", 17],
  ];
  const KNOB_LABELS = ["K1", "K2", "K3", "K4", "K5", "K6", "K7", "K8 MASTER"];
  const FADER_LABELS = ["CHORUS", "DELAY", "DIST", "REVERB"];
  const S = {
    node: null,
    ctx: null,
    wasm: null,
    mainGain: null,
    previewNode: null,
    previewGain: null,
    on: false,
    starting: false,
    master: 724,
    keyCurve: 0,
    padCurve: 0,
    mode: 0,
    layersActive: false,
    midi: null,
    midiSel: "",
  };
  const SETTINGS_KEY = "smk-fm-live-virtual-settings-v01";
  const MIDI_MAP_KEY = "smk-fm-live-midi-map-v01";
  const validMap = (v) => v && Number.isInteger(v.keys) && v.keys >= 0 && v.keys < 16 && Number.isInteger(v.pads) && v.pads >= 0 && v.pads < 16 && Array.isArray(v.faders) && v.faders.length === 4 && v.faders.every((x) => Number.isInteger(x) && x >= 0 && x < 120 && x !== 64);
  S.midiMap = { keys: 0, pads: 9, faders: [20,21,22,23] };
  try { const map = JSON.parse(localStorage.getItem(MIDI_MAP_KEY) || "null"); if (validMap(map)) S.midiMap = map; } catch (e) {}
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    const oldCurve = Number.isInteger(saved.curve) && saved.curve >= 0 && saved.curve <= 2 ? saved.curve : 0;
    S.keyCurve = Number.isInteger(saved.keyCurve) && saved.keyCurve >= 0 && saved.keyCurve < 4 ? saved.keyCurve : oldCurve;
    S.padCurve = Number.isInteger(saved.padCurve) && saved.padCurve >= 0 && saved.padCurve < 4 ? saved.padCurve : oldCurve;
    S.mode = saved.mode === 1 ? 1 : 0;
  } catch (e) {}
  const saveSettings = () => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ keyCurve: S.keyCurve, padCurve: S.padCurve, mode: S.mode })); } catch (e) {}
  };

  // user data (favorites, performances): the firmware's own image, kept in localStorage
  const DB_KEY = "lgs-user-db-v1";
  const loadDb = () => {
    try {
      const t = localStorage.getItem(DB_KEY);
      if (!t) return null;
      const b = atob(t),
        a = new Uint8Array(b.length);
      for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
      return a.buffer;
    } catch (e) {
      return null;
    }
  };
  const saveDb = (buf) => {
    try {
      let s = "";
      new Uint8Array(buf).forEach((x) => (s += String.fromCharCode(x)));
      localStorage.setItem(DB_KEY, btoa(s));
    } catch (e) {}
  };

  const send = (m) => {
    if (S.node) S.node.port.postMessage(m);
  };
  globalThis.FMLiveSimulatorApplyMidiProfile = (bytes, colors) => {
    if (!S.on || !S.node) return false;
    send({ t: "midiProfile", bytes });
    document.querySelectorAll("#pads .pad").forEach((pad, i) => { pad.style.borderColor = colors[i]; });
    return true;
  };

  // ---- the screen
  const cv = $("#screen"),
    cx = cv.getContext("2d"),
    img = cx.createImageData(240, 240);
  const bigCx = $("#screenBig").getContext("2d");
  bigCx.imageSmoothingEnabled = false;
  const R5 = new Uint8Array(32).map((_, i) => ((i * 255) / 31) | 0),
    G6 = new Uint8Array(64).map((_, i) => ((i * 255) / 63) | 0);
  const draw = (fb) => {
    const d = img.data;
    for (let k = 0, j = 0; k < 57600; k++, j += 4) {
      const v = fb[k];
      d[j] = R5[v >> 11];
      d[j + 1] = G6[(v >> 5) & 63];
      d[j + 2] = R5[v & 31];
      d[j + 3] = 255;
    }
    cx.putImageData(img, 0, 0);
    bigCx.drawImage(cv, 0, 0, 480, 480);
  };
  cx.fillStyle = "#000";
  cx.fillRect(0, 0, 240, 240);

  // ---- power on
  const power = $("#power");
  const say = (a, b) => {
    power.querySelector(".p1").textContent = a;
    power.querySelector(".p2").textContent = b;
  };
  async function start() {
    if (S.on || S.starting) return;
    S.starting = true;
    say("Starting…", "loading the firmware");
    try {
      if (!window.AudioWorkletNode)
        throw new Error("this browser has no AudioWorklet");
      const Ctx = window.AudioContext || window.webkitAudioContext;
      try {
        S.ctx = new Ctx({ sampleRate: 44100, latencyHint: "interactive" });
      } catch (e) {
        S.ctx = new Ctx({ latencyHint: "interactive" });
      }
      if (S.ctx.sampleRate !== 44100)
        throw new Error(
          "the audio runs at " +
            S.ctx.sampleRate +
            " Hz, the firmware wants 44100",
        );
      const resumed = S.ctx.resume();
      const [wasm] = await Promise.all([
        fetch("lgs.wasm").then((r) => {
          if (!r.ok) throw new Error("lgs.wasm: " + r.status);
          return r.arrayBuffer();
        }),
        S.ctx.audioWorklet.addModule("worklet.js"),
      ]);
      S.wasm = wasm;
      S.node = new AudioWorkletNode(S.ctx, "lgs", {
        numberOfInputs: 0,
        outputChannelCount: [2],
        processorOptions: { wasm, master: S.master, keyCurve: S.keyCurve, padCurve: S.padCurve, mode: S.mode, midiMap: S.midiMap, db: loadDb() },
      });
      S.node.port.onmessage = (msg) => {
        const m = msg.data;
        if (m.t === "frame") {
          if (m.db) saveDb(m.db);
          if (m.midi && m.midi.length) {
            const lines = m.midi.map((v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255].map((b) => b.toString(16).padStart(2, "0").toUpperCase()).join(" "));
            const monitor = $("#midiMonitor");
            monitor.textContent = (monitor.textContent + "\n" + lines.join("\n")).split("\n").slice(-16).join("\n");
          }
          if (m.midiOverflow) $("#midiMsg").textContent = `Virtual MIDI monitor overflow: ${m.midiOverflow}`;
          frame(m);
        }
        else if (m.t === "ready") {
          initFmLayers(m.patches || []);
          S.on = true;
          power.hidden = true;
          $("#startAudio").hidden = true;
          $("#audioStatus").textContent = "Áudio pronto";
          $("#audioStatus").classList.add("ready");
        } else if (m.t === "error") {
          say("Error", m.message);
          S.starting = false;
        }
      };
      S.mainGain = S.ctx.createGain();
      S.node.connect(S.mainGain).connect(S.ctx.destination);
      await resumed;
    } catch (e) {
      S.starting = false;
      say("Could not start", String((e && e.message) || e));
    }
  }
  power.addEventListener("click", start);
  $("#startAudio").addEventListener("click", start);
  function stopAudition() {
    if (!S.previewNode) return;
    if (S.previewNode) { S.previewNode.port.postMessage({t:"panic"}); S.previewNode.disconnect(); S.previewGain.disconnect(); S.previewNode = null; S.previewGain = null; }
    if (S.mainGain) S.mainGain.gain.value = 1;
    $("#auditionPanel").hidden = true;
  }
  function audition(patch, voice, name) {
    if (!S.on || !S.wasm) return false;
    if (!S.previewNode) {
      send({t:"panic"});
      S.previewNode = new AudioWorkletNode(S.ctx, "lgs", {numberOfInputs:0, outputChannelCount:[2], processorOptions:{wasm:S.wasm,master:S.master,mode:0}});
      S.previewGain = S.ctx.createGain(); S.previewNode.connect(S.previewGain).connect(S.ctx.destination);
    }
    S.mainGain.gain.value = 0;
    if (voice) S.previewNode.port.postMessage({t:"previewVoice",patch,packed:voice.packed,data:voice.data});
    else S.previewNode.port.postMessage({t:"previewPatch",patch});
    $("#auditionName").textContent = name;
    $("#auditionDescription").textContent = "Som do computador. Toque no SMK conectado ou use as teclas abaixo.";
    $("#auditionKeys").hidden = false;
    $("#auditionPanel").hidden = false;
    S.ctx.resume();
    return true;
  }
  $("#auditionStop").addEventListener("click", stopAudition);
  for (let i = 0; i < 13; i++) {
    const button = document.createElement("button"); button.type = "button"; button.textContent = ["Dó","Dó♯","Ré","Ré♯","Mi","Fá","Fá♯","Sol","Sol♯","Lá","Lá♯","Si","Dó"][i];
    button.className = [1,3,6,8,10].includes(i) ? "audition-key black" : "audition-key";
    const play = (down) => S.previewNode?.port.postMessage({t:"midi",d:[down ? 0x90 : 0x80,60+i,down ? 100 : 0]});
    button.addEventListener("pointerdown", (e) => { e.preventDefault(); button.setPointerCapture(e.pointerId); play(true); });
    button.addEventListener("pointerup", () => play(false)); button.addEventListener("pointercancel", () => play(false));
    button.addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); play(true); } });
    button.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); play(false); } });
    button.addEventListener("blur", () => play(false));
    $("#auditionKeys").append(button);
  }
  window.addEventListener("smk-midi-input", (event) => {
    const d = event.detail; if (!S.on || !Array.isArray(d)) return;
    if (S.previewNode) S.previewNode.port.postMessage({t:"midi",d});
    else send({t:"midi",d});
  });
  for (const id of ["#tabSimulator", "#tabMidi", "#tabGuide"]) $(id).addEventListener("click", stopAudition);
  window.addEventListener("simulator-tab-change", (event) => { if (event.detail !== 1) stopAudition(); });
  const LAYER_KEY = "smk-fm-live-layers-v02";
  let layerUpdaters = [];
  let fmPatches = [];
  let savedLayers = [];
  const PAD_CUTOFF_KEY = "smk-fm-live-pad-cutoff-v01";
  const rangeReadouts = new WeakMap();
  function addRangeReadout(wrap, input, label, format = (v) => String(v)) {
    const heading = document.createElement("span"); heading.className = "range-heading";
    const name = document.createElement("span"); name.textContent = label;
    const output = document.createElement("output"); output.className = "range-value"; output.setAttribute("aria-hidden", "true");
    heading.append(name, output); wrap.append(heading, input);
    const refresh = () => { const text = format(+input.value); output.textContent = text; input.setAttribute("aria-valuetext", text); };
    rangeReadouts.set(input, refresh); input.addEventListener("input", refresh); refresh();
  }
  let padCutoff = 127;
  try { const saved = JSON.parse(localStorage.getItem(PAD_CUTOFF_KEY) || "127"); if (Number.isInteger(saved) && saved >= 0 && saved <= 127) padCutoff = saved; } catch (e) {}
  try { const s = JSON.parse(localStorage.getItem(LAYER_KEY) || "[]"); if (Array.isArray(s)) savedLayers = s; } catch (e) {}
  function initFmLayers(patches) {
    fmPatches = patches;
    renderFavoriteSources();
    layerUpdaters = [];
    const stage = $("#stageRows"); stage.replaceChildren();
    for (let p = 0; p < 3; p++) {
      const saved = savedLayers[p] || {};
      const validVoice = (v) => v && typeof v.packed === "boolean" && typeof v.name === "string" && Array.isArray(v.data) && v.data.length === (v.packed ? 128 : 155) && v.data.every((x) => Number.isInteger(x) && x >= 0 && x <= 127);
      let imported = validVoice(saved.dx7) ? saved.dx7 : null;
      let importedBank = Array.isArray(saved.bank) && saved.bank.length <= 32 && saved.bank.every(validVoice) ? saved.bank : [];
      const root = $("#fmLayer" + p);
      root.replaceChildren();
      root.className = "layer-card";
      const head = document.createElement("div"); head.className = "layer-card-head"; root.append(head);
      const title = document.createElement("strong"); title.textContent = ["EP 1", "EP 2", "Pad"][p]; head.append(title);
      const enabledLabel = document.createElement("label"); enabledLabel.className = "layer-switch"; enabledLabel.append("Ligada "); head.append(enabledLabel);
      const enabled = document.createElement("input"); enabled.type = "checkbox"; enabled.checked = p === 2 ? saved.enabled === true : saved.enabled !== false; enabled.setAttribute("aria-label", `Layer ${p + 1} enabled`); enabledLabel.append(enabled);
      const presetLabel = document.createElement("span"); presetLabel.className = "field-caption"; presetLabel.textContent = "TIMBRE"; root.append(presetLabel);
      const select = document.createElement("select"); select.setAttribute("aria-label", `Layer ${p + 1} preset`);
      for (const patch of patches) { const o = document.createElement("option"); o.value = patch.id; o.textContent = patch.name; select.append(o); }
      select.value = String(patches.some((x) => x.id === saved.patch) ? saved.patch : p === 0 ? 30 : p === 1 ? 31 : 105); root.append(select);
      const fileLabel = document.createElement("label"); fileLabel.className = "file-label"; fileLabel.append("Importar DX7 / SYX"); root.append(fileLabel);
      const file = document.createElement("input"); file.type = "file"; file.accept = ".syx,application/octet-stream"; file.setAttribute("aria-label", `Layer ${p + 1} DX7 SysEx file`); fileLabel.append(file);
      const voices = document.createElement("select"); voices.setAttribute("aria-label", `Layer ${p + 1} imported voice`); voices.hidden = true; root.append(voices);
      const populateVoices = (index) => {
        voices.replaceChildren();
        importedBank.forEach((voice, i) => { const o = document.createElement("option"); o.value = i; o.textContent = `${i + 1}: ${voice.name}`; voices.append(o); });
        voices.value = String(index >= 0 && index < importedBank.length ? index : 0);
        voices.hidden = importedBank.length < 2;
      };
      populateVoices(Number.isInteger(saved.bankIndex) ? saved.bankIndex : 0);
      const status = document.createElement("span"); status.className = "import-status"; status.textContent = imported ? ` ${imported.name}` : ""; root.append(status);
      const fields = [];
      const params = document.createElement("div"); params.className = "layer-params"; root.append(params);
      for (const [label, key, min, max, value] of [["Volume", "volume", 0, 99, 80], ["Pan", "pan", -64, 64, 0], ["Oitava", "octave", -2, 2, 0], ["Afinação (cents)", "cents", -50, 50, 0], ["Envio chorus", "chorus", 0, 127, 0], ["Envio delay", "delay", 0, 127, 0], ["Envio reverb", "reverb", 0, 127, 0]]) {
        const wrap = document.createElement("label");
        const input = document.createElement("input"); input.type = "range"; input.min = min; input.max = max; input.value = Number.isInteger(saved[key]) ? clamp(saved[key], min, max) : value; input.setAttribute("aria-label", `Layer ${p + 1} ${label}`);
        addRangeReadout(wrap, input, label, key === "cents" ? (v) => `${v > 0 ? "+" : ""}${v} cents` : undefined); params.append(wrap); fields.push(input);
      }
      if (p === 2) {
        const wrap = document.createElement("label");
        const cutoff = document.createElement("input"); cutoff.type = "range"; cutoff.min = 0; cutoff.max = 127; cutoff.value = padCutoff; cutoff.setAttribute("aria-label", "Cutoff do PAD");
        addRangeReadout(wrap, cutoff, "Cutoff do PAD");
        cutoff.addEventListener("input", () => { padCutoff = +cutoff.value; try { localStorage.setItem(PAD_CUTOFF_KEY, JSON.stringify(padCutoff)); } catch (e) {} send({ t: "padCutoff", value: padCutoff }); });
        wrap.className = "cutoff-field"; params.append(wrap);
      }
      const row = document.createElement("div"); row.className = "stage-row";
      const toggle = document.createElement("input"); toggle.type = "checkbox"; toggle.setAttribute("aria-label", `${["EP 1", "EP 2", "Pad"][p]} on`);
      const stageName = document.createElement("span");
      const bar = document.createElement("input"); bar.type = "range"; bar.min = 0; bar.max = 99; bar.setAttribute("aria-label", `${["EP 1", "EP 2", "Pad"][p]} volume`);
      const amount = document.createElement("output");
      row.append(toggle, stageName, bar, amount); stage.append(row);
      toggle.addEventListener("change", () => { enabled.checked = toggle.checked; enabled.dispatchEvent(new Event("change")); });
      bar.addEventListener("input", () => { fields[0].value = bar.value; fields[0].dispatchEvent(new Event("input")); });
      const update = () => {
        const layer = { patch: +select.value, enabled: enabled.checked, volume: +fields[0].value, pan: +fields[1].value, octave: +fields[2].value, cents: +fields[3].value, chorus: +fields[4].value, delay: +fields[5].value, reverb: +fields[6].value, dx7: imported, bank: importedBank, bankIndex: +voices.value || 0 };
        savedLayers[p] = layer;
        toggle.checked = layer.enabled; bar.value = layer.volume; amount.textContent = String(layer.volume);
        stageName.textContent = `${["EP 1", "EP 2", "Pad"][p]}: ${imported ? imported.name : select.selectedOptions[0]?.textContent || ""}`;
        const panelFader = $("#faders")?.children[p]?.querySelector("input");
        if (panelFader && S.layersActive && S.mode === 0) panelFader.value = Math.round(layer.volume * 127 / 99);
        try { localStorage.setItem(LAYER_KEY, JSON.stringify(savedLayers)); } catch (e) {}
        send({ t: "fmLayer", p, ...layer });
        send({ t: "fmSends", p, ...layer });
      };
      const importVoice = () => { if (imported) send({ t: "fmImport", p, packed: imported.packed, data: imported.data }); };
      const loadVoice = (voice) => {
        if (!validVoice(voice)) return false;
        const selectedPatch = patches.find((patch) => patch.id === +select.value);
        if (!selectedPatch || selectedPatch.engine !== 6) {
          const fmPatch = patches.find((patch) => patch.engine === 6);
          if (!fmPatch) return false;
          select.value = String(fmPatch.id);
        }
        imported = { name: voice.name, packed: voice.packed, data: voice.data.slice() };
        importedBank = [imported]; populateVoices(0); status.textContent = ` ${imported.name}`;
        update(); importVoice(); return true;
      };
      const loadFactory = (id) => {
        if (!patches.some((patch) => patch.id === id)) return false;
        select.value = String(id); select.dispatchEvent(new Event("change")); return true;
      };
      layerUpdaters.push({ update: () => { update(); importVoice(); }, loadVoice, loadFactory, syncEnabled: (value) => {
        if (enabled.checked === value) return;
        enabled.checked = value; toggle.checked = value;
        if (savedLayers[p]) { savedLayers[p].enabled = value; try { localStorage.setItem(LAYER_KEY, JSON.stringify(savedLayers)); } catch (e) {} }
      } });
      enabled.addEventListener("change", update);
      select.addEventListener("change", () => { imported = null; importedBank = []; status.textContent = ""; voices.hidden = true; update(); });
      fields.forEach((f) => f.addEventListener("input", update));
      file.addEventListener("change", async () => {
        if (!file.files[0]) return;
        try {
          importedBank = DX7File.parse(new Uint8Array(await file.files[0].arrayBuffer()));
          populateVoices(0);
          imported = importedBank[0]; status.textContent = ` ${imported.name}`; update(); importVoice();
        } catch (e) { status.textContent = ` Falha na importação: ${e.message}`; }
      });
      voices.addEventListener("change", () => { imported = importedBank[+voices.value]; status.textContent = ` ${imported.name}`; update(); importVoice(); });
    }
  }

  const librarySearch = $("#librarySearch"), libraryList = $("#libraryVoiceList"), libraryStatus = $("#libraryStatus");
  fetch("lgs.wasm").then((response) => { if (!response.ok) throw Error("Catálogo indisponível"); return response.arrayBuffer(); }).then((bytes) => WebAssembly.instantiate(bytes, {})).then(({instance}) => {
    if (fmPatches.length) return;
    const ex = instance.exports, memory = new Uint8Array(ex.memory.buffer), patches = [];
    for (let i = 0; i < ex.sim_patch_n(); i++) {
      const id = ex.sim_patch_id(i); let at = ex.sim_patch_name(i), name = "";
      while (memory[at]) name += String.fromCharCode(memory[at++]);
      patches.push({id, name, engine:ex.sim_patch_engine(i), tweaks:Array.from({length:4}, (_, n) => ex.sim_patch_default_tweak(id,n))});
    }
    if (!fmPatches.length) { fmPatches = patches; renderFavoriteSources(); initFmLayers(patches); }
  }).catch(() => { $("#favoritesStatus").textContent = "Não foi possível abrir o catálogo; reinicie o simulador."; });
  let importedLibraryVoices = [], librarySelectionOrder = [];
  let dxBackup = null, sceneBackup = null;
  const backupHeader = kind => ({ format: "smk-fm-live-library", version: 1, kind });
  const voiceName = data => String.fromCharCode(...data.slice(118, 128)).trim() || "Timbre DX7";
  const backupVoices = slots => slots.filter(x => x.used).map(x => ({ slot: x.slot, data: Array.from(x.packed) }));
  const backupDownload = (name, data) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:"application/json"}));
    const a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const backupFile = async (input, kind) => {
    const file = input.files?.[0]; if (!file) return null;
    if (file.size > 1048576) throw Error("Arquivo de backup muito grande.");
    return FMLibraryBackup.validate(await file.text(), kind);
  };
  const deviceVoiceSlot = $("#libraryDeviceSlot");
  let deviceSlots = [], deviceSlotsToken = null;
  let favoriteSourceOrder = [];
  const engines = [["all", "Todos"], ["6", "FM6"], ["3", "FM2"], ["0", "SYN"], ["4", "ORG"], ["5", "SP"], ["7", "VOC"], ["2", "DRM"], ["dx7", "DX7 instalados"]];
  for (const filter of [$("#favoriteEngineFilter"), ...document.querySelectorAll(".performance-engine")])
    for (const [value, name] of engines) filter.add(new Option(name, value));
  function populateSources(select, query, filter) {
    select.replaceChildren();
    for (const [id, name] of engines.slice(1)) {
      const group = document.createElement("optgroup"); group.label = name === "DX7 instalados" ? name : `${name} · fábrica`;
      if (id === "dx7") {
        if (filter === "all" || filter === id) for (const slot of deviceSlots)
          if (slot.used && slot.name.toLocaleLowerCase("pt-BR").includes(query)) group.append(new Option(`DX7 ${String(slot.slot + 1).padStart(2, "0")} · ${slot.name}`, 0x8000 + slot.slot));
      } else if (filter === "all" || filter === id) {
        for (const patch of fmPatches) if (String(patch.engine) === id && patch.name.toLocaleLowerCase("pt-BR").includes(query))
          group.append(new Option(`${String(patch.id).padStart(3, "0")} · ${patch.name}`, patch.id));
      }
      if (group.children.length) select.append(group);
    }
  }
  function position(input) {
    const value = input.valueAsNumber;
    return Number.isInteger(value) && value >= Number(input.min) && value <= Number(input.max) ? value - 1 : null;
  }
  function renderDeviceDestination() {
    const slot = position(deviceVoiceSlot), info = $("#libraryDestinationInfo");
    if (slot === null) { info.textContent = "Informe um espaço inteiro entre 1 e 48."; return; }
    const entry = deviceSlots[slot], current = deviceSlotsToken && deviceSlotsToken === globalThis.FMLiveMidiDevice?.connectionToken();
    let text = !current ? "Atualize os timbres instalados para consultar o destino." : !entry ? "O estado do banco DX7 não foi validado." : entry.used ? `Espaço ${slot + 1}: ${entry.name}.` : `Espaço ${slot + 1}: vazio.`;
    if (librarySelectionOrder.length > 1) {
      const end = slot + librarySelectionOrder.length;
      text += end > 48 ? " O lote ultrapassa o espaço 48." : ` Lote: espaços ${slot + 1} a ${end}.`;
    }
    info.textContent = text;
  }
  deviceVoiceSlot.addEventListener("input", renderDeviceDestination);
  $("#libraryInstalledSlots").addEventListener("change", (event) => { deviceVoiceSlot.value = String(Number(event.target.value) + 1); renderDeviceDestination(); });
  renderDeviceDestination();
  function favoriteSourceName(id) {
    const patch = fmPatches.find((item) => item.id === Number(id)), slot = Number(id) - 0x8000;
    return patch?.name || (slot >= 0 && slot < 48 ? `DX7 ${slot + 1} · ${deviceSlots[slot]?.name || "não consultado"}` : `Timbre ${id}`);
  }
  function renderFavoriteSelection() {
    const names = favoriteSourceOrder.map((id, i) => `${i + 1}. ${favoriteSourceName(id)}`);
    $("#favoriteSelectionOrder").textContent = names.length ? `Ordem: ${names.join(" → ")}` : "Selecione um ou mais timbres.";
    renderFavoriteDestination();
  }
  function renderFavoriteSources() {
    const select = $("#favoriteSourceList");
    const query = $("#favoriteSourceSearch").value.trim().toLocaleLowerCase("pt-BR");
    populateSources(select, query, $("#favoriteEngineFilter").value);
    for (const option of select.options) option.selected = favoriteSourceOrder.includes(option.value);
    renderFavoriteSelection();
    for (let i = 0; i < 3; i++) {
      const target = $("#performanceLayer" + i), old = target.value;
      populateSources(target, "", $("#performanceEngine" + i).value);
      if (old && Array.from(target.options).some((o) => o.value === old)) target.value = old;
      else if (!target.dataset.initialized && savedLayers[i] && Array.from(target.options).some((o) => o.value === String(savedLayers[i].patch))) target.value = String(savedLayers[i].patch);
      else if (target.dataset.initialized) target.selectedIndex = -1;
      target.dataset.initialized = "1";
    }
  }
  function listenToPatch(id) {
    const patch = fmPatches.find((p) => p.id === id);
    if (patch) return audition(id, null, patch.name);
    const slot = id - 0x8000, voice = deviceSlots[slot], fm = fmPatches.find((p) => p.engine === 6);
    if (!voice?.used || !fm || deviceSlotsToken !== globalThis.FMLiveMidiDevice?.connectionToken()) throw Error("Leia os timbres DX7 do SMK novamente.");
    return audition(fm.id, { packed:true, data:Array.from(voice.packed) }, voice.name);
  }
  function listen(id) {
    try { if (!id || !listenToPatch(id)) throw Error("Selecione um timbre e inicie o áudio."); bankStatus.textContent = "Use o teclado de audição ou o SMK para ouvir no computador."; }
    catch (error) { bankStatus.textContent = error.message; }
  }
  $("#favoriteSourceListen").addEventListener("click", () => listen(Number(favoriteSourceOrder.at(-1))));
  $("#favoriteListen").addEventListener("click", () => listen(favoritesDraft?.draft[Number(bankList.value)]));
  $("#favoriteSourceSearch")?.addEventListener("input", renderFavoriteSources);
  $("#favoriteEngineFilter").addEventListener("change", renderFavoriteSources);
  $("#favoriteSourceList").addEventListener("change", (event) => {
    const options = Array.from(event.target.options), visible = new Set(options.map((option) => option.value));
    const selected = new Set(options.filter((option) => option.selected).map((option) => option.value));
    favoriteSourceOrder = favoriteSourceOrder.filter((id) => !visible.has(id) || selected.has(id));
    for (const option of options) if (option.selected && !favoriteSourceOrder.includes(option.value)) favoriteSourceOrder.push(option.value);
    renderFavoriteSelection();
  });
  $("#favoriteSelectionClear").addEventListener("click", () => {
    favoriteSourceOrder = []; for (const option of $("#favoriteSourceList").options) option.selected = false;
    renderFavoriteSelection();
  });
  document.querySelectorAll(".performance-engine").forEach((filter) => filter.addEventListener("change", renderFavoriteSources));
  async function readDeviceSlots() {
    const buttons = document.querySelectorAll(".refresh-installed"), statuses = document.querySelectorAll(".installed-status"), favoritesButton = $("#favoritesScan");
    const report = (message) => statuses.forEach((status) => { status.textContent = message; });
    if (!globalThis.FMLiveMidiDevice?.connected()) { report("Conecte primeiro o SMK."); return; }
    const connection = globalThis.FMLiveMidiDevice.connectionToken();
    const favoritesWasDisabled = favoritesButton.disabled;
    buttons.forEach((button) => { button.disabled = true; }); favoritesButton.disabled = true; deviceSlotsToken = null;
    try {
      if (!fmPatches.length) throw Error("O catálogo de fábrica ainda não foi carregado. Tente novamente.");
      const slots = await globalThis.FMLiveMidiDevice.listLibrarySlots(report);
      if (connection !== globalThis.FMLiveMidiDevice.connectionToken()) throw Error("A conexão mudou durante a leitura.");
      deviceSlots = slots; deviceSlotsToken = connection; renderFavoriteSources();
      const installed = $("#libraryInstalledSlots"); installed.replaceChildren();
      for (const item of slots) installed.add(new Option(String(item.slot + 1).padStart(2, "0") + " · " + (item.used ? item.name : "Vazio"), item.slot));
      if (favoritesDraft) renderFavorites();
      renderDeviceDestination();
      report(slots.initialized === false ? "Nenhum banco DX7 validado. Os timbres de fábrica estão disponíveis; o banco DX7 só é necessário para usar vozes importadas." : `${slots.filter((slot) => slot.used).length} vozes DX7 encontradas. As listas dos três blocos foram atualizadas.`);
    } catch (error) { deviceSlotsToken = null; renderDeviceDestination(); report(`Consulta não concluída: ${error.message}. Os dados anteriores podem estar desatualizados.`); }
    finally { buttons.forEach((button) => { button.disabled = false; }); favoritesButton.disabled = favoritesWasDisabled; }
  }
  document.querySelectorAll(".refresh-installed").forEach((button) => button.addEventListener("click", readDeviceSlots));
  let favoritesDraft = null;
  const bankList = $("#favoritesList"), bankTarget = $("#favoritesTarget"), bankStatus = $("#favoritesStatus");
  const favoriteLabel = (i) => `#${String(i + 1).padStart(3, "0")}`;
  function renderFavoriteDestination() {
    const i = position(bankTarget), info = $("#favoriteDestinationInfo");
    if (i === null) { info.textContent = "Informe uma posição inteira entre 1 e 128."; return; }
    if (!favoritesDraft) { info.textContent = "Leia os favoritos do SMK."; return; }
    bankList.value = String(i);
    const length = favoriteSourceOrder.length;
    let text = bankList.selectedOptions[0]?.textContent || "";
    if (length > 1) {
      const end = i + length, occupied = favoritesDraft.draft.slice(i, Math.min(end, 128)).filter(Boolean).length;
      text += end > 128 ? " · A seleção ultrapassa a posição 128." : ` · Destinos: ${i + 1} a ${end}; ${occupied} posição(ões) ocupada(s) serão substituídas no rascunho.`;
    }
    info.textContent = text;
  }
  bankTarget.addEventListener("input", renderFavoriteDestination);
  bankList.addEventListener("change", () => { if (bankList.value !== "") { bankTarget.value = String(Number(bankList.value) + 1); renderFavoriteDestination(); } });
  function favoriteButtons(on) { for (const id of ["#favoriteUp", "#favoriteDown", "#favoritesSet", "#favoritesClear"]) $(id).disabled = !on; $("#favoritesSave").disabled = !on || !favoritesDraft?.connection; $("#favoritesEditor").hidden = !favoritesDraft; }
  function renderFavorites() {
    const selected = bankList.value;
    bankList.replaceChildren();
    for (let i = 0; i < 128; i++) {
      const patch = favoritesDraft.draft[i], factory = fmPatches.find((p) => p.id === patch), dx = patch - 0x8000;
      const backedVoice = favoritesDraft.backupVoices?.find(v => v.slot === dx);
      const dxName = deviceSlots[dx]?.used ? deviceSlots[dx].name : backedVoice ? voiceName(backedVoice.data) : "";
      const name = factory?.name || (dx >= 0 && dx < 48 ? `DX7 ${dx + 1}${dxName ? ` · ${dxName}` : ""}` : patch ? `Timbre ${patch}` : "Vazio");
      const option = document.createElement("option"); option.value = i; option.textContent = `${favoriteLabel(i)} · ${name}${patch !== favoritesDraft.original[i] ? " *" : ""}`; bankList.append(option);
    }
    if (selected !== "") bankList.value = selected; else bankList.selectedIndex = 0;
    bankStatus.textContent = favoritesDraft.connection ? `${favoritesDraft.draft.filter((p, i) => p !== favoritesDraft.original[i]).length} alterações no PC.` : "Lista no PC. Consulte o SMK para comparar e gravar.";
    renderFavoriteDestination();
  }
  $("#favoritesScan")?.addEventListener("click", async () => {
    const draft = favoritesDraft?.draft;
    const loadedBackup = favoritesDraft && !favoritesDraft.connection && favoritesDraft.backupVoices;
    if (!loadedBackup && favoritesDraft && favoritesDraft.draft.some((value, i) => value !== favoritesDraft.original[i]) && !confirm("Descartar as alterações ainda não gravadas e ler os favoritos do SMK?")) return;
    const retainedVoices = favoritesDraft?.backupVoices;
    $("#favoritesScan").disabled = true; favoriteButtons(false); favoritesDraft = null;
    try {
      await readDeviceSlots();
      if (!deviceSlotsToken) throw Error("Não foi possível ler os timbres instalados");
      const result = await globalThis.FMLiveMidiDevice.listFavorites((message) => { bankStatus.textContent = message; });
      const original = result.list.map((item) => item.patch);
      favoritesDraft = { original, draft: loadedBackup ? [...draft] : [...original], crc: result.crc, connection: globalThis.FMLiveMidiDevice.connectionToken(), backupVoices: loadedBackup ? retainedVoices : null };
      favoriteButtons(true); renderFavorites();
    } catch (error) {
      if (draft) { favoritesDraft = { original: Array(128).fill(0), draft: [...draft], crc: 0, connection: null, backupVoices: retainedVoices }; favoriteButtons(true); renderFavorites(); }
      bankStatus.textContent = `Consulta não concluída: ${error.message}. A lista no PC foi preservada.`;
    } finally { $("#favoritesScan").disabled = false; }
  });
  function favoriteEdit(fn) { if (favoritesDraft && bankList.value !== "") { fn(Number(bankList.value)); renderFavorites(); } }
  function moveFavorite(delta) {
    if (!favoritesDraft || bankList.value === "") return;
    const i = Number(bankList.value), j = i + delta;
    if (j < 0 || j >= 128) return;
    [favoritesDraft.draft[i], favoritesDraft.draft[j]] = [favoritesDraft.draft[j], favoritesDraft.draft[i]];
    bankTarget.value = String(j + 1); renderFavorites();
  }
  $("#favoriteUp").addEventListener("click", () => moveFavorite(-1));
  $("#favoriteDown").addEventListener("click", () => moveFavorite(1));
  $("#favoritesClear")?.addEventListener("click", () => favoriteEdit((i) => { favoritesDraft.draft[i] = 0; }));
  $("#favoritesSet")?.addEventListener("click", async () => {
    const selected = favoriteSourceOrder.slice(), target = position(bankTarget), draft = favoritesDraft;
    if (!selected.length || target === null) { bankStatus.textContent = "Selecione timbres e informe uma posição de 1 a 128."; return; }
    if (!draft) return;
    if (target + selected.length > 128) { bankStatus.textContent = "A seleção ultrapassa a posição 128. Escolha outro destino ou reduza a seleção."; return; }
    const connection = deviceSlotsToken;
    favoriteButtons(false);
    try {
      for (const id of selected) {
        const patch = Number(id), slot = patch - 0x8000;
        if (slot >= 0 && slot < 48) {
          const original = deviceSlots[slot];
          if (!original?.used || connection !== globalThis.FMLiveMidiDevice?.connectionToken()) throw Error("Leia novamente as vozes DX7 do SMK.");
          const actual = await globalThis.FMLiveMidiDevice.resolveSceneVoice(slot, original.packed);
          if (actual.revision !== original.revision || connection !== globalThis.FMLiveMidiDevice.connectionToken()) throw Error("Uma voz DX7 mudou; leia as vozes novamente.");
        } else if (!fmPatches.some((item) => item.id === patch)) throw Error("Timbre inválido.");
      }
      if (favoritesDraft !== draft || target !== position(bankTarget) || selected.length !== favoriteSourceOrder.length || selected.some((id, i) => id !== favoriteSourceOrder[i])) throw Error("A seleção ou o destino mudou. Tente novamente.");
      selected.forEach((id, i) => { draft.draft[target + i] = Number(id); });
      renderFavorites();
      bankStatus.textContent = `${selected.length} timbre(s) adicionados ao rascunho nas posições ${target + 1} a ${target + selected.length}. Grave os favoritos no SMK para concluir.`;
    } catch (error) { bankStatus.textContent = `Seleção não aplicada: ${error.message}`; }
    finally { favoriteButtons(true); }
  });
  function favoritesCrc(items) {
    let c = 0xffffffff;
    for (const p of items) for (const b of [p & 255, p >>> 8]) { c ^= b; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
    return (c ^ 0xffffffff) >>> 0;
  }
  $("#favoritesSave")?.addEventListener("click", async () => {
    if (!favoritesDraft || favoritesDraft.connection !== globalThis.FMLiveMidiDevice.connectionToken()) { favoriteButtons(false); bankStatus.textContent = "A conexão mudou; consulte novamente."; return; }
    const count = favoritesDraft.draft.filter((p, i) => p !== favoritesDraft.original[i]).length;
    if (!count || !confirm(`Gravar ${count} posições no SMK? Mantenha o instrumento sem notas durante a gravação.`)) return;
    favoriteButtons(false);
    try {
      const changedDx = new Set(favoritesDraft.draft.filter((p, i) => (favoritesDraft.backupVoices || p !== favoritesDraft.original[i]) && p >= 0x8000 && p < 0x8030));
      for (const patch of changedDx) {
        const slot = patch - 0x8000, saved = deviceSlots[slot];
        if (!saved?.used || deviceSlotsToken !== globalThis.FMLiveMidiDevice.connectionToken()) throw Error("Leia as vozes DX7 do SMK antes de gravar estes favoritos.");
        const backed = favoritesDraft.backupVoices?.find(v => v.slot === slot);
        if (backed && backed.data.some((value, i) => value !== saved.packed[i])) throw Error(`O DX7 ${slot + 1} no SMK difere do backup. Restaure o timbre antes dos favoritos.`);
        const actual = await globalThis.FMLiveMidiDevice.resolveSceneVoice(slot, saved.packed);
        if (actual.revision !== saved.revision) throw Error("Uma voz DX7 mudou; leia as vozes do SMK novamente.");
      }
      for (let i = 0; i < 128; i++) if (favoritesDraft.draft[i] !== favoritesDraft.original[i]) {
        bankStatus.textContent = `Gravando ${favoriteLabel(i)}…`;
        try { await globalThis.FMLiveMidiDevice.changeFavorite(i, 0, 0, favoritesDraft.draft[i], favoritesDraft.crc); }
        catch (error) {
          if (error.command !== 94 || error.status !== 7) throw error;
          if (!confirm("O SMK não encontrou um banco principal válido. Isso pode acontecer no primeiro uso ou quando dados anteriores estão ilegíveis. Inicializar pode substituir dados anteriores, incluindo configurações e performances. Continue somente se tiver certeza de que deseja criar um novo banco.\n\nInicializar e gravar os favoritos?")) throw Error("Inicialização cancelada; o banco principal não foi alterado.");
          await globalThis.FMLiveMidiDevice.changeFavorite(i, 0, 0, favoritesDraft.draft[i], favoritesDraft.crc, true);
        }
        favoritesDraft.original[i] = favoritesDraft.draft[i]; favoritesDraft.crc = favoritesCrc(favoritesDraft.original);
      }
      const check = await globalThis.FMLiveMidiDevice.listFavorites((message) => { bankStatus.textContent = message; });
      if (check.list.some((item, i) => item.patch !== favoritesDraft.original[i])) throw Error("A leitura de retorno divergiu");
      favoritesDraft.crc = check.crc; favoriteButtons(true); renderFavorites(); bankStatus.textContent = "Favoritos gravados e conferidos.";
    } catch (error) {
      favoritesDraft.connection = null; favoriteButtons(true);
      const reason = error.command === 94 && error.status === 3 ? "O SMK está ocupado ou não pode gravar agora. Solte teclas e pads, aguarde os sons terminarem e tente novamente após consultar a lista." : error.message;
      bankStatus.textContent = `Gravação interrompida: ${reason}. A lista no PC foi preservada; algumas posições podem ter sido gravadas. Consulte novamente.`;
    }
  });
  function renderImportedLibrary() {
    if (!libraryList) return;
    const query = (librarySearch?.value || "").trim().toLocaleLowerCase("pt-BR");
    const selected = new Set(librarySelectionOrder);
    libraryList.replaceChildren();
    const visible = importedLibraryVoices.filter((voice) => voice.name.toLocaleLowerCase("pt-BR").includes(query));
    for (const voice of visible) {
      const option = document.createElement("option"); option.value = voice.id;
      option.textContent = `${voice.sourceIndex}/${voice.sourceCount} · ${voice.name} · ${voice.source}`; option.selected = selected.has(voice.id); libraryList.append(option);
    }
    librarySelectionOrder = librarySelectionOrder.filter((id) => visible.some((voice) => voice.id === id));
    showLibrarySelection();
    if (libraryStatus) libraryStatus.textContent = `${importedLibraryVoices.length} voz(es) no arquivo aberto.`;
  }
  function showLibrarySelection() {
    const names = librarySelectionOrder.map((id, i) => { const voice = importedLibraryVoices.find((v) => v.id === id); return `${i + 1}. ${voice ? `${voice.sourceIndex}/${voice.sourceCount} · ${voice.name}` : id}`; });
    $("#librarySelectionOrder").textContent = names.length ? `Ordem de envio: ${names.join(' → ')}` : "Selecione os timbres na ordem em que deseja enviá-los.";
    renderDeviceDestination();
  }
  libraryList?.addEventListener("change", () => {
    const selected = Array.from(libraryList.selectedOptions, (option) => option.value);
    librarySelectionOrder = librarySelectionOrder.filter((id) => selected.includes(id));
    for (const id of selected) if (!librarySelectionOrder.includes(id)) librarySelectionOrder.push(id);
    showLibrarySelection();
  });
  librarySearch.addEventListener("input", renderImportedLibrary);
  $("#libraryImportFile").addEventListener("change", async (event) => {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      const voices = DX7File.parse(new Uint8Array(await file.arrayBuffer()));
      importedLibraryVoices = voices.map((voice, i) => ({ ...voice, id:String(i), source:file.name, sourceIndex:i+1, sourceCount:voices.length }));
      librarySelectionOrder = []; renderImportedLibrary();
      libraryStatus.textContent = voices.length + " voz(es) carregadas de " + file.name + ".";
    } catch (error) { libraryStatus.textContent = "Arquivo não carregado: " + error.message; }
    event.target.value = "";
  });
  $("#libraryVoiceTransfer")?.addEventListener("click", async () => {
    const voice = importedLibraryVoices.find((item) => item.id === libraryList.value);
    const slot = position(deviceVoiceSlot);
    if (!voice) { libraryStatus.textContent = "Selecione uma voz na biblioteca primeiro."; return; }
    if (slot === null) { libraryStatus.textContent = "Informe um espaço inteiro entre 1 e 48."; return; }
    if (!globalThis.FMLiveMidiDevice) { libraryStatus.textContent = "Conexão MIDI indisponível; conecte o SMK no topo da página."; return; }
    if (!globalThis.FMLiveMidiDevice.connected()) { libraryStatus.textContent = "Conecte o SMK acima antes de transferir."; return; }
    const button = $("#libraryVoiceTransfer"); button.disabled = true;
    try {
      const ok = await globalThis.FMLiveMidiDevice.sendLibraryVoice(voice, slot, (text) => { libraryStatus.textContent = text; });
      if (!ok && !libraryStatus.textContent) libraryStatus.textContent = "Transferência não concluída.";
    } catch (e) { libraryStatus.textContent = "Transferência não concluída: " + e.message; }
    finally { deviceSlotsToken = null; renderDeviceDestination(); button.disabled = false; }
  });
  $("#libraryVoiceBatch")?.addEventListener("click", async () => {
    const ids = librarySelectionOrder.slice();
    const voices = ids.map((id) => importedLibraryVoices.find((voice) => voice.id === id)).filter(Boolean);
    const firstSlot = position(deviceVoiceSlot);
    if (!voices.length) { libraryStatus.textContent = "Selecione uma ou mais vozes usando Ctrl ou Shift."; return; }
    if (firstSlot === null) { libraryStatus.textContent = "Informe um espaço inteiro entre 1 e 48."; return; }
    if (firstSlot + voices.length > 48) { libraryStatus.textContent = "A seleção ultrapassa o último dos 48 slots FM6."; return; }
    if (!globalThis.FMLiveMidiDevice) { libraryStatus.textContent = "Conecte o SMK acima antes de transferir."; return; }
    if (!globalThis.FMLiveMidiDevice.connected()) { libraryStatus.textContent = "Conecte o SMK acima antes de transferir."; return; }
    const button = $("#libraryVoiceBatch"), cancel = $("#libraryVoiceCancel"), single = $("#libraryVoiceTransfer");
    button.disabled = true; single.disabled = true; cancel.hidden = false;
    try {
      const result = await globalThis.FMLiveMidiDevice.sendLibraryVoices(voices, firstSlot, (message) => { libraryStatus.textContent = message; });
      const completed = result.results.filter((item) => item.ok).length;
      if (result.error) libraryStatus.textContent = "Lote interrompido após " + completed + "/" + voices.length + " vozes: " + result.error;
      else if (result.cancelled) libraryStatus.textContent = "Lote cancelado após " + completed + "/" + voices.length + " vozes. Itens já confirmados permanecem gravados; o item atual foi abortado antes do commit quando possível.";
      else if (result.declined) libraryStatus.textContent = "Lote interrompido após " + completed + "/" + voices.length + " vozes porque uma confirmação foi recusada.";
      else libraryStatus.textContent = "Lote concluído: " + completed + "/" + voices.length + " vozes gravadas e verificadas.";
    } catch (e) { libraryStatus.textContent = "Lote não iniciado: " + e.message; }
    finally { deviceSlotsToken = null; renderDeviceDestination(); button.disabled = false; single.disabled = false; cancel.hidden = true; }
  });
  $("#libraryVoiceCancel")?.addEventListener("click", () => {
    globalThis.FMLiveMidiDevice?.cancelLibraryVoiceBatch();
    libraryStatus.textContent = "Cancelamento solicitado; o item atual será abortado antes do commit.";
  });
  $("#dxBackupRead").addEventListener("click", async () => {
    const button = $("#dxBackupRead"); button.disabled = true;
    try {
      const token = FMLiveMidiDevice.connectionToken(); if (!token) throw Error("Conecte primeiro o SMK.");
      const slots = await FMLiveMidiDevice.listLibrarySlots(text => { libraryStatus.textContent = text; }, true);
      if (slots.initialized === false || token !== FMLiveMidiDevice.connectionToken()) throw Error("Não foi possível validar o banco DX7.");
      const backup = FMLibraryBackup.validate({...backupHeader("dx7"), voices:backupVoices(slots)}, "dx7");
      backupDownload("smk-backup-dx7.json", backup); libraryStatus.textContent = `Backup salvo: ${backup.voices.length} vozes DX7.`;
    } catch (e) { libraryStatus.textContent = `Backup não concluído: ${e.message}`; }
    finally { button.disabled = false; }
  });
  $("#dxBackupOpen").addEventListener("change", async event => {
    try {
      const backup = await backupFile(event.target, "dx7"); if (!backup) return;
      dxBackup = backup;
      importedLibraryVoices = backup.voices.map((v, i) => ({id:String(i), name:voiceName(v.data), packed:true, data:v.data, source:`Backup · espaço ${v.slot + 1}`, sourceIndex:i + 1, sourceCount:backup.voices.length}));
      librarySelectionOrder = []; renderImportedLibrary(); $("#dxBackupRestore").disabled = !backup.voices.length;
      libraryStatus.textContent = `${backup.voices.length} vozes carregadas do backup no simulador.`;
    } catch (e) { libraryStatus.textContent = `Backup não carregado: ${e.message}`; }
    finally { event.target.value = ""; }
  });
  $("#dxBackupRestore").addEventListener("click", async () => {
    if (!dxBackup?.voices.length) return;
    const button = $("#dxBackupRestore"), cancel = $("#libraryVoiceCancel"); button.disabled = true; cancel.hidden = false;
    try {
      const voices = dxBackup.voices.map(v => ({name:voiceName(v.data), packed:true, data:v.data}));
      if (voices.some(v => DX7File.normalizePacked(v.data).some((n, i) => n !== v.data[i]))) throw Error("O backup contém uma voz que o formato atual não consegue restaurar sem alterá-la.");
      const result = await FMLiveMidiDevice.sendLibraryVoices(voices, 0, text => { libraryStatus.textContent = text; }, dxBackup.voices.map(v => v.slot));
      const count = result.results.filter(x => x.ok).length;
      libraryStatus.textContent = result.error ? `Restauração interrompida após ${count}/${voices.length}: ${result.error}` : result.cancelled || result.declined ? `Restauração interrompida após ${count}/${voices.length}.` : `${count} vozes restauradas e verificadas.`;
    } catch (e) { libraryStatus.textContent = `Restauração não concluída: ${e.message}`; }
    finally { button.disabled = false; cancel.hidden = true; deviceSlotsToken = null; renderDeviceDestination(); }
  });
  $("#favoritesBackupRead").addEventListener("click", async () => {
    const button = $("#favoritesBackupRead"); button.disabled = true;
    try {
      const token = FMLiveMidiDevice.connectionToken(); if (!token) throw Error("Conecte primeiro o SMK.");
      const result = await FMLiveMidiDevice.listFavorites(text => { bankStatus.textContent = text; });
      if (token !== FMLiveMidiDevice.connectionToken()) throw Error("A conexão mudou durante a leitura.");
      const favorites = result.list.map(x => x.patch);
      for (const id of favorites) if (id && !(id >= 0x8000 && id < 0x8030) && !fmPatches.some(p => p.id === id)) throw Error(`Timbre de fábrica ${id} não encontrado.`);
      let slots = [];
      if (favorites.some(id => id >= 0x8000 && id < 0x8030)) {
        slots = await FMLiveMidiDevice.listLibrarySlots(text => { bankStatus.textContent = text; }, true);
        if (slots.initialized === false) throw Error("O banco DX7 não foi validado.");
      }
      const voices = backupVoices(slots).filter(v => favorites.includes(0x8000 + v.slot));
      for (const v of voices) { const actual = await FMLiveMidiDevice.resolveSceneVoice(v.slot, Uint8Array.from(v.data)); if (actual.revision !== slots[v.slot].revision) throw Error("Um timbre DX7 mudou durante a leitura."); }
      if (token !== FMLiveMidiDevice.connectionToken()) throw Error("A conexão mudou durante a leitura.");
      const backup = FMLibraryBackup.validate({...backupHeader("favorites"), favorites, voices}, "favorites");
      backupDownload("smk-backup-favoritos.json", backup); bankStatus.textContent = "Backup dos 128 favoritos salvo no PC.";
    } catch (e) { bankStatus.textContent = `Backup não concluído: ${e.message}`; }
    finally { button.disabled = false; }
  });
  $("#favoritesBackupOpen").addEventListener("change", async event => {
    try {
      const backup = await backupFile(event.target, "favorites"); if (!backup) return;
      for (const id of backup.favorites) if (id && !(id >= 0x8000 && id < 0x8030) && !fmPatches.some(p => p.id === id)) throw Error(`Timbre de fábrica ${id} não encontrado.`);
      if (favoritesDraft && favoritesDraft.draft.some((v, i) => v !== favoritesDraft.original[i]) && !confirm("Substituir o rascunho atual de favoritos pelo backup?")) return;
      favoritesDraft = {original:Array(128).fill(0), draft:backup.favorites, crc:0, connection:null, backupVoices:backup.voices};
      favoriteButtons(true); renderFavorites(); bankStatus.textContent = "Backup carregado no PC. Leia os favoritos do SMK para comparar e gravar.";
    } catch (e) { bankStatus.textContent = `Backup não carregado: ${e.message}`; }
    finally { event.target.value = ""; }
  });
  const chorusKey = "smk-fm-live-chorus-v03";
  let chorusSettings = { rate: 40, depth: 50, mix: 127 };
  try { const c = JSON.parse(localStorage.getItem(chorusKey) || "null"); if (c && [c.rate, c.depth, c.mix].every((x) => Number.isInteger(x) && x >= 0 && x <= 127)) chorusSettings = c; } catch (e) {}
  const chorusBox = $("#fmChorus");
  for (const [label, key] of [["Velocidade do chorus", "rate"], ["Profundidade do chorus", "depth"], ["Mix do chorus", "mix"]]) {
    const wrap = document.createElement("label");
    const input = document.createElement("input"); input.type = "range"; input.min = 0; input.max = 127; input.value = chorusSettings[key]; input.dataset.key = key; input.setAttribute("aria-label", label);
    input.addEventListener("input", () => { chorusSettings[key] = +input.value; try { localStorage.setItem(chorusKey, JSON.stringify(chorusSettings)); } catch (e) {} send({ t: "fmChorus", ...chorusSettings }); });
    addRangeReadout(wrap, input, label); chorusBox.append(wrap);
  }
  $("#fmLayersStart").addEventListener("click", () => {
    if (!S.on) { say("Inicie o áudio primeiro", "toque na tela"); return; }
    S.layersActive = true;
    send({ t: "fmStart" });
    send({ t: "padCutoff", value: padCutoff });
    send({ t: "fmChorus", ...chorusSettings });
    layerUpdaters.forEach((layer) => layer.update());
    updateFaderLabels();
    $("#fmLayerControls").hidden = false;
  });
  const SCENES_KEY = "smk-fm-live-scenes-v03";
  let scenes = Array(16).fill(null);
  let sceneStoreError = false;
  try {
    const raw = localStorage.getItem(SCENES_KEY);
    if (raw !== null) {
      const saved = JSON.parse(raw);
      if (!Array.isArray(saved)) throw Error("Invalid scene storage");
      scenes = saved.slice(); while (scenes.length < 16) scenes.push(null);
    }
  } catch (e) { sceneStoreError = true; }
  const sceneSlot = $("#sceneSlot"), sceneStatus = $("#sceneStatus");
  const backupSceneStatus = $("#librarySceneStatus");
  const presetRevisions = bytes => [0,1,2].map(p => (bytes[77+p*4] | bytes[78+p*4]<<8 | bytes[79+p*4]<<16 | bytes[80+p*4]<<24) >>> 0);
  $("#sceneBackupRead").addEventListener("click", async () => {
    const button = $("#sceneBackupRead"); button.disabled = true;
    try {
      const token = FMLiveMidiDevice.connectionToken(); if (!token) throw Error("Conecte primeiro o SMK.");
      const report = text => { backupSceneStatus.textContent = text; };
      const before = await FMLiveMidiDevice.listLibrarySlots(report, true);
      const presets = await FMLiveMidiDevice.listPresets(report);
      const after = await FMLiveMidiDevice.listLibrarySlots(report, true);
      if (token !== FMLiveMidiDevice.connectionToken() || before.initialized !== after.initialized || before.length !== after.length || before.some((v,i) => v.used !== after[i].used || v.revision !== after[i].revision)) throw Error("As vozes DX7 ou a conexão mudaram durante a leitura. Tente novamente.");
      const usesDx7 = presets.some(item => [0,1,2].some(p => { const at=1+p*21, id=item.data[at] | item.data[at+1]<<8; return id>=0x8000 && id<0x8030; }));
      if (after.initialized === false && usesDx7 && !confirm("Há presets que referenciam DX7, mas o banco DX7 não foi validado. O backup poderá ser salvo, porém essas referências não poderão ser restauradas com segurança. Continuar?")) throw Error("Backup cancelado.");
      for (const item of presets) {
        const revisions = presetRevisions(item.data);
        item.stale = [0,1,2].some(p => { const at=1+p*21, id=item.data[at] | item.data[at+1]<<8; if (id<0x8000 || id>=0x8030) return false; const voice=after[id-0x8000]; return !voice?.used || voice.revision !== revisions[p]; });
      }
      const backup = FMLibraryBackup.validate({...backupHeader("presets"), version:3, presets, voices:backupVoices(after)}, "presets");
      backupDownload("smk-backup-presets.json", backup);
      backupSceneStatus.textContent = `Backup salvo com 16 presets${presets.some(p => p.stale) ? "; há referências DX7 desatualizadas" : ""}.`;
    } catch (e) { backupSceneStatus.textContent = `Backup não concluído: ${e.message}`; }
    finally { button.disabled = false; }
  });
  $("#sceneBackupOpen").addEventListener("change", async event => {
    try {
      const backup = await backupFile(event.target, "presets"); if (!backup) return;
      for (const preset of backup.presets) for (let p=0;p<3;p++) {
        const at=1+21*p, id=preset.data[at] | preset.data[at+1]<<8;
        if (id && !(id>=0x8000 && id<0x8030) && !fmPatches.some(x=>x.id===id)) throw Error(`Timbre de fábrica ${id} não encontrado.`);
      }
      sceneBackup=backup; $("#sceneBackupRestore").disabled=false;
      backupSceneStatus.textContent="Backup com 16 presets carregado. A restauração usa as posições originais.";
    } catch (e) { backupSceneStatus.textContent=`Backup não carregado: ${e.message}`; }
    finally { event.target.value=""; }
  });
  $("#sceneBackupRestore").addEventListener("click", async () => {
    const button=$("#sceneBackupRestore"), backup=sceneBackup;
    if (!backup) return; button.disabled=true;
    try {
      const token=FMLiveMidiDevice.connectionToken(); if (!token) throw Error("Conecte primeiro o SMK.");
      const prepared=[], voices=new Map();
      for (const source of [...backup.presets].sort((a,b)=>a.slot-b.slot)) {
        if (source.stale) throw Error(`O preset ${source.slot+1} já tinha uma referência DX7 desatualizada quando foi salvo. Nenhum preset foi gravado.`);
        const bytes=Uint8Array.from(FMLibraryBackup.upgradePreset(source.data)), revisions=[0,0,0];
        for (let p=0;p<3;p++) {
          const at=1+p*21, id=bytes[at] | bytes[at+1]<<8; if (id<0x8000 || id>=0x8030) continue;
          const slot=id-0x8000, voice=backup.voices.find(v=>v.slot===slot); if (!voice) throw Error(`O backup não contém o DX7 ${slot+1}. Nenhum preset foi gravado.`);
          if (!voices.has(slot)) {
            backupSceneStatus.textContent=`Conferindo timbre DX7 ${slot+1} antes de restaurar os presets…`;
            try { voices.set(slot, await FMLiveMidiDevice.resolveSceneVoice(slot,Uint8Array.from(voice.data))); }
            catch (error) { throw Error(`Não foi possível conferir o DX7 ${slot+1}: ${error.message} Restaure os timbres DX7 primeiro. Nenhum preset foi gravado.`); }
          }
          if (token!==FMLiveMidiDevice.connectionToken()) throw Error("A conexão mudou durante a leitura. Nenhum preset foi gravado.");
          revisions[p]=voices.get(slot).revision; for (let i=0;i<4;i++) bytes[77+p*4+i]=revisions[p] >>> (8*i) & 255;
        }
        prepared.push({slot:source.slot,bytes,revisions});
      }
      await FMLiveMidiDevice.restorePresets(prepared,text=>{backupSceneStatus.textContent=text;});
    } catch (e) { backupSceneStatus.textContent=`Restauração não concluída: ${e.message}`; }
    finally { button.disabled=false; }
  });
  for (let i = 0; i < 16; i++) { const option = document.createElement("option"); option.value = i; option.textContent = `Performance ${i + 1}`; sceneSlot.append(option); }
  const sceneSnapshot = () => FMPerformance.validate({ version: 4, layers: savedLayers.slice(0, 3), chorus: chorusSettings, padCutoff });
  async function buildPreset() {
    if (!globalThis.FMLiveMidiDevice?.connected()) throw Error("Conecte primeiro o SMK.");
    if (layerUpdaters.length !== 3) throw Error("Aguarde o catálogo carregar.");
    for (let i = 0; i < 3; i++) {
      if (!$("#performanceLayer" + i).value) throw Error("Escolha um timbre para cada camada.");
      const id = Number($("#performanceLayer" + i).value), dx = id - 0x8000;
      if (!layerUpdaters[i]) throw Error("Aguarde o catálogo carregar.");
      if (dx >= 0 && dx < 48) {
        const voice = deviceSlots[dx];
        if (!voice?.used || deviceSlotsToken !== globalThis.FMLiveMidiDevice.connectionToken()) throw Error("Leia os timbres DX7 do SMK novamente.");
        layerUpdaters[i].loadVoice({ name: voice.name, packed: true, data: Array.from(voice.packed) });
      } else if (!layerUpdaters[i].loadFactory(id)) throw Error("Escolha um timbre para cada camada.");
      savedLayers[i].enabled = true;
    }
    const voiceSlots = [0, 1, 2].map((i) => { const id = Number($("#performanceLayer" + i).value); return id >= 0x8000 && id < 0x8030 ? id - 0x8000 : null; });
    return globalThis.FMLiveSceneTransfer.encode(sceneSnapshot(), fmPatches, voiceSlots,
      (slot, packed) => globalThis.FMLiveMidiDevice.resolveSceneVoice(slot, packed), S.master);
  }
  $("#librarySceneTransfer").addEventListener("click", async () => {
    const sceneStatus = $("#librarySceneStatus"), slot = position($("#librarySceneSlot"));
    try {
      if (slot === null) throw Error("Informe um preset inteiro entre 1 e 16.");
      sceneStatus.textContent = "Validando presets e conferindo as vozes FM6 vinculadas…";
      const bytes = await buildPreset();
      await globalThis.FMLiveMidiDevice.sendPreset(bytes, slot, presetRevisions(bytes), (message) => { sceneStatus.textContent = message; });
    } catch (error) { sceneStatus.textContent = `Transferência de cena falhou: ${error.message}`; }
  });
  $("#librarySceneLive").addEventListener("click", async () => {
    const sceneStatus = $("#librarySceneStatus"), slot = position($("#librarySceneSlot"));
    try {
      if (slot === null) throw Error("Informe um preset inteiro entre 1 e 16.");
      sceneStatus.textContent = "Validando presets e conferindo as vozes FM6 vinculadas…";
      const bytes = await buildPreset();
      await globalThis.FMLiveMidiDevice.applyPresetLive(bytes, slot, presetRevisions(bytes), (message) => { sceneStatus.textContent = message; });
    } catch (error) { sceneStatus.textContent = `Aplicação ao vivo falhou: ${error.message}`; }
  });
  const applyScene = (scene) => {
    const clean = FMPerformance.validate(scene);
    if (!clean.layers.every((l) => fmPatches.some((p) => p.id === l.patch))) throw Error("Unknown FM preset");
    savedLayers = clean.layers; chorusSettings = clean.chorus; padCutoff = clean.padCutoff;
    try { localStorage.setItem(LAYER_KEY, JSON.stringify(savedLayers)); localStorage.setItem(chorusKey, JSON.stringify(chorusSettings)); localStorage.setItem(PAD_CUTOFF_KEY, JSON.stringify(padCutoff)); } catch (e) { throw Error("Could not save settings in this browser"); }
    initFmLayers(fmPatches);
    chorusBox.querySelectorAll("input").forEach((el) => { el.value = chorusSettings[el.dataset.key]; rangeReadouts.get(el)?.(); });
    send({ t: "fmStart" }); send({ t: "padCutoff", value: padCutoff }); send({ t: "fmChorus", ...chorusSettings }); layerUpdaters.forEach((layer) => layer.update());
    S.layersActive = true; updateFaderLabels(); $("#fmLayerControls").hidden = false;
  };
  const recallScene = (slot) => {
    sceneSlot.value = String(slot);
    if (!scenes[slot]) { sceneStatus.textContent = ` Performance ${slot + 1} está vazia`; return; }
    try { applyScene(scenes[slot]); sceneStatus.textContent = ` Performance ${slot + 1} carregada`; }
    catch (e) { sceneStatus.textContent = ` ${e.message}`; }
  };
  $("#sceneLoad").addEventListener("click", () => recallScene(+sceneSlot.value));
  $("#sceneSave").addEventListener("click", () => {
    const slot = +sceneSlot.value;
    if (sceneStoreError) { sceneStatus.textContent = " Salvamento bloqueado: não foi possível ler os dados existentes"; return; }
    if (scenes[slot] && !window.confirm(`Overwrite performance ${slot + 1}?`)) return;
    try { const next = scenes.slice(); next[slot] = sceneSnapshot(); localStorage.setItem(SCENES_KEY, JSON.stringify(next)); scenes = next; sceneStatus.textContent = ` Performance ${slot + 1} salva`; }
    catch (e) { sceneStatus.textContent = ` Falha ao salvar: ${e.message}`; }
  });
  $("#sceneExport").addEventListener("click", () => {
    try { const blob = new Blob([JSON.stringify(sceneSnapshot(), null, 2)], { type: "application/json" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "smk-fm-performance.json"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
    catch (e) { sceneStatus.textContent = ` Falha ao exportar: ${e.message}`; }
  });
  let pendingScene = null;
  $("#sceneImport").addEventListener("change", async (event) => {
    const file = event.target.files[0]; if (!file) return;
    pendingScene = null; $("#sceneApplyImport").hidden = true;
    try {
      if (file.size > 1048576) throw Error("File too large");
      const scene = FMPerformance.validate(JSON.parse(await file.text()));
      if (!scene.layers.every((l) => fmPatches.some((p) => p.id === l.patch))) throw Error("Unknown FM preset");
      pendingScene = scene; $("#sceneApplyImport").hidden = false;
      sceneStatus.textContent = " Arquivo validado. Aplique-o à performance atual quando desejar.";
    } catch (e) { sceneStatus.textContent = ` Falha na importação: ${e.message}`; }
    event.target.value = "";
  });
  $("#sceneApplyImport").addEventListener("click", () => {
    if (!pendingScene) return;
    try { applyScene(pendingScene); pendingScene = null; $("#sceneApplyImport").hidden = true; sceneStatus.textContent = " Importada para a performance atual; salve para mantê-la em um slot"; }
    catch (e) { sceneStatus.textContent = ` Falha na importação: ${e.message}`; }
  });
  if (/[?&]autostart\b/.test(location.search)) start();
  const wake = () => {
    if (S.ctx && S.ctx.state === "suspended") S.ctx.resume();
  };
  ["pointerup", "touchend", "keydown", "click"].forEach((t) =>
    document.addEventListener(t, wake, true),
  );

  // ---- the panel
  const padEls = [],
    btnEls = {},
    keyEls = [];
  function frame(m) {
    if (m.fb) draw(m.fb);
    if (S.layersActive && S.mode === 0 && Array.isArray(m.layers)) m.layers.forEach((on, i) => layerUpdaters[i]?.syncEnabled(!!on));
    for (let i = 0; i < 16; i++) {
      const v = m.pads[i],
        r = (v >> 8) & 255,
        g = (v >> 16) & 255,
        b = v & 255;
      padEls[i].style.background = v ? `rgb(${r},${g},${b})` : "";
      padEls[i].style.boxShadow = v ? `0 0 ${6 + Math.max(r, g, b) / 20}px rgb(${r},${g},${b})` : "";
    }
    for (const i in btnEls)
      btnEls[i].classList.toggle("lit", !!((m.leds >> i) & 1));
    $("#state").textContent =
      `firmware time ${(m.ms / 1000).toFixed(1)} s\npatch ${m.prog}\nvoices ${m.voices}\npeak ${m.peak}\nmaster ${m.master}/1023`;
  }

  // knobs: endless encoders in detents (drag, wheel); K8 is the MASTER pot 0..1023 (24 per detent)
  const knobsEl = $("#knobs"),
    knobAng = [];
  KNOB_LABELS.forEach((label, e) => {
    const el = document.createElement("div");
    el.className = "knob" + (e === 7 ? " master" : "");
    el.innerHTML = '<div class="cap"></div><div class="lab"></div>';
    el.querySelector(".lab").textContent = label;
    const cap = el.querySelector(".cap");
    knobAng[e] = e === 7 ? (S.master / 1023) * 270 - 135 : 0;
    const show = () => {
      cap.style.transform = `rotate(${knobAng[e]}deg)`;
    };
    show();
    const turn = (steps) => {
      if (!steps) return;
      if (e === 7) {
        S.master = clamp(S.master + steps * 24, 0, 1023);
        knobAng[e] = (S.master / 1023) * 270 - 135;
        send({ t: "master", v: S.master });
        const masterFader = $("#faders")?.children[3]?.querySelector("input");
        if (masterFader && S.layersActive && S.mode === 0) masterFader.value = Math.round(S.master * 127 / 1023);
      } else {
        knobAng[e] += steps * 15;
        send({ t: "enc", e, steps });
      }
      show();
    };
    let drag = null;
    el.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      if (!S.on) start();
      el.setPointerCapture(ev.pointerId);
      drag = { y: ev.clientY, acc: 0 };
    });
    el.addEventListener("pointermove", (ev) => {
      if (!drag) return;
      drag.acc += drag.y - ev.clientY;
      drag.y = ev.clientY;
      const st = (drag.acc / 7) | 0;
      if (st) {
        drag.acc -= st * 7;
        turn(st);
      }
    });
    const end = () => {
      drag = null;
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    let wacc = 0;
    el.addEventListener(
      "wheel",
      (ev) => {
        ev.preventDefault();
        wacc += ev.deltaMode === 0 ? ev.deltaY / 40 : ev.deltaY;
        const st = Math.trunc(wacc);
        if (st) {
          wacc -= st;
          turn(-st);
        }
      },
      { passive: false },
    );
    el.turn = turn;
    knobsEl.append(el);
    knobsEl.children[e].turn = turn;
  });
  const knobTurn = (e, st) => knobsEl.children[e].turn(st);

  // faders (0..127, sent to the firmware's soft-takeover logic when it uses them)
  const fadersEl = $("#faders");
  function updateFaderLabels() {
    const labels = S.layersActive && S.mode === 0 ? ["EP 1", "EP 2", "PAD", "MASTER"] : S.mode === 1 ? S.midiMap.faders.map((cc) => `CC ${cc}`) : FADER_LABELS;
    [...fadersEl.children].forEach((el, i) => {
      el.title = labels[i]; el.querySelector("span").textContent = labels[i];
      if (S.layersActive && S.mode === 0) el.querySelector("input").value = i === 3 ? Math.round(S.master * 127 / 1023) : Math.round((savedLayers[i]?.volume ?? 80) * 127 / 99);
    });
  }
  FADER_LABELS.forEach((label, f) => {
    const el = document.createElement("div");
    el.className = "fader";
    el.innerHTML =
      '<input type="range" min="0" max="127" value="0"><span></span>';
    el.title = label;
    el.querySelector("span").textContent = label;
    el.querySelector("input").addEventListener("input", (ev) => {
      if (!S.on) start();
      if (S.layersActive && S.mode === 0) {
        if (f < 3) {
          const layerVolume = $(`#fmLayer${f} input[aria-label="Layer ${f + 1} Volume"]`);
          if (layerVolume) { layerVolume.value = Math.round(+ev.target.value * 99 / 127); layerVolume.dispatchEvent(new Event("input")); }
        } else {
          S.master = Math.round(+ev.target.value * 1023 / 127);
          knobAng[7] = (S.master / 1023) * 270 - 135;
          knobsEl.children[7].querySelector(".cap").style.transform = `rotate(${knobAng[7]}deg)`;
          send({ t: "master", v: S.master });
        }
        return;
      }
      send({ t: "fader", f, v: +ev.target.value });
    });
    fadersEl.append(el);
  });

  // pads
  const padsEl = $("#pads");
  for (let p = 0; p < 16; p++) {
    const el = document.createElement("div");
    el.className = "pad";
    el.title = "pad " + (p + 1);
    el.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      if (!S.on) start();
      el.setPointerCapture(ev.pointerId);
      el.classList.add("down");
      if (S.layersActive && S.mode === 0 && p < 8) { el.dataset.scene = "1"; recallScene(p); return; }
      el.dataset.scene = "0";
      send({ t: "pad", p, v: 100 });
    });
    const up = () => {
      if (el.classList.contains("down")) {
        el.classList.remove("down");
        if (el.dataset.scene === "1") { el.dataset.scene = "0"; return; }
        setTimeout(() => { if (!el.classList.contains("down")) send({ t: "pad", p, v: 0 }); }, 35);
      }
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    padsEl.append(el);
    padEls[p] = el;
  }

  // buttons
  const btnHeld = new Set();
  // where the panel has them (docs/photo): the pair of columns under the screen, the 2 x 6 block right of the pads
  const LEFT = [0, 1, 2, 3, 4, 5];
  const SHORT = { "NOTE REPEAT": "REPEAT", "SEQ PLAY": "PLAY", "SEQ REC": "REC", "KNOB BANK": "KNOB BANK", "FADER BANK": "FADER BANK" };
  const btnDown = (b) => {
    if (btnHeld.has(b)) return;
    btnHeld.add(b);
    btnEls[b].classList.add("down");
    send({ t: "btn", b, down: 1 });
  };
  const btnUp = (b) => {
    if (!btnHeld.has(b)) return;
    btnHeld.delete(b);
    btnEls[b].classList.remove("down");
    send({ t: "btn", b, down: 0 });
  };
  BTN.forEach(([name, b]) => {
    const el = document.createElement("button");
    el.className = "btn";
    el.textContent = SHORT[name] || name;
    el.title = name;
    el.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      if (!S.on) start();
      el.setPointerCapture(ev.pointerId);
      btnDown(b);
    });
    el.addEventListener("pointerup", () => btnUp(b));
    el.addEventListener("pointercancel", () => btnUp(b));
    el.addEventListener("contextmenu", (ev) => ev.preventDefault());
    (LEFT.includes(b) ? $("#btnsL") : $("#btnsR")).append(el);
    btnEls[b] = el;
  });
  // keys: keybed 0..36 = C3..C6; the firmware's 27 note keys are keybed 5..31 (F3..G5), the others are the outer keys
  const keysEl = $("#keys"),
    NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const isBlack = (k) => [1, 3, 6, 8, 10].includes(k % 12);
  const whites = [];
  for (let k = 0; k < 37; k++) if (!isBlack(k)) whites.push(k);
  const WW = 100 / whites.length;
  let wi = 0;
  for (let k = 0; k < 37; k++) {
    const el = document.createElement("div"),
      black = isBlack(k);
    el.className =
      "key " + (black ? "b" : "w") + (k < 5 || k > 31 ? " outer" : "");
    el.dataset.k = k;
    el.innerHTML = '<span class="kl"></span>';
    if (k % 12 === 0) el.querySelector(".kl").textContent = "C" + (3 + k / 12);
    if (black) {
      el.style.left = `calc(${wi * WW}% - ${WW * 0.31}%)`;
      el.style.width = `${WW * 0.62}%`;
    } else {
      el.style.left = `${wi * WW}%`;
      el.style.width = `${WW}%`;
      wi++;
    }
    keysEl.append(el);
    keyEls[k] = el;
  }
  const keyHeld = new Map();
  const keyDown = (k) => {
    const n = keyHeld.get(k) || 0;
    keyHeld.set(k, n + 1);
    if (!n) {
      keyEls[k].classList.add("down");
      send({ t: "key", k, down: 1 });
    }
  };
  const keyUp = (k) => {
    const n = keyHeld.get(k) || 0;
    if (!n) return;
    if (n > 1) {
      keyHeld.set(k, n - 1);
      return;
    }
    keyHeld.delete(k);
    keyEls[k].classList.remove("down");
    send({ t: "key", k, down: 0 });
  };
  const ptrKey = new Map();
  const keyAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    const k = el && el.closest(".key");
    return k && keysEl.contains(k) ? +k.dataset.k : -1;
  };
  keysEl.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    if (!S.on) start();
    keysEl.setPointerCapture(e.pointerId);
    const k = keyAt(e.clientX, e.clientY);
    ptrKey.set(e.pointerId, k);
    if (k >= 0) keyDown(k);
  });
  keysEl.addEventListener("pointermove", (e) => {
    if (!ptrKey.has(e.pointerId)) return;
    const k = keyAt(e.clientX, e.clientY),
      was = ptrKey.get(e.pointerId);
    if (k === was) return;
    if (was >= 0) keyUp(was);
    if (k >= 0) keyDown(k);
    ptrKey.set(e.pointerId, k);
  });
  const ptrEnd = (e) => {
    if (!ptrKey.has(e.pointerId)) return;
    const k = ptrKey.get(e.pointerId);
    ptrKey.delete(e.pointerId);
    if (k >= 0) keyUp(k);
  };
  keysEl.addEventListener("pointerup", ptrEnd);
  keysEl.addEventListener("pointercancel", ptrEnd);

  $("#vel").addEventListener("input", (e) => {
    $("#velocityValue").textContent = e.target.value;
    send({ t: "vel", v: +e.target.value });
  });
  $("#keyVelocityCurve").value = String(S.keyCurve);
  $("#padVelocityCurve").value = String(S.padCurve);
  $("#virtualMode").value = String(S.mode);
  const mapInputs = [$("#mapKeys"), $("#mapPads")];
  for (let i=0; i<4; i++) {
    const label=document.createElement("label"); label.textContent=` Fader ${i+1} CC `;
    const input=document.createElement("input"); input.type="number"; input.min=0; input.max=119; input.setAttribute("aria-label",`Fader ${i+1} CC`);
    label.append(input); $("#mapFaders").append(label); mapInputs.push(input);
  }
  function showMap() {
    [S.midiMap.keys+1,S.midiMap.pads+1,...S.midiMap.faders].forEach((value,i)=>{mapInputs[i].value=value;});
    mapInputs.forEach((input)=>{input.disabled=S.mode===1;}); $("#mapApply").disabled=S.mode===1;
  }
  showMap(); updateFaderLabels();
  $("#mapApply").addEventListener("click", () => {
    const v=mapInputs.map((input)=>input.value === "" ? NaN : Number(input.value));
    const map={keys:v[0]-1,pads:v[1]-1,faders:v.slice(2)};
    if (S.mode || !validMap(map)) { $("#mapStatus").textContent=" Invalid map or MIDI mode active"; return; }
    try { localStorage.setItem(MIDI_MAP_KEY,JSON.stringify(map)); } catch (e) { $("#mapStatus").textContent=" Could not save map"; return; }
    S.midiMap=map; send({t:"midiMap",...map}); updateFaderLabels(); $("#mapStatus").textContent=" Map saved";
  });
  $("#keyVelocityCurve").addEventListener("change", (e) => {
    S.keyCurve = +e.target.value;
    saveSettings();
    send({ t: "curves", keys: S.keyCurve, pads: S.padCurve });
  });
  $("#padVelocityCurve").addEventListener("change", (e) => {
    S.padCurve = +e.target.value;
    saveSettings();
    send({ t: "curves", keys: S.keyCurve, pads: S.padCurve });
  });
  $("#virtualMode").addEventListener("change", (e) => {
    S.mode = +e.target.value;
    updateFaderLabels();
    showMap();
    saveSettings();
    send({ t: "mode", v: S.mode });
  });

  // ---- the computer keyboard (physical positions); firmware key n = keybed n + 5
  const CODEKEY = {
    KeyZ: 7,
    KeyS: 8,
    KeyX: 9,
    KeyD: 10,
    KeyC: 11,
    KeyV: 12,
    KeyG: 13,
    KeyB: 14,
    KeyH: 15,
    KeyN: 16,
    KeyJ: 17,
    KeyM: 18,
    Comma: 19,
    KeyL: 20,
    Period: 21,
    Semicolon: 22,
    Slash: 23,
    KeyQ: 0,
    Digit2: 1,
    KeyW: 2,
    Digit3: 3,
    KeyE: 4,
    Digit4: 5,
    KeyR: 6,
    KeyI: 24,
    Digit9: 25,
    KeyO: 26,
  };
  const CODEBTN = {
    Digit1: 0,
    Digit5: 1,
    ArrowLeft: 2,
    ArrowRight: 3,
    KeyA: 4,
    KeyF: 5,
    Digit7: 12,
    Minus: 13,
    Equal: 10,
    BracketLeft: 14,
    BracketRight: 11,
  };
  // sustain pedal (Space or the button), pitch and mod wheels (sliders; the pitch wheel springs back)
  const pedal = (down) => send({ t: "pedal", v: down ? 1000 : 0 });
  const pedBtn = $("#ped");
  pedBtn.addEventListener("pointerdown", () => pedal(true));
  ["pointerup", "pointerleave", "pointercancel"].forEach((t) =>
    pedBtn.addEventListener(t, () => pedal(false)),
  );
  const pw = $("#pw"),
    mw = $("#mw");
  pw.addEventListener("input", () => send({ t: "wheel", w: 0, v: 512 + Math.round(pw.value * 0.8) }));
  pw.addEventListener("change", () => {
    pw.value = 0;
    send({ t: "wheel", w: 0, v: 512 });
  });
  mw.addEventListener("input", () => send({ t: "wheel", w: 1, v: 620 - Math.round((mw.value * 135) / 127) }));
  const typing = (e) =>
    /input|textarea|select/i.test((e.target && e.target.tagName) || "");
  const codeHeld = new Set();
  addEventListener("keydown", (e) => {
    if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = CODEKEY[e.code],
      b = CODEBTN[e.code];
    if (e.code === "ArrowUp" || e.code === "ArrowDown") {
      e.preventDefault();
      if (!S.on) start();
      knobTurn(6, e.code === "ArrowUp" ? 1 : -1);
      return;
    }
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) pedal(true);
      return;
    }
    if (k === undefined && b === undefined) return;
    e.preventDefault();
    if (e.repeat || codeHeld.has(e.code)) return;
    if (!S.on) start();
    codeHeld.add(e.code);
    if (k !== undefined) keyDown(k + 5);
    else btnDown(b);
  });
  addEventListener("keyup", (e) => {
    if (e.code === "Space") pedal(false);
    if (!codeHeld.has(e.code)) return;
    codeHeld.delete(e.code);
    const k = CODEKEY[e.code],
      b = CODEBTN[e.code];
    if (k !== undefined) keyUp(k + 5);
    else if (b !== undefined) btnUp(b);
  });
  addEventListener("blur", () => {
    for (const c of codeHeld) {
      const k = CODEKEY[c],
        b = CODEBTN[c];
      if (k !== undefined) keyUp(k + 5);
      else if (b !== undefined) btnUp(b);
    }
    codeHeld.clear();
    send({ t: "panic" });
  });

  // ---- Web MIDI
  $("#resetDb").addEventListener("click", () => {
    try {
      localStorage.removeItem(DB_KEY);
    } catch (e) {}
    location.reload();
  });
  const midiBtn = $("#midiBtn"),
    midiSel = $("#midiSel"),
    midiMsg = $("#midiMsg");
  const onMidi = (port) => (m) => {
    if (S.midiSel && port.id !== S.midiSel) return;
    const d = m.data,
      st = d[0];
    if (!S.on || st < 0x80 || st === 0xf0 || st === 0xf7 || st === 0xfe) return;
    send({ t: "midi", d: [st, d[1] || 0, d[2] || 0] });
  };
  const listMidi = () => {
    const acc = S.midi,
      keep = S.midiSel;
    midiSel.innerHTML = '<option value="">Todas as entradas MIDI</option>';
    let n = 0;
    acc.inputs.forEach((p) => {
      n++;
      p.onmidimessage = onMidi(p);
      const o = document.createElement("option");
      o.value = p.id;
      o.textContent = p.name || p.id;
      midiSel.append(o);
    });
    midiSel.value = [...midiSel.options].some((o) => o.value === keep)
      ? keep
      : "";
    S.midiSel = midiSel.value;
    midiSel.disabled = false;
    midiMsg.textContent = n
      ? `${n} entrada(s) MIDI encontrada(s).`
      : "Nenhuma entrada MIDI encontrada.";
  };
  midiBtn.addEventListener("click", async () => {
    if (!navigator.requestMIDIAccess) {
      midiMsg.textContent = "Este navegador não oferece Web MIDI.";
      return;
    }
    try {
      S.midi = await navigator.requestMIDIAccess({ sysex: false });
      S.midi.onstatechange = listMidi;
      listMidi();
      midiBtn.textContent = "MIDI conectado";
      if (!S.on) start();
    } catch (e) {
      midiMsg.textContent = "MIDI não autorizado: " + ((e && e.message) || e);
    }
  });
  midiSel.addEventListener("change", () => {
    S.midiSel = midiSel.value;
  });
})();

(function () {
  "use strict";
  const tabs = [document.querySelector("#tabSimulator"), document.querySelector("#tabLibrary"), document.querySelector("#tabMidi"), document.querySelector("#tabGuide")];
  const panels = [document.querySelector("#simulatorView"), document.querySelector("#libraryView"), document.querySelector("#midiView"), document.querySelector("#guideView")];
  if (tabs.some((tab) => !tab) || panels.some((panel) => !panel)) return;
  const activate = (index, focus) => {
    tabs.forEach((tab, i) => {
      const selected = i === index;
      tab.setAttribute("aria-selected", selected ? "true" : "false");
      tab.tabIndex = selected ? 0 : -1;
      panels[i].hidden = !selected;
    });
    window.dispatchEvent(new CustomEvent("simulator-tab-change", {detail:index}));
    if (focus) tabs[index].focus();
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activate(index, false));
    tab.addEventListener("keydown", (event) => {
      let next = index;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % tabs.length;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index + tabs.length - 1) % tabs.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = tabs.length - 1;
      else return;
      event.preventDefault();
      activate(next, true);
    });
  });
})();
