// SPDX-License-Identifier: GPL-3.0-only
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH, args:['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage({viewport:{width:1280,height:900}}), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(process.env.SMK_SIM_URL || 'http://127.0.0.1:8739/');
    await page.locator('#tabLibrary').click();
    await page.waitForFunction(() => document.querySelectorAll('#favoriteSourceList option').length === 349);
    assert((await page.locator('#favoriteSourceList optgroup').allTextContents()).length > 1, 'factory catalog is grouped by engine');
    await page.locator('#favoriteEngineFilter').selectOption('6');
    assert((await page.locator('#favoriteSourceList optgroup').count()) === 1);
    assert.equal(await page.locator('#favoriteSourceList optgroup').getAttribute('label'),'FM6 · fábrica');
    await page.locator('#favoriteEngineFilter').selectOption('all');
    assert.equal(await page.locator('#factoryPresetList').count(), 0);
    const data = Buffer.alloc(4096), sysex = Buffer.from([0xf0,0x43,0,9,0x20,0,...data,0,0xf7]);
    await page.locator('#libraryImportFile').setInputFiles({name:'bank.syx', mimeType:'application/octet-stream', buffer:sysex});
    await page.waitForFunction(() => document.querySelectorAll('#libraryVoiceList option').length === 32);
    assert((await page.locator('#libraryVoiceList option').nth(26).textContent()).startsWith('27/32'));
    await page.locator('#startAudio').click();
    await page.waitForFunction(() => document.querySelector('#audioStatus').classList.contains('ready'), null, {timeout:20000});
    await page.locator('#favoriteSourceList').selectOption('1');
    await page.locator('#favoriteSourceListen').click();
    assert(await page.locator('#auditionPanel').isVisible());
    await page.locator('#auditionStop').click();
    await page.evaluate(() => {
      const token = {};
      const packed = new Uint8Array(128); packed.fill(32,118);
      const slots = Array.from({length:48}, (_,i) => ({slot:i,used:i===0,name:i===0?'DX Test':'Vazio',revision:1,packed:i===0?packed:null})); slots.initialized=true;
      window._slots = slots; window._slotReads = 0;
      window._favState = Array(128).fill(0); window._favState[0] = 1; window._favoriteWrites = [];
      const favoritesCrc = () => { let c=0xffffffff; for(const p of window._favState) for(const b of [p&255,p>>>8]) { c^=b; for(let i=0;i<8;i++) c=(c>>>1)^(0xedb88320&-(c&1)); } return (c^0xffffffff)>>>0; };
      window.FMLiveMidiDevice = {
        connected:()=>true, connectionToken:()=>token, listLibrarySlots:async()=>{window._slotReads++; return slots;},
        listFavorites:async()=>({list:window._favState.map(patch=>({patch})),crc:favoritesCrc()}),
        resolveSceneVoice:async(slot)=>({slot,revision:window._badRevision ? 2 : 1}),
        changeFavorite:async(slot,op,other,patch,crc)=>{if(crc!==favoritesCrc()) throw Error('CRC divergiu'); window._favState[slot]=patch; window._favoriteWrites.push(slot);},
        sendLibraryVoice:async(voice,slot)=>{window._voiceSlot=slot; return true;},
        sendLibrarySceneLive:async(bytes,slot,report)=>{window._scene=Array.from(bytes); window._sceneSlot=slot; report('Aplicada');},
        sendLibraryScene:async(bytes,slot,report)=>{window._scene=Array.from(bytes); report('Salva');}
      };
    });
    await page.locator('#favoritesScan').click();
    await page.waitForFunction(() => document.querySelectorAll('#favoritesList option').length === 128);
    assert.equal(await page.locator('#libraryInstalledSlots option').count(),48);
    await page.locator('#libraryDeviceSlot').fill('1');
    assert.match(await page.locator('#libraryDestinationInfo').textContent(),/DX Test/);
    await page.locator('#libraryVoiceList').selectOption([{index:0},{index:1}]);
    assert.match(await page.locator('#libraryDestinationInfo').textContent(),/1 a 2/);
    await page.locator('#libraryDeviceSlot').fill('49');
    await page.locator('#libraryVoiceTransfer').click();
    assert.match(await page.locator('#libraryStatus').textContent(),/entre 1 e 48/);
    assert.equal(await page.evaluate(() => window._voiceSlot),undefined);
    await page.locator('#libraryDeviceSlot').fill('48');
    await page.locator('#libraryVoiceTransfer').click();
    assert.equal(await page.evaluate(() => window._voiceSlot),47);
    assert.match(await page.locator('#libraryDestinationInfo').textContent(),/Atualize/);
    await page.locator('.refresh-installed').first().click();
    assert.equal(await page.locator('#favoriteSourceList option').count(),350);
    await page.locator('#favoriteSourceList').selectOption('32768');
    await page.locator('#favoriteSourceListen').click();
    assert.equal(await page.locator('#auditionName').textContent(),'DX Test');
    await page.locator('#auditionStop').click();
    await page.locator('#favoritesTarget').fill('6');
    await page.locator('#favoritesSet').click();
    await page.waitForFunction(() => document.querySelector('#favoritesList').options[5].text.includes('DX Test'));
    assert.equal(await page.locator('.refresh-installed').count(),3);
    for (let i = 0; i < 3; i++) await page.locator('.refresh-installed').nth(i).click();
    assert.equal(await page.evaluate(() => window._slotReads),5);
    assert((await page.locator('#favoritesList option').nth(5).textContent()).includes('DX Test'), 'refresh retains unsaved favorites');
    assert.equal(await page.locator('.installed-status').filter({hasText:'listas dos três blocos'}).count(),3);
    await page.locator('#favoriteUp').click();
    assert((await page.locator('#favoritesList option').nth(4).textContent()).includes('DX Test'));
    await page.locator('#favoriteDown').click();
    await page.locator('#favoritesClear').click();
    assert((await page.locator('#favoritesList option').nth(5).textContent()).includes('Vazio'));
    await page.locator('#favoriteSelectionClear').click();
    await page.locator('#favoriteSourceList').selectOption('3');
    await page.locator('#favoriteSourceList').selectOption(['1','3']);
    await page.locator('#favoriteEngineFilter').selectOption('dx7');
    await page.locator('#favoriteSourceList').selectOption('32768');
    assert.match(await page.locator('#favoriteSelectionOrder').textContent(),/1\. FM Piano 3.*2\. FM Piano 1.*3\. DX7 1/);
    await page.locator('#favoritesTarget').fill('127');
    assert.match(await page.locator('#favoriteDestinationInfo').textContent(),/ultrapassa/);
    await page.locator('#favoritesSet').click();
    assert.match(await page.locator('#favoritesStatus').textContent(),/ultrapassa/);
    assert((await page.locator('#favoritesList option').nth(126).textContent()).includes('Vazio'));
    await page.locator('#favoritesTarget').fill('126');
    assert.match(await page.locator('#favoriteDestinationInfo').textContent(),/126 a 128/);
    await page.evaluate(() => {window._badRevision = true;});
    await page.locator('#favoritesSet').click();
    assert.match(await page.locator('#favoritesStatus').textContent(),/não aplicada/);
    assert((await page.locator('#favoritesList option').nth(125).textContent()).includes('Vazio'));
    await page.evaluate(() => {window._badRevision = false;});
    await page.locator('#favoritesSet').click();
    await page.waitForFunction(() => document.querySelector('#favoritesList').options[127].text.includes('DX Test'));
    assert((await page.locator('#favoritesList option').nth(125).textContent()).includes('FM Piano 3'));
    assert((await page.locator('#favoritesList option').nth(126).textContent()).includes('FM Piano 1'));
    assert((await page.locator('#favoritesList option').nth(127).textContent()).includes('DX Test'));
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#favoritesSave').click();
    await page.waitForFunction(() => document.querySelector('#favoritesStatus').textContent.includes('gravados e conferidos'));
    assert.deepEqual(await page.evaluate(() => window._favState.slice(125)), [3,1,32768]);
    assert.deepEqual(await page.evaluate(() => window._favoriteWrites), [125,126,127]);
    await page.locator('#favoriteSelectionClear').click();
    await page.locator('#favoriteEngineFilter').selectOption('all');
    await page.locator('#favoritesTarget').fill('129');
    await page.locator('#favoritesSet').click();
    assert.match(await page.locator('#favoritesStatus').textContent(),/1 a 128/);
    await page.locator('#favoritesList').selectOption('127');
    assert.equal(await page.locator('#favoritesTarget').inputValue(),'128');
    await page.locator('#favoriteSourceSearch').fill('DX Test');
    assert.equal(await page.locator('#favoriteSourceList option').count(),1);
    assert.equal(await page.locator('#performanceLayer0 option').count(),350);
    await page.locator('#performanceEngine1').selectOption('dx7');
    assert.equal(await page.locator('#performanceLayer1 option').count(),1);
    assert.equal(await page.locator('#performanceLayer1').inputValue(),'');
    await page.locator('#performanceLayer0').selectOption('1');
    await page.locator('#performanceLayer1').selectOption('32768');
    await page.locator('#performanceLayer2').selectOption('2');
    await page.locator('#librarySceneSlot').fill('17');
    await page.locator('#librarySceneLive').click();
    assert.match(await page.locator('#librarySceneStatus').textContent(),/1 e 16/);
    await page.locator('#librarySceneSlot').fill('16');
    await page.locator('#librarySceneLive').click();
    await page.waitForFunction(() => Array.isArray(window._scene));
    const scene = await page.evaluate(() => window._scene);
    assert.equal(await page.evaluate(() => window._sceneSlot),15);
    assert.equal(scene[8],1); assert.equal(scene[29],2); assert.equal(scene[50],1);
    await page.setViewportSize({width:390,height:844});
    assert((await page.evaluate(() => document.documentElement.scrollWidth-document.documentElement.clientWidth)) <= 1);
    assert.deepEqual(errors, []);
    console.log('Library: installed voices, favorites, ordering, search, three-layer performance and mobile layout OK');
  } finally { await browser.close(); }
})().catch(e => {console.error(e); process.exitCode=1;});
