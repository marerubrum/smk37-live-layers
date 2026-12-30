// SPDX-License-Identifier: GPL-3.0-only
(function (root) {
  "use strict";
  const DB_NAME = "fm-live-voice-library";
  const DB_VERSION = 1;
  const MAX_VOICES = 512;
  const isVoice = (v) => v && typeof v.name === "string" && v.name.length <= 64 &&
    typeof v.packed === "boolean" && Array.isArray(v.data) &&
    v.data.length === (v.packed ? 128 : 155) &&
    v.data.every((n) => Number.isInteger(n) && n >= 0 && n <= 127);
  function parseFile(filename, bytes) {
    if (!root.DX7File || typeof root.DX7File.parse !== "function") throw Error("DX7 parser unavailable");
    const name = String(filename || "DX7 SysEx").slice(0, 160);
    const voices = root.DX7File.parse(bytes);
    if (!Array.isArray(voices) || !voices.length || voices.length > 32 || !voices.every(isVoice)) throw Error("Invalid DX7 voice set");
    return voices.map((v, index) => ({ name: v.name, packed: v.packed, data: v.data.slice(), source: name, sourceIndex: index + 1, sourceCount: voices.length }));
  }
  function parseBackup(value) {
    const backup = typeof value === "string" ? JSON.parse(value) : value;
    if (!backup || backup.version !== 1 || !Array.isArray(backup.voices) || !backup.voices.length || backup.voices.length > MAX_VOICES || !backup.voices.every(isVoice)) throw Error("Invalid SMK37 Live Layers voice library backup");
    return backup.voices.map((v) => ({
      name: v.name, packed: v.packed, data: v.data.slice(),
      source: typeof v.source === "string" ? v.source.slice(0, 160) : "SMK37 Live Layers library backup",
      sourceIndex: Number.isInteger(v.sourceIndex) && v.sourceIndex >= 1 && v.sourceIndex <= 32 ? v.sourceIndex : 1,
      sourceCount: Number.isInteger(v.sourceCount) && v.sourceCount >= 1 && v.sourceCount <= 32 ? v.sourceCount : 1,
      favorite: v.favorite === true,
    }));
  }
  const requestResult = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || Error("Voice library request failed"));
  });
  function transactionDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error || Error("Voice library transaction failed"));
    });
  }
  function voiceKey(v) { return `${v.source || ""}\u0000${v.sourceIndex || 1}\u0000${v.name}\u0000${v.packed ? 1 : 0}\u0000${v.data.join(",")}`; }
  function create(indexedDB = root.indexedDB) {
    let dbPromise;
    function db() {
      if (!indexedDB) return Promise.reject(Error("This browser does not support IndexedDB"));
      if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore("voices", { keyPath: "id" });
          store.createIndex("name", "name", { unique: false });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || Error("Could not open voice library"));
        request.onblocked = () => reject(Error("Close other simulator tabs to update the voice library"));
      });
      return dbPromise;
    }
    async function list() {
      const database = await db();
      const tx = database.transaction("voices", "readonly"), done = transactionDone(tx);
      const rows = await requestResult(tx.objectStore("voices").getAll());
      await done;
      return rows.filter((v) => isVoice(v) && typeof v.id === "string").sort((a, b) => (a.importedAt || 0) - (b.importedAt || 0) || (a.sourceIndex || 0) - (b.sourceIndex || 0) || a.id.localeCompare(b.id));
    }
    async function addRecords(voices) {
      const existing = await list();
      const known = new Set(existing.map(voiceKey));
      const unique = voices.filter((voice) => { const key = voiceKey(voice); if (known.has(key)) return false; known.add(key); return true; });
      if (existing.length + unique.length > MAX_VOICES) throw Error(`Library limit: at most ${MAX_VOICES} voices`);
      if (!unique.length) return { records: [], ignored: voices.length };
      const database = await db(), tx = database.transaction("voices", "readwrite"), done = transactionDone(tx), store = tx.objectStore("voices");
      const importedAt = Date.now();
      const records = unique.map((voice, index) => ({
        ...voice,
        id: root.crypto && root.crypto.randomUUID ? root.crypto.randomUUID() : `${importedAt}-${Math.random().toString(36).slice(2)}-${index}`,
        importedAt,
      }));
      for (const record of records) store.add(record);
      await done;
      return { records, ignored: voices.length - records.length };
    }
    async function importFile(filename, bytes) { return addRecords(parseFile(filename, bytes)); }
    async function importBackup(value) { return addRecords(parseBackup(value)); }
    async function exportBackup() {
      const voices = await list();
      return JSON.stringify({ version: 1, voices: voices.map(({ name, packed, data, source, sourceIndex, sourceCount, favorite }) => ({ name, packed, data, source, sourceIndex, sourceCount, favorite: favorite === true })) });
    }
    async function remove(id) {
      const database = await db(), tx = database.transaction("voices", "readwrite"), done = transactionDone(tx);
      tx.objectStore("voices").delete(String(id));
      await done;
    }
    async function setFavorite(id, favorite) {
      const database = await db(), tx = database.transaction("voices", "readwrite"), done = transactionDone(tx), store = tx.objectStore("voices");
      const current = await requestResult(store.get(String(id)));
      if (current) store.put({ ...current, favorite: favorite === true });
      await done;
      return !!current;
    }
    return { list, importFile, importBackup, exportBackup, remove, setFavorite };
  }
  const api = { DB_NAME, MAX_VOICES, isVoice, parseFile, parseBackup, create };
  if (typeof module !== "undefined") module.exports = api;
  else root.FMVoiceLibrary = api;
})(globalThis);
