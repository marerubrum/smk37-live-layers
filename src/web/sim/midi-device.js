// SPDX-License-Identifier: GPL-3.0-only
(function () {
  "use strict";
  const Protocol = globalThis.FMLiveMidiProtocol;
  const Profiles = globalThis.FMLiveMidiProfiles;
  const Editor = globalThis.FMLiveMidiEditor;
  const $ = (id) => document.getElementById(id);
  const inputSelect = $("midiDeviceInput");
  const outputSelect = $("midiDeviceOutput");
  const libraryInput = $("libraryMidiInput");
  const libraryOutput = $("libraryMidiOutput");
  const libraryStatus = $("libraryConnectionStatus");
  const slotSelect = $("midiDeviceSlot");
  const status = $("midiDeviceStatus");
  const diff = $("midiDeviceDiff");
  const buttons = [$("midiDeviceRead"), $("midiDeviceTransfer"), $("midiDeviceApply"), $("midiDeviceSave")];
  let access = null;
  let link = null;
  let linkReady = false;
  let connecting = false;
  let performanceInput = null;
  function forwardNotes(event) {
    const data = event.data;
    if (!data || data[0] < 0x80 || data[0] >= 0xf0) return;
    if (typeof globalThis.CustomEvent === "function") globalThis.dispatchEvent(new CustomEvent("smk-midi-input", { detail: Array.from(data) }));
  }
  function detachNotes() {
    performanceInput?.removeEventListener?.("midimessage", forwardNotes);
    performanceInput = null;
  }
  let profileSchema = Protocol.PROFILE_SCHEMA;
  let staged = null;
  let transaction = 0;
  let busy = false;
  let batchActive = false;
  let cancelVoiceBatchRequested = false;
  let lastVoiceOutcome = "failed";
  let debugSamples = [];
  let debugCaptureActive = false;
  let cpuTestActive = false, cpuTestCancel = false, cpuReport = null;

  function setStatus(text) { status.textContent = text; if (libraryStatus) libraryStatus.textContent = text; }
  function setBusy(value) {
    busy = value;
    $("midiDeviceConnect").disabled = value || batchActive;
    if ($("libraryConnect")) $("libraryConnect").disabled = value || batchActive;
    for (const select of [inputSelect, outputSelect, libraryInput, libraryOutput]) if (select) select.disabled = connecting;
    updateActionButtons();
  }
  function clearStage() {
    staged = null;
    buttons[2].disabled = true;
    buttons[3].disabled = true;
  }
  function nextTransaction() { transaction = transaction % 127 + 1; return transaction; }
  function selectedSlot() { return Number(slotSelect.value); }
  function localProfile() {
    const state = Editor.getState();
    return { profile: state.profiles[state.selected], profiles: state.profiles, selected: state.selected };
  }
  function fillSelect(select, ports, label) {
    const previous = select.value;
    select.replaceChildren(new Option(`Selecione ${label}`, ""));
    for (const port of ports.values()) {
      const option = new Option(`${port.name || "Dispositivo MIDI"}${port.manufacturer ? ` · ${port.manufacturer}` : ""}`, port.id);
      select.add(option);
    }
    const preferred = Array.from(select.options).find((option) => /SMK.?37.?(?:Pro|Elite)/i.test(option.text));
    select.value = ports.has(previous) ? previous : preferred?.value || "";
  }
  function refreshPorts() {
    if (!access) return;
    fillSelect(inputSelect, access.inputs, "entrada");
    fillSelect(outputSelect, access.outputs, "saída");
    if (libraryInput && libraryOutput) {
      fillSelect(libraryInput, access.inputs, "entrada");
      fillSelect(libraryOutput, access.outputs, "saída");
      libraryInput.value = inputSelect.value; libraryOutput.value = outputSelect.value;
    }
    if (link?.lost) {
      link.close(); link = null; linkReady = false; detachNotes(); clearStage();
      setStatus("Conexão MIDI encerrada. Selecione as portas e conecte novamente.");
    }
    updateActionButtons();
  }
  function updateActionButtons() {
    const connected = linkReady && !!link && !link.lost;
    const state = connecting ? "connecting" : connected ? "connected" : "disconnected";
    if ($("topMidiState")) $("topMidiState").textContent = connecting ? "conectando…" : connected ? "conectado" : "desconectado";
    document.querySelector?.(".top-midi")?.setAttribute?.("data-state", state);
    $("midiDeviceConnect").textContent = connecting ? "Conectando…" : connected ? "Reconectar SMK" : "Conectar SMK";
    if ($("libraryConnect")) $("libraryConnect").textContent = connecting ? "Conectando…" : connected ? "Reconectar SMK" : "Conectar SMK";
    buttons[0].disabled = busy || batchActive || !connected;
    buttons[1].disabled = busy || batchActive || !connected;
    buttons[2].disabled = busy || batchActive || !connected || !staged;
    buttons[3].disabled = busy || batchActive || !connected || !staged;
    $("midiDebugCapture").disabled = busy || batchActive || !connected;
    $("midiDebugStop").disabled = !debugCaptureActive;
    if ($("cpuTestStart")) $("cpuTestStart").disabled = busy || batchActive || !connected;
    if ($("cpuManualStart")) $("cpuManualStart").disabled = busy || batchActive || !connected;
    if ($("cpuTestStop")) $("cpuTestStop").disabled = !cpuTestActive;
  }
  async function sendLibraryVoice(voice, slot, report, isBatch = false, approvedInfo = null) {
    report = report || function () {};
    if (!link || link.lost || busy || (batchActive && !isBatch)) throw Error("Conecte primeiro o SMK.");
    if (!voice || !Array.isArray(voice.data) || !Number.isInteger(slot) || slot < 0 || slot >= 48) throw Error("Voz ou slot inválido.");
    if (!isBatch) cancelVoiceBatchRequested = false;
    lastVoiceOutcome = "failed";
    const packed = voice.packed ? globalThis.DX7File.normalizePacked(voice.data) : globalThis.DX7File.packVoice(voice.data);
    const tx = nextTransaction(); setBusy(true);
    try {
      if (cancelVoiceBatchRequested) { lastVoiceOutcome = "cancelled"; return false; }
      const caps = await Protocol.requestVoiceCapabilities(link);
      if (cancelVoiceBatchRequested) { lastVoiceOutcome = "cancelled"; return false; }
      if (slot >= caps.voices) throw Error("O firmware oferece " + caps.voices + " slots de voz.");
      if (!isBatch && !caps.initialized && !globalThis.confirm("O banco DX7 não foi validado. Dados anteriores podem ser substituídos. Preparar a voz?")) { report("Envio cancelado antes da preparação; nada foi gravado."); lastVoiceOutcome = "declined"; return false; }
      const info = await Protocol.inspectVoice(link, slot, tx);
      if (cancelVoiceBatchRequested) { lastVoiceOutcome = "cancelled"; return false; }
      if (approvedInfo && (info.used !== approvedInfo.used || info.revision !== approvedInfo.revision || info.sceneMask !== approvedInfo.sceneMask)) throw Error("O destino mudou desde a confirmação; consulte novamente os espaços.");
      if (info.used && !isBatch) {
        const referenced = Array.from({ length: caps.scenes }, (_, i) => i + 1).filter((scene) => info.sceneMask & (1 << (scene - 1)));
        const impact = referenced.length ? "\n\nCenas que ficarão com referência desatualizada: " + referenced.join(", ") + "." : "";
        if (!globalThis.confirm("O slot " + (slot + 1) + " já contém uma voz. Substituí-la atualizará sua revisão. Favoritos que apontem para este espaço passarão a usar o novo timbre." + impact + "\n\nA voz será preparada primeiro; a gravação só ocorre após uma segunda confirmação.")) { lastVoiceOutcome = "declined"; return false; }
      }
      report("Preparando " + voice.name + " para o slot " + (slot + 1) + "; a memória ainda não foi gravada.");
      const stage = await Protocol.transferVoice(link, packed, slot, tx);
      if (cancelVoiceBatchRequested) {
        link.send(Protocol.frame(Protocol.CMD.VOICE_ABORT, [tx]));
        report("Cancelado antes da gravação do slot " + (slot + 1) + ". Nenhuma voz foi gravada neste item.");
        lastVoiceOutcome = "cancelled";
        return false;
      }
      const latest = await Protocol.inspectVoice(link, slot, tx);
      if (latest.used !== stage.before.used || latest.revision !== stage.before.revision || latest.sceneMask !== stage.before.sceneMask) {
        link.send(Protocol.frame(Protocol.CMD.VOICE_ABORT, [tx]));
        throw Error("O slot mudou durante a transferência. Nada foi gravado; tente novamente.");
      }
      const finalImpact = latest.sceneMask ? " Cenas que ficarão desatualizadas: " + Array.from({length:caps.scenes}, (_,i)=>i+1).filter((i)=>latest.sceneMask & (1 << (i-1))).join(", ") + "." : "";
      if (cancelVoiceBatchRequested) {
        link.send(Protocol.frame(Protocol.CMD.VOICE_ABORT, [tx]));
        report("Cancelado antes da gravação do slot " + (slot + 1) + ". Nenhuma voz foi gravada neste item.");
        lastVoiceOutcome = "cancelled";
        return false;
      }
      const initialization = caps.initialized ? "" : "\n\nO banco DX7 será inicializado. Dados anteriores que não puderam ser validados podem ser substituídos.";
      if (!isBatch && !globalThis.confirm("Gravar " + voice.name + " no slot " + (slot + 1) + " do SMK? Esta ação altera a biblioteca DX7 persistente." + finalImpact + initialization)) {
        link.send(Protocol.frame(Protocol.CMD.VOICE_ABORT, [tx]));
        report("Transferência cancelada antes da gravação. A memória do teclado não foi alterada.");
        lastVoiceOutcome = "declined";
        return false;
      }
      report("Gravando slot " + (slot + 1) + " e verificando a leitura de retorno…");
      let readback;
      try { readback = await Protocol.commitVoice(link, slot, tx, latest.used); }
      catch (error) {
        if (error.commitAcknowledged) {
          report("O firmware confirmou a gravação do slot " + (slot + 1) + ", mas a leitura de retorno falhou. Reconecte e leia o slot antes de repetir a transferência.");
          lastVoiceOutcome = "readback-failed";
          return false;
        }
        if (error.commitRejected) {
          report("O firmware recusou a gravação do slot " + (slot + 1) + ". A biblioteca A/B reteve a imagem anterior; consulte o destino antes de tentar novamente.");
          lastVoiceOutcome = "commit-rejected";
          return false;
        }
        report("Não foi possível confirmar o resultado do commit. Reconecte e consulte o slot antes de repetir a transferência.");
        lastVoiceOutcome = "commit-unknown";
        return false;
      }
      if (readback.some((value, index) => value !== packed[index])) throw Error("A leitura de retorno não corresponde à voz enviada.");
      report(voice.name + " foi gravada no slot " + (slot + 1) + "; leitura de retorno conferida. Recarregue a cena para usar a voz atualizada.");
      lastVoiceOutcome = "success";
      return true;
    } finally { setBusy(false); updateActionButtons(); }
  }
  async function sendLibraryVoices(voices, firstSlot, report, destinations = null) {
    if (!Array.isArray(voices) || !voices.length || !Number.isInteger(firstSlot) || firstSlot < 0 || (!destinations && firstSlot + voices.length > 48)) throw Error("Seleção ou intervalo de slots inválido.");
    const slots = destinations || voices.map((_, i) => firstSlot + i);
    if (!Array.isArray(slots) || slots.length !== voices.length || new Set(slots).size !== slots.length || slots.some(i => !Number.isInteger(i) || i < 0 || i >= 48)) throw Error("Posições DX7 inválidas.");
    if (!link || link.lost) throw Error("Conecte primeiro o SMK.");
    if (batchActive || busy) throw Error("Outra operação MIDI está em andamento.");
    report = report || function () {};
    cancelVoiceBatchRequested = false;
    batchActive = true; updateActionButtons();
    const results = [];
    try {
      const caps = await Protocol.requestVoiceCapabilities(link);
      if (slots.some(i => i >= caps.voices)) throw Error("O firmware oferece " + caps.voices + " espaços DX7.");
      const plan = []; let normalized = 0;
      for (let i = 0; i < voices.length; i++) {
        if (cancelVoiceBatchRequested) return { results, cancelled: true };
        const voice = voices[i];
        if (!voice || !Array.isArray(voice.data) || (voice.packed && voice.data.length !== 128)) throw Error("Voz inválida na posição " + (i + 1) + ".");
        if (!voice.packed) globalThis.DX7File.packVoice(voice.data);
        else if (globalThis.DX7File.normalizePacked(voice.data).some((value, n) => value !== voice.data[n])) normalized++;
        report("Consultando destino " + (i + 1) + "/" + voices.length + "…");
        plan.push(await Protocol.inspectVoice(link, slots[i], nextTransaction()));
      }
      const occupied = plan.map((entry, i) => entry.used ? String(slots[i] + 1) : null).filter(Boolean);
      const initialization = caps.initialized ? "" : "\nO banco DX7 não foi validado. A inicialização pode substituir dados anteriores ilegíveis.";
      const impact = occupied.length ? "\nEspaços ocupados que serão substituídos: " + occupied.join(", ") + ". Favoritos e cenas que os usam serão afetados." : "";
      const normalization = normalized ? "\n" + normalized + " voz(es) serão ajustadas ao formato aceito pelo motor DX7, preservando a interpretação dos parâmetros feita pelo firmware." : "";
      if (!globalThis.confirm("Gravar " + voices.length + " voz(es) nos espaços DX7 " + slots.map(i => i + 1).join(", ") + "?" + impact + initialization + normalization)) return { results, declined: true };
      for (let i = 0; i < voices.length; i++) {
        if (cancelVoiceBatchRequested) return { results, cancelled: true };
        report("Voz " + (i + 1) + "/" + voices.length + ": " + voices[i].name + " → FM6 " + (slots[i] + 1) + ".");
        try {
          const ok = await sendLibraryVoice(voices[i], slots[i], report, true, plan[i]);
          results.push({ name: voices[i].name, slot: slots[i], ok });
          if (!ok) return { results, cancelled: lastVoiceOutcome === "cancelled", declined: lastVoiceOutcome === "declined",
            error: ["readback-failed", "commit-unknown", "commit-rejected"].includes(lastVoiceOutcome) ? lastVoiceOutcome : undefined };
        } catch (error) {
          results.push({ name: voices[i].name, slot: slots[i], ok: false, error: error.message });
          return { results, cancelled: cancelVoiceBatchRequested, error: voices[i].name + " (espaço " + (slots[i] + 1) + "): " + error.message };
        }
      }
      return { results, cancelled: cancelVoiceBatchRequested };
    } finally { batchActive = false; setBusy(false); updateActionButtons(); }
  }
  async function resolveSceneVoice(slot, expectedPacked) {
    if (!link || link.lost || busy || batchActive) throw Error("Conecte primeiro o SMK.");
    if ((slot !== null && (!Number.isInteger(slot) || slot < 0 || slot >= 48)) || !(expectedPacked instanceof Uint8Array) || expectedPacked.length !== 128) throw Error("Voz física ou destino inválido.");
    setBusy(true);
    try {
      if (slot === null) {
        const caps = await Protocol.requestVoiceCapabilities(link);
        for (let i = 0; i < caps.voices; i++) {
          const candidate = await Protocol.inspectVoice(link, i, nextTransaction());
          if (!candidate.used) continue;
          const packed = await Protocol.readVoice(link, i, nextTransaction());
          if (packed.every((value, j) => value === expectedPacked[j])) return { slot: i, revision: candidate.revision, packed };
        }
        throw Error("O timbre DX7 ainda não está no SMK. Envie-o ao banco de timbres antes de gravar a performance.");
      }
      const info = await Protocol.inspectVoice(link, slot, nextTransaction());
      if (!info.used) throw Error("O slot FM6 " + (slot + 1) + " está vazio. Transfira a voz antes de gravar a cena.");
      const packed = await Protocol.readVoice(link, slot, nextTransaction());
      if (packed.some((value, i) => value !== expectedPacked[i])) throw Error("A voz DX7 da camada não corresponde ao slot FM6 " + (slot + 1) + ". Transfira ou escolha o slot correto.");
      return { slot, revision: info.revision, packed };
    } finally { setBusy(false); updateActionButtons(); }
  }
  async function listLibrarySlots(report, consistent = false) {
    if (!link || link.lost || busy || batchActive) throw Error("Conecte primeiro o SMK.");
    setBusy(true);
    try {
      const caps = await Protocol.requestVoiceCapabilities(link), slots = [];
      slots.initialized = caps.initialized;
      if (!caps.initialized) return slots;
      for (let i = 0; i < caps.voices; i++) {
        report?.(`Consultando espaço ${i + 1} de ${caps.voices}…`);
        const info = await Protocol.inspectVoice(link, i, nextTransaction());
        let name = "Vazio", packed = null;
        if (info.used) {
          const bytes = await Protocol.readVoice(link, i, nextTransaction());
          packed = bytes;
          name = Array.from(bytes.slice(118, 128), (c) => c >= 32 && c <= 126 ? String.fromCharCode(c) : ' ').join('').trim() || "Timbre DX7";
        }
        slots.push({ slot: i, name, used: info.used, revision: info.revision, packed });
      }
      if (consistent) for (let i = 0; i < caps.voices; i++) {
        report?.(`Conferindo espaço ${i + 1} de ${caps.voices}…`);
        const after = await Protocol.inspectVoice(link, i, nextTransaction());
        if (after.used !== slots[i].used || after.revision !== slots[i].revision) throw Error("O banco DX7 mudou durante a leitura; consulte novamente.");
      }
      return slots;
    } finally { setBusy(false); updateActionButtons(); }
  }
  async function listFavorites(report) {
    if (!link || link.lost || busy || batchActive) throw Error("Conecte primeiro o SMK.");
    setBusy(true);
    try {
      const list = []; let crc;
      for (let i = 0; i < 128; i++) {
        report?.(`Consultando posição ${i + 1} de 128…`);
        const item = await Protocol.readFavorite(link, i, nextTransaction());
        if (crc !== undefined && item.crc !== crc) throw Error("O banco mudou durante a leitura. Consulte novamente.");
        crc = item.crc; list.push(item);
      }
      return { list, crc };
    } finally { setBusy(false); updateActionButtons(); }
  }
  async function listPresets(report) {
    if (!link || link.lost || busy || batchActive) throw Error("Conecte primeiro o SMK.");
    setBusy(true);
    try {
      const rows = [];
      for (let slot = 0; slot < 16; slot++) {
        report?.(`Lendo preset ${slot + 1} de 16…`);
        const item = await Protocol.readPanel(link, slot, nextTransaction());
        rows.push({slot, data:Array.from(item.bytes), crc:item.crc});
      }
      for (let slot = 0; slot < 16; slot++) {
        report?.(`Conferindo preset ${slot + 1} de 16…`);
        const item = await Protocol.readPanel(link, slot, nextTransaction());
        if (item.crc !== rows[slot].crc || item.bytes.some((v, i) => v !== rows[slot].data[i])) throw Error("Um preset mudou durante a leitura. Tente novamente.");
      }
      return rows;
    } finally { setBusy(false); updateActionButtons(); }
  }
  async function transferPreset(bytes, slot, revisions, report, live) {
    if (!link || link.lost || busy || batchActive) throw Error("Conecte primeiro o SMK.");
    if (!(bytes instanceof Uint8Array) || bytes.length !== 89 || !Number.isInteger(slot) || slot < 0 || slot >= 16) throw Error("Preset ou destino inválido.");
    bytes = Protocol.upgradePanel(bytes);
    report = report || function () {}; setBusy(true);
    const tx = nextTransaction();
    try {
      const before = await Protocol.readPanel(link, slot, tx);
      const occupied = [1,22,43].some(i => before.bytes[i] || before.bytes[i + 1]);
      const empty = ![1,22,43].some(i => bytes[i] || bytes[i + 1]);
      if (!live && !globalThis.confirm(`Gravar na posição ${slot + 1}? ${occupied ? "O preset existente será substituído." : "A posição está vazia."}${empty ? " O registro está vazio e limpará esta posição." : ""}`)) return false;
      report("Preparando preset…");
      await Protocol.transferPanel(link, bytes, slot, before.crc, revisions, tx);
      if (live) {
        await Protocol.applyPanelLive(link, slot, tx);
        report("Performance aplicada ao vivo, sem alterar o preset salvo.");
      } else {
        report("Gravando e conferindo preset…");
        try { await Protocol.commitPanel(link, bytes, slot, tx, occupied, undefined, () => report("Aguardando o SMK ficar pronto para gravar…")); }
        catch (error) {
          report(error.commitAcknowledged ? "Gravação confirmada, mas a conferência falhou. Consulte antes de repetir." : "Gravação não confirmada. Consulte o destino antes de repetir.");
          throw error;
        }
        report(`Preset ${slot + 1} gravado e conferido. Recarregue-o no SMK para usá-lo.`);
      }
      return true;
    } finally { setBusy(false); updateActionButtons(); }
  }
  const sendPreset = (bytes, slot, revisions, report) => transferPreset(bytes, slot, revisions, report, false);
  const applyPresetLive = (bytes, slot, revisions, report) => transferPreset(bytes, slot, revisions, report, true);
  async function restorePresets(presets, report) {
    if (!link || link.lost || busy || batchActive) throw Error("Conecte primeiro o SMK.");
    if (!Array.isArray(presets) || presets.length !== 16 || presets.some((item, slot) => !item || item.slot !== slot || !(item.bytes instanceof Uint8Array) || item.bytes.length !== 89 || !Array.isArray(item.revisions) || item.revisions.length !== 3)) throw Error("Backup de presets inválido.");
    presets = presets.map(item => ({...item, bytes:Protocol.upgradePanel(item.bytes)}));
    report = report || function () {};
    setBusy(true);
    let completed = 0, current = 0, writing = false, initialized = false;
    try {
      const originalLink = link, before = [];
      try {
        before.push(await Protocol.readPanel(originalLink, 0, nextTransaction()));
      } catch (error) {
        if (error.command !== Protocol.CMD.PANEL_READ || error.status !== 7) throw error;
        const message = "O SMK não conseguiu validar seu banco principal. Para restaurar os 16 presets, é necessário inicializá-lo com as configurações atualmente em uso. Dados antigos não reconhecidos de presets, favoritos e MIDI podem ser substituídos; o backup DX7 separado não será alterado.\n\nDeseja inicializar o banco e restaurar este backup?";
        if (!globalThis.confirm(message)) { report("Restauração cancelada. Nenhum dado foi gravado."); return false; }
        if (link !== originalLink || originalLink.lost) throw Error("A conexão mudou. Nenhum dado foi gravado.");
        report("Inicializando o banco principal com as configurações em uso…");
        const favorite = await Protocol.readFavorite(originalLink, 0, nextTransaction());
        const initTx = nextTransaction();
        for (let attempt = 0; ; attempt++) {
          try {
            // Swapping a favorite with itself leaves the list untouched while the firmware saves the shared database.
            await Protocol.writeFavorite(originalLink, 0, 1, 0, 0, favorite.crc, initTx, undefined, true);
            break;
          } catch (initError) {
            if (initError.command !== 0x5e || initError.status !== 3 || attempt >= 19) {
              if (initError.command === 0x5e && initError.status === 3) initError.message = "O SMK está ocupado. Solte as teclas e pads, aguarde o som terminar e feche aplicativos que usem o áudio USB do SMK.";
              else if (initError.command === 0x5e && initError.status === 4) initError.message = "O SMK não conseguiu gravar o banco principal. Consulte novamente o instrumento antes de tentar restaurar.";
              else if (initError.status === undefined) initError.message = `Não foi possível confirmar a inicialização do banco: ${initError.message}. Consulte o SMK antes de tentar novamente.`;
              throw initError;
            }
            report("Aguardando o SMK ficar pronto para inicializar o banco…");
            await new Promise(resolve => setTimeout(resolve, 250));
          }
        }
        initialized = true;
        const verified = await Protocol.readFavorite(originalLink, 0, nextTransaction());
        if (verified.crc !== favorite.crc || verified.patch !== favorite.patch) throw Error("A lista de favoritos mudou durante a inicialização. Consulte o SMK antes de continuar.");
        before.push(await Protocol.readPanel(originalLink, 0, nextTransaction()));
      }
      for (let slot = 1; slot < 16; slot++) {
        report(`Consultando destino ${slot + 1} de 16…`);
        before.push(await Protocol.readPanel(originalLink, slot, nextTransaction()));
      }
      if (link !== originalLink || originalLink.lost) throw Error("A conexão mudou durante a consulta.");
      if (presets.every((item, slot) => item.bytes.every((v, i) => v === before[slot].bytes[i]))) {
        report(initialized ? "Banco inicializado. Os 16 presets do SMK já são iguais ao backup." : "Os 16 presets do SMK já são iguais ao backup. Nenhuma gravação foi necessária.");
        return true;
      }
      if (!initialized && !globalThis.confirm("Restaurar os 16 presets do backup nas mesmas posições? Todos os presets existentes serão substituídos, inclusive pelas posições vazias do backup.")) { report("Restauração cancelada. Nenhum preset foi gravado."); return false; }
      for (current = 0; current < 16; current++) {
        if (link !== originalLink || originalLink.lost) throw Error("A conexão com o SMK foi interrompida.");
        const item = presets[current], tx = nextTransaction();
        if (item.bytes.every((v, i) => v === before[current].bytes[i])) {
          report(`Conferindo preset ${current + 1} de 16…`);
          const latest = await Protocol.readPanel(originalLink, current, tx);
          if (latest.bytes.some((v, i) => v !== item.bytes[i])) throw Error("O preset mudou durante a restauração.");
          completed++;
          continue;
        }
        writing = true;
        const occupied = [1,22,43].some(i => before[current].bytes[i] || before[current].bytes[i + 1]);
        report(`Gravando e conferindo preset ${current + 1} de 16…`);
        await Protocol.transferPanel(originalLink, item.bytes, current, before[current].crc, item.revisions, tx);
        await Protocol.commitPanel(originalLink, item.bytes, current, tx, occupied, undefined, () => report(`Aguardando o SMK ficar pronto para gravar o preset ${current + 1} de 16…`));
        completed++;
      }
      report("Os 16 presets foram restaurados e conferidos. Recarregue o preset no SMK para usá-lo.");
      return true;
    } catch (error) {
      if (writing || completed) {
        const certainty = error.command === Protocol.CMD.PANEL_COMMIT && error.status === 3 ? "A posição interrompida não foi gravada." : "Consulte o SMK antes de repetir; a última gravação pode ter ocorrido.";
        throw Error(`Restauração interrompida após ${completed}/16 presets conferidos, na posição ${current + 1}: ${error.message} ${certainty}`);
      }
      throw error;
    } finally { setBusy(false); updateActionButtons(); }
  }
  async function changeFavorite(slot, op, other, patch, crc, initialize = false) {
    if (!link || link.lost || busy || batchActive) throw Error("Conecte primeiro o SMK.");
    setBusy(true);
    try { await Protocol.writeFavorite(link, slot, op, other, patch, crc, nextTransaction(), undefined, initialize); }
    finally { setBusy(false); updateActionButtons(); }
  }
  function cancelLibraryVoiceBatch() { cancelVoiceBatchRequested = true; }
  async function run(action) {
    if (!link || link.lost || busy || batchActive) return;
    setBusy(true);
    try { await action(); }
    catch (error) { clearStage(); setStatus(`Falha: ${error.message}`); }
    finally { setBusy(false); updateActionButtons(); }
  }

  $("midiDeviceConnect").addEventListener("click", async () => {
    if (busy || batchActive || connecting) return;
    connecting = true; linkReady = false; setBusy(true);
    setStatus("Conectando ao SMK…");
    try {
      if (!navigator.requestMIDIAccess) throw Error("Este navegador não oferece Web MIDI.");
      if (!access) {
        setStatus("Aguardando permissão Web MIDI com SysEx…");
        access = await navigator.requestMIDIAccess({ sysex: true });
        access.onstatechange = refreshPorts;
        refreshPorts();
      }
      const input = access.inputs.get(inputSelect.value);
      const output = access.outputs.get(outputSelect.value);
      if (!input || !output) {
        const ports = document.querySelector?.(".library-ports"); if (ports) ports.open = true;
        throw Error("Escolha a entrada e a saída MIDI do SMK e clique novamente em Conectar SMK.");
      }
      link?.close(); detachNotes();
      clearStage();
      link = new Protocol.MidiConfigLink(input, output);
      setStatus("Verificando a conexão com o SMK…");
      const caps = await Protocol.requestCapabilities(link);
      if (!Protocol.supportedCaps(caps)) throw Error("Versão de protocolo incompatível.");
      profileSchema = caps.profileSchema;
      input.addEventListener?.("midimessage", forwardNotes); performanceInput = input;
      linkReady = true;
      setStatus(`Conectado. Firmware oferece ${caps.profiles} perfis${profileSchema === Protocol.COLOR_SCHEMA ? " com cores de pads" : "; cores de pads não são suportadas por este firmware"}. Nenhuma configuração foi enviada.`);
      const panel = document.querySelector?.(".top-midi");
      if (panel?.open) {
        const returnFocus = panel.contains?.(document.activeElement);
        panel.open = false;
        if (returnFocus) panel.querySelector?.("summary")?.focus();
      }
    } catch (error) {
      link?.close(); link = null; linkReady = false; detachNotes(); clearStage();
      setStatus(`Não foi possível conectar: ${error.message}`);
    } finally { connecting = false; setBusy(false); }
  });

  $("libraryConnect")?.addEventListener("click", () => $("midiDeviceConnect").click());
  libraryInput?.addEventListener("change", () => { inputSelect.value = libraryInput.value; inputSelect.dispatchEvent(new Event("change")); });
  libraryOutput?.addEventListener("change", () => { outputSelect.value = libraryOutput.value; outputSelect.dispatchEvent(new Event("change")); });
  inputSelect.addEventListener("change", () => { if (libraryInput) libraryInput.value = inputSelect.value; link?.close(); link = null; linkReady = false; detachNotes(); clearStage(); setStatus("Portas alteradas. Clique em Conectar SMK."); updateActionButtons(); });
  outputSelect.addEventListener("change", () => { if (libraryOutput) libraryOutput.value = outputSelect.value; link?.close(); link = null; linkReady = false; detachNotes(); clearStage(); setStatus("Portas alteradas. Clique em Conectar SMK."); updateActionButtons(); });
  slotSelect.addEventListener("change", () => { clearStage(); diff.textContent = ""; updateActionButtons(); });

  $("midiDeviceRead").addEventListener("click", () => run(async () => {
    const slot = selectedSlot();
    const local = localProfile();
    setStatus(`Lendo o slot ${slot + 1} do teclado…`);
    const device = await Protocol.readProfile(link, slot, Profiles, nextTransaction(), link.timeoutMs, local.profile.name);
    const same = Array.from(Protocol.profileWireBytes(device, slot, Profiles, profileSchema)).every((value, i) => value === Protocol.profileWireBytes(local.profile, slot, Profiles, profileSchema)[i]);
    diff.textContent = `${same ? "Os mapeamentos do teclado e do navegador são iguais." : "Há diferenças entre o teclado e o perfil local."}\n\nTECLADO\n${Profiles.summary(device)}\n\nNAVEGADOR\n${Profiles.summary(local.profile)}`;
    setStatus(`Leitura do slot ${slot + 1} concluída; não houve escrita.`);
  }));

  $("midiDeviceTransfer").addEventListener("click", () => run(async () => {
    const slot = selectedSlot();
    const local = localProfile();
    const tx = nextTransaction();
    setStatus(`Transferindo ${local.profile.name} para a memória temporária do slot ${slot + 1}…`);
    const result = await Protocol.transferProfile(link, local.profile, slot, Profiles, tx);
    staged = { slot, transaction: tx, bytes: Array.from(Protocol.profileWireBytes(local.profile, slot, Profiles, profileSchema)) };
    setStatus(`Perfil preparado em memória temporária (${result.bytes} bytes)${profileSchema === Protocol.PROFILE_SCHEMA ? "; este firmware não recebe cores" : " com cores"}. Ainda não foi aplicado nem salvo.`);
  }));

  $("midiDeviceApply").addEventListener("click", () => run(async () => {
    if (!staged) return;
    if (JSON.stringify(staged.bytes) !== JSON.stringify(Array.from(Protocol.profileWireBytes(localProfile().profile, staged.slot, Profiles, profileSchema)))) throw Error("O perfil local mudou. Prepare o perfil novamente antes de aplicar.");
    await Protocol.explicitAction(link, "apply", staged.slot, staged.transaction);
    setStatus(`Perfil do slot ${staged.slot + 1} aplicado até desligar; a memória persistente não foi alterada.`);
  }));

  $("midiDeviceSave").addEventListener("click", () => run(async () => {
    if (!staged) return;
    if (JSON.stringify(staged.bytes) !== JSON.stringify(Array.from(Protocol.profileWireBytes(localProfile().profile, staged.slot, Profiles, profileSchema)))) throw Error("O perfil local mudou. Prepare o perfil novamente antes de salvar.");
    const slot = staged.slot;
    if (!globalThis.confirm(`Salvar o perfil transferido no slot ${slot + 1} do SMK-37? Esta ação grava a configuração do teclado.`)) return;
    await Protocol.explicitAction(link, "save", slot, staged.transaction);
    const expected = staged.bytes;
    clearStage();
    try {
      const readback = await Protocol.readProfile(link, slot, Profiles, nextTransaction(), link.timeoutMs, localProfile().profile.name);
      const actual = Array.from(Protocol.profileWireBytes(readback, slot, Profiles, profileSchema));
      if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error("os dados lidos diferem dos enviados");
      setStatus(`Perfil salvo no slot ${slot + 1}, aplicado e conferido por leitura do teclado.`);
    } catch (error) {
      setStatus(`O teclado confirmou a gravação, mas não foi possível conferir a leitura: ${error.message}. Leia e compare antes de tentar novamente.`);
    }
  }));
  $("midiDebugCapture").addEventListener("click", () => run(async () => {
    debugSamples = [];
    $("midiDebugExport").disabled = true;
    const result = $("midiDebugResult");
    const host = globalThis.location?.hostname;
    const localServer = !host || host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    let pending = [], savedCount = 0, saveFailed = false;
    debugCaptureActive = true; updateActionButtons();
    async function saveBatch() {
      if (!pending.length) return;
      if (!localServer) {
        debugSamples.push(...pending); pending = [];
        $("midiDebugExport").disabled = false;
        setStatus(`${debugSamples.length} amostras coletadas no navegador. Baixe o relatório JSON antes de fechar a página.`);
        return;
      }
      debugSamples = pending; pending = []; $("midiDebugExport").disabled = false;
      const report = { formato: "smk-fm-live-debug-1", amostras: debugSamples };
      try {
        const response = await fetch("/diagnostico", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(report) });
        if (!response.ok) throw Error("servidor indisponível");
        const saved = await response.json(); savedCount += debugSamples.length;
        setStatus(`${savedCount} amostras salvas. Último relatório: ${saved.arquivo}`);
      } catch (_) {
        saveFailed = true; debugCaptureActive = false;
        setStatus("Não foi possível salvar. Coleta interrompida; baixe o último relatório JSON.");
      }
    }
    try {
      while (debugCaptureActive) {
        const sample = await Protocol.readDiagnostics(link, nextTransaction());
        pending.push({ hora: new Date().toISOString(), ...sample });
        result.textContent = JSON.stringify(pending, null, 2);
        if (pending.length === 12) await saveBatch();
        if (debugCaptureActive) await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    } finally {
      debugCaptureActive = false; updateActionButtons();
      if (pending.length) await saveBatch();
    }
    if (!saveFailed) setStatus(localServer
      ? `Diagnóstico encerrado. ${savedCount} amostras salvas no workspace.`
      : `Diagnóstico encerrado. ${debugSamples.length} amostras no navegador; baixe o relatório JSON.`);
  }));
  $("midiDebugStop").addEventListener("click", () => { debugCaptureActive = false; updateActionButtons(); });
  $("midiDebugExport").addEventListener("click", () => {
    if (!debugSamples.length) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify({ formato: "smk-fm-live-debug-1", amostras: debugSamples }, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "smk37-live-layers-diagnostico.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  if ($("cpuTestStart")) {
    const output = $("cpuTestResult");
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const check = () => { if (cpuTestCancel) throw Error("Teste interrompido pelo usuário."); if (!link || link.lost) throw Error("Conexão MIDI perdida."); };
    const makeReport = kind => ({ formato: "smk-cpu-synth-1", tipo: kind, criado: new Date().toISOString(), firmwareInformado: $("cpuTestVersion").value.trim(), configuracao: $("cpuTestSetup").value.trim(), grupo: Number($("cpuTestGroup").value), fases: {}, observacoes: ["Tempo de app_audio em relação ao prazo, não CPU total.", "O grupo 1 inclui controles e espera pela CPU2; o grupo 2 inclui filtro, mixagem, envios e saída anterior aos efeitos.", "Os efeitos do grupo 3 são medidos juntos. Tempos incluem custo da instrumentação.", "Estados de efeito são indicadores do processamento, não medidas de audibilidade."] });
    async function phase(report, name, ms, trace = false) {
      check(); output.textContent = `Medindo: ${name}…`;
      await Protocol.cpuSession(link, nextTransaction(), 1, report.grupo);
      let started = Date.now(), samples = [];
      try {
        while (Date.now() - started < ms) {
          check();
          if (trace) {
            const voice = await Protocol.readDiagnostics(link, nextTransaction());
            const state = await Protocol.cpuSession(link, nextTransaction(), 0, 3);
            samples.push({ms: Date.now() - started, ...voice, efeitosAtivos: state.values[2], sessaoAtiva: state.active});
          }
          await sleep(Math.min(trace ? 1000 : 500, Math.max(0, ms - (Date.now() - started))));
        }
      } finally { if (link && !link.lost) await Protocol.cpuSession(link, nextTransaction(), 2); }
      const metrics = await Protocol.readCpuSession(link, nextTransaction);
      if (metrics.active) throw Error("A sessão não parou corretamente.");
      report.fases[name] = { duracaoMs: Date.now() - started, metricas: metrics, amostras: samples };
      return metrics;
    }
    function show(report) { cpuReport = report; $("cpuTestExport").disabled = false; output.textContent = JSON.stringify(report, null, 2); }
    $("cpuTestStart").addEventListener("click", () => run(async () => {
      const report = makeReport("automatico"), notes = Array.from({length:10}, (_, i) => 48 + i);
      let notesSent = false;
      cpuTestCancel = false; cpuTestActive = true; updateActionButtons();
      try {
        const before = await Protocol.readDiagnostics(link, nextTransaction());
        if (before.pedal || before.sustain || before.holdMask || before.voices.some(Boolean) || before.keysHeld.some(Boolean)) throw Error("Solte as teclas e o pedal e aguarde as vozes pararem antes de iniciar.");
        await phase(report, "repouso_inicial", 2000);
        check();
        notesSent = true;
        for (const note of notes) if (!link.send([0x90, note, 75])) throw Error("Não foi possível enviar as notas de teste.");
        await sleep(500);
        const held = await Protocol.readDiagnostics(link, nextTransaction());
        report.vozesAtingidas = held.voices.reduce((a,b) => a+b, 0);
        if (report.vozesAtingidas !== 10) throw Error(`O SMK informou ${report.vozesAtingidas} vozes, em vez de 10. Verifique a performance e tente novamente.`);
        await phase(report, "dez_vozes", 3000);
        for (const note of notes) link.send([0x80, note, 0]);
        notesSent = false;
        await phase(report, "apos_soltar", 30000, true);
        await phase(report, "repouso_final", 2000);
        report.concluido = true; show(report); setStatus("Teste de desempenho concluído. Baixe o relatório para comparar ou guardar.");
      } catch (error) { report.concluido = false; report.erro = error.message; show(report); throw error; }
      finally {
        if (notesSent && link && !link.lost) for (const note of notes) link.send([0x80, note, 0]);
        if (link && !link.lost) { try { await Protocol.cpuSession(link, nextTransaction(), 2); } catch (_) {} }
        cpuTestActive = false; updateActionButtons();
      }
    }));
    $("cpuManualStart").addEventListener("click", () => run(async () => {
      const report = makeReport("manual");
      cpuTestCancel = false; cpuTestActive = true; updateActionButtons();
      try {
        check(); await Protocol.cpuSession(link, nextTransaction(), 1, report.grupo);
        output.textContent = "Medição manual ativa. Toque no SMK e clique em Parar. Limite: 120 segundos.";
        let start = Date.now();
        while (!cpuTestCancel && Date.now() - start < 119000 && link && !link.lost) await sleep(300);
        if (!link || link.lost) throw Error("Conexão MIDI perdida; a sessão termina automaticamente no SMK.");
        await Protocol.cpuSession(link, nextTransaction(), 2);
        report.fases.manual = { duracaoMs: Date.now() - start, metricas: await Protocol.readCpuSession(link, nextTransaction()) };
        report.concluido = true; show(report); setStatus("Medição manual concluída.");
      } catch (error) { report.concluido = false; report.erro = error.message; show(report); throw error; }
      finally { if (link && !link.lost) { try { await Protocol.cpuSession(link, nextTransaction(), 2); } catch (_) {} } cpuTestActive = false; updateActionButtons(); }
    }));
    $("cpuTestStop").addEventListener("click", () => { cpuTestCancel = true; output.textContent = "Encerrando medição…"; });
    $("cpuTestExport").addEventListener("click", () => {
      if (!cpuReport) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(cpuReport, null, 2)], {type:"application/json"}));
      const a = document.createElement("a"); a.href = url; a.download = "smk-desempenho-synth.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    $("cpuTestCompare").addEventListener("change", async event => {
      try {
        const files = Array.from(event.target.files || []);
        if (files.length !== 2) throw Error("Selecione exatamente dois relatórios.");
        const [a,b] = await Promise.all(files.map(async f => JSON.parse(await f.text())));
        if (a.formato !== "smk-cpu-synth-1" || b.formato !== a.formato) throw Error("Formato de relatório incompatível.");
        const differences = {};
        for (const [name, phaseA] of Object.entries(a.fases || {})) {
          const x = phaseA.metricas, y = b.fases?.[name]?.metricas;
          if (!x || !y || !x.blocks || !y.blocks) continue;
          differences[name] = { mediaUsAntes:x.totalUs/x.blocks, mediaUsDepois:y.totalUs/y.blocks, picoUsAntes:x.peakUs, picoUsDepois:y.peakUs, atrasosAntes:x.over100, atrasosDepois:y.over100, grupoMediaUsAntes:x.groupSamples ? x.groupTotalUs/x.groupSamples : null, grupoMediaUsDepois:y.groupSamples ? y.groupTotalUs/y.groupSamples : null };
        }
        output.textContent = JSON.stringify({ aviso:"Confira se configurações, grupo e duração são comparáveis. A ordem segue os arquivos selecionados.", antes:{arquivo:files[0].name, firmware:a.firmwareInformado, configuracao:a.configuracao, grupo:a.grupo}, depois:{arquivo:files[1].name, firmware:b.firmwareInformado, configuracao:b.configuracao, grupo:b.grupo}, diferencas:differences }, null, 2);
      } catch (error) { output.textContent = `Comparação indisponível: ${error.message}`; }
    });
  }
  const topMidi = document.querySelector?.(".top-midi");
  document.addEventListener?.("pointerdown", (event) => { if (topMidi?.open && !topMidi.contains(event.target)) topMidi.open = false; });
  document.addEventListener?.("keydown", (event) => { if (event.key === "Escape" && topMidi?.open && topMidi.contains(event.target)) { topMidi.open = false; topMidi.querySelector("summary")?.focus(); } });
  globalThis.FMLiveMidiDevice = { sendLibraryVoice, sendLibraryVoices, sendPreset, applyPresetLive, restorePresets, resolveSceneVoice, listLibrarySlots, listPresets, listFavorites, changeFavorite, cancelLibraryVoiceBatch, connected: () => linkReady && !!link && !link.lost, connectionToken: () => linkReady && link && !link.lost ? link : null };
  updateActionButtons();
})();
