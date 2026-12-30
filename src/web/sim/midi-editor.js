// SPDX-License-Identifier: GPL-3.0-only
(function () {
  "use strict";
  const Profiles = globalThis.FMLiveMidiProfiles;
  if (!Profiles) return;

  const STORAGE_KEY = "smk-fm-live-midi-profiles-v03";
  const PREVIOUS_KEY = "smk-fm-live-midi-profiles-v02";
  const LEGACY_KEY = "smk-fm-live-midi-map-v01";
  const FILE_FORMAT = "smk-fm-live-midi-profiles";
  const DEFAULT_PAD_COLOR = "#318dff";
  const $ = (selector) => document.querySelector(selector);
  const state = loadState();
  const profileSelect = $("#midiProfileSelect");
  const status = $("#midiProfileStatus");

  function loadState() {
    let stored = null;
    let legacy = null;
    try {
      stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || localStorage.getItem(PREVIOUS_KEY) || "null");
      legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || "null");
    } catch (_) {}
    return withColors(Profiles.load(stored, legacy));
  }

  function withColors(value) {
    for (const profile of value.profiles) {
      if (!Array.isArray(profile.pad.colors) || profile.pad.colors.length !== 16 || !profile.pad.colors.every((color) => /^#[0-9a-f]{6}$/i.test(color)))
        profile.pad.colors = Array(16).fill(DEFAULT_PAD_COLOR);
    }
    return value;
  }

  function restoreFile(data) {
    if (!data || data.format !== FILE_FORMAT || data.version !== 1 || !data.state || data.state.schema !== Profiles.SCHEMA ||
        !Number.isInteger(data.state.selected) || data.state.selected < 0 || data.state.selected >= Profiles.PROFILE_COUNT ||
        !Array.isArray(data.state.profiles) || data.state.profiles.length !== Profiles.PROFILE_COUNT || !data.state.profiles.every(Profiles.validProfile))
      throw Error("Arquivo de perfis inválido ou incompatível.");
    for (const p of data.state.profiles) {
      if (p.pad.colors !== undefined && (!Array.isArray(p.pad.colors) || p.pad.colors.length !== 16 || !p.pad.colors.every((c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c))))
        throw Error("As cores dos pads são inválidas.");
    }
    const next = withColors(JSON.parse(JSON.stringify(data.state)));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    state.selected = next.selected;
    state.profiles = next.profiles;
    profileSelect.value = String(state.selected);
    renderTables();
    status.textContent = "Perfis restaurados neste navegador. Para gravar no SMK, prepare e salve o perfil desejado.";
  }

  function current() { return state.profiles[state.selected]; }

  function persist(message) {
    if (!state.profiles.every(Profiles.validProfile)) {
      status.textContent = "Perfil inválido: confira os limites dos campos.";
      return false;
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      status.textContent = message || "Salvo localmente neste navegador.";
      renderPreview();
      return true;
    } catch (_) {
      status.textContent = "Não foi possível salvar no armazenamento do navegador.";
      return false;
    }
  }

  function field(label, value, min, max, path) {
    return `<label>${label}<input type="number" min="${min}" max="${max}" value="${value}" aria-label="${path}" data-midi-path="${path}"></label>`;
  }

  function selectField(label, value, path, options) {
    return `<label>${label}<select aria-label="${path}" data-midi-path="${path}">${options.map(([v, text]) => `<option value="${v}"${v === value ? " selected" : ""}>${text}</option>`).join("")}</select></label>`;
  }

  function table(headers, rows) {
    return `<table class="midi-editor-table"><thead><tr>${headers.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
  }

  function renderTables() {
    const p = current();
    const padTypes = [["note", "Nota"], ["momentary-cc", "CC momentâneo"], ["toggle-cc", "CC toggle"], ["disabled", "Desativado"]];
    $("#midiPadsTable").innerHTML = table(["Pad", "Tipo", "Nota/CC", "Canal", "Cor local"], p.pad.assignments.map((x, i) => {
      const max = x.behavior === "momentary-cc" || x.behavior === "toggle-cc" ? 119 : 127;
      return `<tr><th>Pad ${i + 1}</th><td>${selectField("", x.behavior, `pad.assignments.${i}.behavior`, padTypes)}</td><td>${field("", x.number, 0, max, `pad.assignments.${i}.number`)}</td><td>${field("", x.channel, 1, 16, `pad.assignments.${i}.channel`)}</td><td><input type="color" aria-label="Cor local do pad ${i + 1}" data-midi-path="pad.colors.${i}" value="${p.pad.colors[i]}"></td></tr>`;
    }));
    const knobTypes = [["absolute-cc", "CC absoluto"], ["relative-cc", "CC relativo"], ["disabled", "Desativado"]];
    $("#midiKnobsTable").innerHTML = table(["Controle", "Banco", "Tipo", "CC", "Canal"], p.knobs.map((x, i) =>
      `<tr><th>K${i % 7 + 1}</th><td>${i < 7 ? "1" : "2"}</td><td>${selectField("", x.behavior, `knobs.${i}.behavior`, knobTypes)}</td><td>${field("", x.cc, 0, 119, `knobs.${i}.cc`)}</td><td>${field("", x.channel, 1, 16, `knobs.${i}.channel`)}</td></tr>`));
    const faderTypes = [["absolute-cc", "CC absoluto"], ["disabled", "Desativado"]];
    $("#midiFadersTable").innerHTML = table(["Controle", "Banco", "Tipo", "CC", "Canal"], p.faders.map((x, i) =>
      `<tr><th>Fader ${i % 4 + 1}</th><td>${i < 4 ? "1" : "2"}</td><td>${selectField("", x.behavior, `faders.${i}.behavior`, faderTypes)}</td><td>${field("", x.cc, 0, 119, `faders.${i}.cc`)}</td><td>${field("", x.channel, 1, 16, `faders.${i}.channel`)}</td></tr>`));
    const globals = [
      ["Pedal sustain", "pedal"], ["Modulação", "mod"],
    ];
    $("#midiGlobalControls").innerHTML = table(["Controle", "Comportamento", "CC", "Canal"], globals.map(([label, key]) => {
      const x = p[key];
      return `<tr><th>${label}</th><td>${key === "pedal" ? "CC momentâneo" : "CC absoluto"}</td><td>${field("", x.cc, 0, 119, `${key}.cc`)}</td><td>${field("", x.channel, 1, 16, `${key}.channel`)}</td></tr>`;
    }));
    $("#midiProfileName").value = p.name;
    $("#midiKeyChannel").value = p.key.channel;
    $("#midiKeyBase").value = p.key.baseNote;
    $("#midiKeyCurve").value = p.key.curve;
    $("#midiPitchChannel").value = p.pitch.channel;
    $("#midiPadCurve").value = p.pad.curve;
    renderPreview();
  }

  function renderPreview() {
    const p = current();
    $("#midiProfilePreview").textContent = `${p.name}\n${Profiles.summary(p)}\nCurvas: teclas ${["Balanceada", "Suave", "Linear", "Impulso"][p.key.curve]}, pads ${["Balanceada", "Suave", "Linear", "Impulso"][p.pad.curve]}.\nEstado: prévia local; ainda não enviado ao teclado. Use Aplicar no simulador para testar este perfil.`;
  }

  function setPath(path, value) {
    const keys = path.split(".");
    let node = current();
    while (keys.length > 1) node = node[keys.shift()];
    node[keys[0]] = value;
  }

  document.addEventListener("change", (event) => {
    const el = event.target;
    if (el === profileSelect) {
      state.selected = Number(el.value);
      renderTables();
      status.textContent = "Perfil local selecionado.";
      persist("Perfil selecionado e salvo localmente.");
      return;
    }
    if (el.matches("[data-midi-path]")) {
      const value = el.dataset.midiPath.endsWith(".behavior") || el.dataset.midiPath.startsWith("pad.colors.") ? el.value : Number(el.value);
      if (typeof value === "number" && !Number.isInteger(value)) { renderTables(); status.textContent = "Use um valor inteiro dentro dos limites indicados."; return; }
      const before = JSON.parse(JSON.stringify(state.profiles));
      setPath(el.dataset.midiPath, value);
      if (!persist()) { state.profiles = before; renderTables(); }
      else if (el.dataset.midiPath.endsWith(".behavior")) renderTables();
      return;
    }
    const direct = {
      "#midiProfileName": ["name", (x) => x.trim()],
      "#midiKeyChannel": ["key.channel", Number],
      "#midiKeyBase": ["key.baseNote", Number],
      "#midiKeyCurve": ["key.curve", Number],
      "#midiPadCurve": ["pad.curve", Number],
      "#midiPitchChannel": ["pitch.channel", Number],
    };
    const config = direct[`#${el.id}`];
    if (config) {
      const before = JSON.parse(JSON.stringify(state.profiles));
      setPath(config[0], config[1](el.value));
      if (!persist()) { state.profiles = before; renderTables(); }
    }
  });

  $("#midiProfileReset").addEventListener("click", () => {
    if (!globalThis.confirm("Restaurar os quatro perfis locais para o padrão? O teclado não será alterado.")) return;
    const fresh = withColors(Profiles.defaults());
    state.selected = fresh.selected;
    state.profiles = fresh.profiles;
    profileSelect.value = String(state.selected);
    renderTables();
    persist("Quatro perfis padrão restaurados e salvos localmente.");
  });

  $("#midiProfileExport").addEventListener("click", () => {
    const data = { format: FILE_FORMAT, version: 1, state };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "smk37-live-layers-perfis-midi.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = "Arquivo com os quatro perfis criado.";
  });
  $("#midiProfileSimulate").addEventListener("click", () => {
    if (!globalThis.FMLiveSimulatorApplyMidiProfile) { status.textContent = "Inicie o áudio do simulador antes de aplicar o perfil."; return; }
    try {
      const bytes = globalThis.FMLiveMidiProtocol.profileBytes(current(), state.selected, Profiles);
      if (!globalThis.FMLiveSimulatorApplyMidiProfile(Array.from(bytes), current().pad.colors)) throw Error("Inicie o áudio do simulador antes de aplicar o perfil.");
      status.textContent = "Perfil enviado ao instrumento virtual. Escolha MIDI no simulador para testar os controles.";
    } catch (error) { status.textContent = `Não foi possível aplicar: ${error.message}`; }
  });
  $("#midiProfileImport").addEventListener("change", async (event) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 524288) throw Error("Arquivo maior que o limite de 512 KB.");
      const data = JSON.parse(await file.text());
      if (!globalThis.confirm("Substituir os quatro perfis locais pelos perfis do arquivo? O teclado não será alterado.")) return;
      restoreFile(data);
    } catch (error) { status.textContent = `Não foi possível abrir: ${error.message}`; }
    finally { input.value = ""; }
  });

  profileSelect.value = String(state.selected);
  renderTables();
  globalThis.FMLiveMidiEditor = {
    getState: () => JSON.parse(JSON.stringify(state)),
    getProfile: (index = state.selected) => state.profiles[index] ? JSON.parse(JSON.stringify(state.profiles[index])) : null,
    restoreFile,
  };
})();
