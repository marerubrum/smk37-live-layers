// SPDX-License-Identifier: GPL-3.0-only
// Run with PLAYWRIGHT_MODULE, BROWSER_PATH and SMK_SIM_URL set.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core");
const fs = require("node:fs/promises");
const url = process.env.SMK_SIM_URL || "http://127.0.0.1:8738/";

function emptyPackedBank() {
  const data = Buffer.alloc(4096);
  const sum = data.reduce((a, b) => a + b, 0);
  return Buffer.from([0xf0, 0x43, 0, 9, 0x20, 0, ...data, (128 - (sum & 127)) & 127, 0xf7]);
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH, args: ["--autoplay-policy=no-user-gesture-required"] });
  try {
    const page = await browser.newPage(), errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url);
    await page.locator("#power").click();
    await page.locator("#power").waitFor({ state: "hidden", timeout: 20000 });
    await page.locator("#tabLibrary").click();
    await page.locator(".library-performance > summary").click();
    await page.locator("#fmLayersStart").click();
    await page.locator('#libraryView details').evaluateAll((items) => items.forEach((item) => { item.open = true; }));
    await page.locator("#factoryPresetList option").first().waitFor();
    if (await page.locator("#factoryPresetList option").count() !== 349) throw Error("Complete factory catalog is not shown");
    await page.locator("#factorySearch").fill("FM Piano 1");
    if (!(await page.locator("#factoryPresetList option").first().textContent()).includes("FM Piano 1")) throw Error("Factory preset search failed");
    await page.locator("#factoryPresetList").selectOption({ index: 0 });
    const performanceBefore = await page.evaluate(() => localStorage.getItem('smk-fm-live-layers-v02'));
    await page.locator("#factoryPresetLoad").click();
    const factoryStatus = await page.locator("#factoryStatus").textContent();
    if (!factoryStatus.includes("pronto para ouvir") || !(await page.locator('#auditionPanel').isVisible())) throw Error(`Factory preview did not start: ${factoryStatus}`);
    if (await page.evaluate(() => localStorage.getItem('smk-fm-live-layers-v02')) !== performanceBefore) throw Error('Preview changed saved performance');
    await page.locator('#favoritesNew').click();
    if (await page.locator('#favoritesList option').count() !== 128) throw Error('Personal bank must have 128 positions');
    await page.locator('#favoritesList').selectOption('127');
    await page.locator('#favoriteSourceList').selectOption('1'); await page.locator('#favoritesSet').click();
    if (!(await page.locator('#favoritesList option').nth(127).textContent()).includes('FM Piano 1')) throw Error('Could not assign offline bank position D32');
    const bankDownload = page.waitForEvent('download'); await page.locator('#favoritesExport').click();
    const bankBackup = JSON.parse(await fs.readFile(await (await bankDownload).path(),'utf8'));
    if (bankBackup.patches[127] !== 1) throw Error('Personal bank backup omitted the selected patch');

    await page.locator("#libraryImportFile").setInputFiles({ name: "empty-bank.syx", mimeType: "application/octet-stream", buffer: emptyPackedBank() });
    await page.waitForFunction(() => document.querySelector("#libraryStatus").textContent.includes("32 voz(es)"));
    if (await page.locator("#libraryVoiceList option").count() !== 32) throw Error("32-voice bank was not split into individual records");
    const firstOptions = await page.locator('#libraryVoiceList option').allTextContents();
    if (!firstOptions[0].startsWith('1/32') || !firstOptions[1].startsWith('2/32') || !firstOptions[9].startsWith('10/32')) throw Error('Imported positions not sorted numerically');
    await page.locator("#libraryVoiceList").selectOption({ index: 0 });
    await page.locator("#libraryFavorite").click();
    await page.locator("#libraryFilter").selectOption("favorites");
    if (await page.locator("#libraryVoiceList option").count() !== 1) throw Error("Favorite filter did not isolate the marked voice");
    await page.locator("#libraryFilter").selectOption("all");

    const ids = await page.locator('#libraryVoiceList option').evaluateAll((options) => options.slice(0, 3).map((o) => o.value));
    await page.locator('#libraryVoiceList').selectOption(ids[2]);
    await page.locator('#libraryVoiceList').selectOption([ids[0], ids[2]]);
    const selection = await page.locator('#librarySelectionOrder').textContent();
    if (!selection.includes('1. 3/32') || !selection.includes('2. 1/32')) throw Error(`Selection order incorrect: ${selection}`);
    await page.evaluate(() => {
      window._originalDevice = window.FMLiveMidiDevice;
      window.FMLiveMidiDevice = { connected: () => true, sendLibraryVoices: async (voices) => { window._batchOrder = voices.map(v => v.sourceIndex); return { results: voices.map(() => ({ok:true})) }; } };
    });
    page.once('dialog', (dialog) => dialog.accept()); await page.locator('#libraryVoiceBatch').click();
    await page.waitForFunction(() => Array.isArray(window._batchOrder));
    const batchOrder = await page.evaluate(() => { window.FMLiveMidiDevice = window._originalDevice; return window._batchOrder; });
    if (batchOrder.join(',') !== '3,1') throw Error(`Batch did not preserve selection order: ${batchOrder}`);

    await page.locator("#libraryVoiceList").selectOption([{ index: 0 }, { index: 1 }]);
    if (await page.locator("#libraryVoiceList").evaluate((el) => el.selectedOptions.length) !== 2) throw Error("Library list did not retain a multi-voice batch selection");
    await page.locator("#libraryVoiceBatch").click();
    if (!(await page.locator("#libraryStatus").textContent()).includes("Conecte o SMK")) throw Error("Batch transfer was not kept behind an explicit MIDI connection");

    await page.locator("#tabLibrary").click();
    await page.locator("#libraryVoiceLoad").click();
    if (!(await page.locator('#libraryStatus').textContent()).includes('pronta para ouvir')) throw Error('Imported voice preview failed');
    if (await page.evaluate(() => localStorage.getItem('smk-fm-live-layers-v02')) !== performanceBefore) throw Error('DX7 preview changed saved performance');

    const downloadPromise = page.waitForEvent("download");
    await page.locator("#libraryExport").click();
    const backup = await downloadPromise;
    const backupData = JSON.parse(await fs.readFile(await backup.path(), "utf8"));
    if (!backupData.voices.some((voice) => voice.favorite)) throw Error("Library backup did not preserve favorite status");
    await page.locator("#libraryRestore").setInputFiles(await backup.path());
    await page.waitForFunction(() => document.querySelector("#libraryStatus").textContent.includes("32 repetida(s) ignorada(s)"));
    if (await page.locator("#libraryVoiceList option").count() !== 32) throw Error("Merging a backup duplicated voices already in the browser library");

    const idbCount = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open("fm-live-voice-library", 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      return await new Promise((resolve, reject) => { const tx = db.transaction("voices", "readonly"), request = tx.objectStore("voices").count(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    });
    if (idbCount !== 32) throw Error(`Expected 32 persisted library voices after backup merge, got ${idbCount}`);
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#libraryVoiceList").selectOption({ index: 1 });
    await page.locator("#libraryVoiceDelete").click();
    await page.waitForFunction(() => document.querySelectorAll("#libraryVoiceList option").length === 31);
    await page.locator("#libraryRestore").setInputFiles({ name: "bad-library.json", mimeType: "application/json", buffer: Buffer.from('{"version":2,"voices":[]}') });
    await page.waitForFunction(() => document.querySelector("#libraryStatus").textContent.includes("Backup não restaurado"));
    if (await page.locator("#libraryVoiceList option").count() !== 31) throw Error("Invalid backup changed the local library");
    await page.reload();
    await page.locator("#tabLibrary").click();
    await page.locator('#libraryView details').evaluateAll((items) => items.forEach((item) => { item.open = true; }));
    await page.waitForFunction(() => document.querySelectorAll("#libraryVoiceList option").length === 31);
    await page.locator("#libraryFilter").selectOption("favorites");
    if (await page.locator("#libraryVoiceList option").count() !== 1) throw Error("Favorite status did not persist after page reload");
    if (await page.locator("#librarySceneSlot option").count() !== 16) throw Error("FM6 scene destination list is incomplete");
    await page.locator("#librarySceneTransfer").click();
    await page.waitForFunction(() => document.querySelector("#librarySceneStatus").textContent.includes("Conecte primeiro"));
    await page.evaluate(() => {
      const token = {}, entries = Array(128).fill(0); window._dxRevision = 1;
      const crc = () => { let c=0xffffffff; for (const p of entries) for (const b of [p&255,p>>>8]) { c^=b; for(let i=0;i<8;i++) c=(c>>>1)^(0xedb88320&-(c&1)); } return (c^0xffffffff)>>>0; };
      globalThis.FMLiveMidiDevice = {
        connected: () => true, connectionToken: () => token,
        listFavorites: async () => ({list:entries.map((patch,slot)=>({slot,patch})),crc:crc()}),
        changeFavorite: async (slot,op,other,patch,expected) => { if(expected!==crc()) throw Error('stale'); entries[slot]=patch; },
        listLibrarySlots: async () => Array.from({length:48},(_,slot)=>({slot,used:slot===2,name:slot===2?'DX Test':'Empty',revision:1,packed:new Uint8Array(128)})),
        resolveSceneVoice: async () => ({revision:window._dxRevision}),
      };
    });
    await page.locator('#libraryDeviceScan').click();
    await page.waitForFunction(() => document.querySelectorAll('#favoriteSourceList option').length === 350);
    await page.locator('#favoriteSourceSearch').fill('DX Test');
    if (await page.locator('#favoriteSourceList option').count() !== 1) throw Error('Favorite search failed');
    await page.locator('#favoriteSourceSearch').fill('');
    await page.locator('#favoritesScan').click();
    await page.waitForFunction(() => document.querySelector('#favoritesList').options.length === 128);
    await page.locator('#favoritesList').selectOption('127'); await page.locator('#favoriteSourceList').selectOption('32770');
    await page.evaluate(() => {window._dxRevision=2;}); await page.locator('#favoritesSet').click();
    await page.waitForFunction(() => document.querySelector('#favoritesStatus').textContent.includes('confirmado'));
    await page.evaluate(() => {window._dxRevision=1;}); await page.locator('#favoritesSet').click();
    page.once('dialog',(dialog)=>dialog.accept()); await page.locator('#favoritesSave').click();
    await page.waitForFunction(() => document.querySelector('#favoritesStatus').textContent.includes('conferido'));
    await page.evaluate(() => { FMLiveMidiDevice.listLibrarySlots = async () => Object.assign([], {initialized:false}); });
    await page.locator('#libraryDeviceScan').click();
    await page.waitForFunction(() => document.querySelector('#libraryDeviceScanStatus').textContent.includes('validado'));
    if (await page.locator('#favoriteSourceList option').count() !== 349) throw Error('Invalid DX7 bank must still show factory timbres');
    if (await page.locator('#factoryPreviewDevice, #libraryPreviewDevice').count()) throw Error('Direct SMK timbre preview must be absent');
    if (errors.length) throw Error(`Browser errors: ${errors.join("; ")}`);
    console.log("Library browser flow: factory search/assign, DX7 bank import, favorites, IndexedDB persistence, layer load, backup/merge, delete and reload OK");
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
