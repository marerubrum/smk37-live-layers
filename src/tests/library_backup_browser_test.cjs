// SPDX-License-Identifier: GPL-3.0-only
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_PATH});
  try {
    const page = await browser.newPage({acceptDownloads:true}), errors=[], dialogs=[];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => { dialogs.push(dialog.message()); return dialog.accept(); });
    await page.goto(process.env.SMK_SIM_URL || 'http://127.0.0.1:8738/');
    await page.locator('#tabLibrary').click();
    await page.waitForFunction(() => document.querySelectorAll('#favoriteSourceList option').length === 349);
    await page.evaluate(() => {
      const token = {}, raw = Array(128).fill(0); raw.fill(32,118); raw[118]=65;
      const packed = DX7File.normalizePacked(raw);
      const slots = Array.from({length:48}, (_,slot) => ({slot,used:slot===7,name:'A',revision:11,packed:slot===7?packed:null}));
      slots.initialized = true;
      const fav = Array(128).fill(0); fav[0] = 1; fav[5] = 0x8007;
      const presets = Array.from({length:16}, (_,slot) => { const data=Array(89).fill(0); data[0]=2; if(slot===2 || slot===4){data[1]=slot===2?30:7;data[2]=slot===4?128:0;data[12]=1;data[13]=7;data[14]=80;data[16]=1;if(slot===4){data[77]=11;data[21]=5;}else{data[0]=3;data[21]=64|(2<<4)|3;data[42]=187;data[63]=111;data[76]=44<<2;}} return {slot,data,crc:FMLibraryBackup.crc32(data)}; });
      window._backupFake = {fav, slots, presets, revision:11, sent:[], changes:[]};
      window.FMLiveMidiDevice = {
        connected:()=>true, connectionToken:()=>token,
        listLibrarySlots:async report=>{report?.('Lido'); if(window._backupFake.dxUnavailable){const empty=[];empty.initialized=false;return empty;} return slots;},
        listFavorites:async report=>{report?.('Lido'); return {list:fav.map(patch=>({patch})),crc:123};},
        listPresets:async()=>presets.map(p=>({...p,data:p.data.slice()})),
        resolveSceneVoice:async(slot,data)=>{if(slot!==7 || data.some((v,i)=>v!==packed[i])) throw Error('DX7 diferente');return {slot,revision:window._backupFake.revision,packed};},
        sendLibraryVoices:async(voices,first,report,destinations)=>{window._backupFake.destinations=destinations; return {results:voices.map((v,i)=>({ok:true,slot:destinations[i]}))};},
        changeFavorite:async(slot,op,other,patch)=>{window._backupFake.changes.push({slot,patch});fav[slot]=patch;},
        restorePresets:async(items,report)=>{window._backupFake.sent.push(items.map(item=>({slot:item.slot,data:Array.from(item.bytes),revisions:item.revisions})));report('16 presets restaurados');},
        cancelLibraryVoiceBatch:()=>{}
      };
    });
    async function download(id) {
      const promise = page.waitForEvent('download'); await page.locator(id).click();
      const download = await promise; return JSON.parse(fs.readFileSync(await download.path(),'utf8'));
    }
    const dx = await download('#dxBackupRead');
    assert.equal(dx.kind, 'dx7'); assert.deepEqual(dx.voices.map(v=>v.slot), [7]);
    await page.locator('#dxBackupOpen').setInputFiles({name:'dx.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(dx))});
    await page.waitForFunction(() => document.querySelector('#libraryVoiceList').options.length === 1);
    await page.locator('#dxBackupRestore').click();
    assert.deepEqual(await page.evaluate(()=>window._backupFake.destinations),[7]);
    const favorites = await download('#favoritesBackupRead');
    assert.equal(favorites.favorites[5],0x8007); assert.equal(favorites.voices[0].slot,7);
    await page.evaluate(()=>{window._backupFake.fav[0]=2;});
    await page.locator('#favoritesBackupOpen').setInputFiles({name:'fav.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(favorites))});
    assert.match(await page.locator('#favoritesStatus').textContent(),/Backup carregado/);
    await page.locator('#favoritesScan').click();
    assert.match(await page.locator('#favoritesList option').first().textContent(),/FM Piano 1/);
    await page.locator('#favoritesSave').click();
    assert.equal(await page.evaluate(()=>window._backupFake.fav[0]),1);
    const scenes=await download('#sceneBackupRead');
    assert.equal(scenes.version,3); assert.equal(scenes.presets.length,16); assert.equal(scenes.voices[0].slot,7);
    await page.locator('#sceneBackupOpen').setInputFiles({name:'scenes.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(scenes))});
    await page.evaluate(()=>{window._backupFake.revision=12;});
    await page.locator('#librarySceneSlot').fill('9'); await page.locator('#sceneBackupRestore').click();
    const sent=await page.evaluate(()=>window._backupFake.sent);
    assert.equal(sent.length,1); assert.equal(sent[0].length,16); assert.deepEqual(sent[0].map(x=>x.slot),Array.from({length:16},(_,i)=>i));
    assert.equal(sent[0][4].data[77],12); assert.deepEqual(sent[0][4].revisions,[12,0,0]);
    assert.equal(scenes.presets[4].data[21],5); assert.equal(sent[0][4].data[21]&15,5,'effect switches survive backup and restore');
    assert.equal(sent[0][4].data[0],3,'legacy backup is converted before sending'); assert.equal(sent[0][4].data[42],120,'legacy BPM defaults safely');
    assert.deepEqual(sent[0][2].data,scenes.presets[2].data,'current BPM and drive settings survive browser backup and restore');
    assert.equal(sent[0][3].data[1],0,'empty positions are restored too');
    const stale=structuredClone(scenes); stale.presets[15].stale=true;
    await page.locator('#sceneBackupOpen').setInputFiles({name:'stale.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(stale))});
    await page.locator('#sceneBackupRestore').click();
    assert.match(await page.locator('#librarySceneStatus').textContent(),/preset 16.*desatualizada/i);
    assert.equal(await page.evaluate(()=>window._backupFake.sent.length),1,'a stale preset anywhere blocks all writes');
    await page.locator('#sceneBackupOpen').setInputFiles({name:'scenes.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(scenes))});
    await page.evaluate(()=>{window._backupFake.slots[7].packed[0]^=1;window._backupFake.fav[0]=2;});
    await page.locator('#sceneBackupRestore').click();
    assert.match(await page.locator('#librarySceneStatus').textContent(),/DX7 diferente/);
    assert.equal(await page.evaluate(()=>window._backupFake.sent.length),1);
    await page.locator('#favoritesBackupOpen').setInputFiles({name:'fav.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(favorites))});
    await page.locator('#favoritesScan').click();
    const changeCount = await page.evaluate(()=>window._backupFake.changes.length);
    await page.locator('#favoritesSave').click();
    assert.match(await page.locator('#favoritesStatus').textContent(),/difere do backup/);
    assert.equal(await page.evaluate(()=>window._backupFake.changes.length),changeCount, 'mismatched DX7 prevents favorite writes');
    await page.evaluate(()=>{
      window._backupFake.dxUnavailable=true;
      const item=window._backupFake.presets[4]; item.data[1]=30; item.data[2]=0; item.data[77]=0;
      item.crc=FMLibraryBackup.crc32(item.data);
    });
    const oldDialogCount=dialogs.length;
    const factoryOnly=await download('#sceneBackupRead');
    assert.equal(factoryOnly.presets.length,16);
    assert.deepEqual(factoryOnly.voices,[]);
    assert(factoryOnly.presets.every(p=>!p.stale));
    assert.equal(dialogs.length,oldDialogCount,'factory-only presets do not require an initialized DX7 bank');
    assert.deepEqual(errors,[]);
    console.log('Library backups: read, export, import, compare and restore using a simulated MIDI device OK');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1);});
