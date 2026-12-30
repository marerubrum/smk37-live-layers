// SPDX-License-Identifier: GPL-3.0-only
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_PATH});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}}), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(process.env.SMK_SIM_URL || 'http://127.0.0.1:8738/');
    await page.locator('#tabLibrary').click();
    await page.locator('.top-midi > summary').click();
    assert(await page.locator('#libraryConnect').isVisible());
    assert.equal(await page.locator('#favoritesEditor').isVisible(), false);
    assert.equal(await page.locator('#libraryImportFile').isVisible(), true);
    await page.waitForFunction(() => document.querySelectorAll('#favoriteSourceList option').length === 349);
    await page.evaluate(() => {
      const a=Object.assign(new EventTarget(),{id:'in1',name:'SMK-37 Pro Midi'}), b={id:'in2',name:'Other'}, c={id:'out1',name:'SMK-37 Pro Midi'};
      window._testInput=a; window._testMidi=[]; window.addEventListener('smk-midi-input',(e)=>window._testMidi.push(e.detail));
      Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:()=>new Promise(resolve=>{window._allowMidi=()=>resolve({inputs:new Map([[a.id,a],[b.id,b]]),outputs:new Map([[c.id,c]])});})});
      FMLiveMidiProtocol.MidiConfigLink = class { constructor(input,output){this.input=input;this.output=output;this.lost=false;} close(){this.lost=true;} };
      FMLiveMidiProtocol.requestCapabilities = async () => { await new Promise(resolve => {window._finishConnect=resolve;}); return {profiles:4,profileSchema:1}; };
      FMLiveMidiProtocol.supportedCaps = () => true;
    });
    await page.locator('#libraryConnect').click();
    await page.waitForFunction(() => typeof window._allowMidi === 'function');
    assert.equal(await page.locator('#topMidiState').textContent(),'conectando…');
    assert(await page.locator('#libraryConnect').isDisabled(),'connection is locked while permission is pending');
    await page.evaluate(() => window._allowMidi());
    await page.waitForFunction(() => typeof window._finishConnect === 'function');
    assert.equal(await page.locator('#topMidiState').textContent(),'conectando…');
    assert.equal(await page.locator('#libraryConnect').textContent(),'Conectando…');
    assert(await page.locator('#libraryConnect').isDisabled());
    assert.equal(await page.evaluate(() => FMLiveMidiDevice.connected()),false,'the link is not connected until the firmware replies');
    await page.evaluate(() => window._finishConnect());
    await page.waitForFunction(() => document.querySelector('#libraryConnectionStatus').textContent.startsWith('Conectado.'));
    assert.equal(await page.locator('.top-midi').evaluate(el=>el.open),false,'connection panel closes only after success');
    assert.equal(await page.locator('#topMidiState').textContent(),'conectado');
    assert.equal(await page.locator('.top-midi').getAttribute('data-state'),'connected');
    assert.equal(await page.locator('#midiDeviceInput').inputValue(),'in1');
    assert.equal(await page.locator('#libraryMidiInput').inputValue(),'in1');
    await page.evaluate(() => { const event=new Event('midimessage'); event.data=new Uint8Array([0x90,60,100]); window._testInput.dispatchEvent(event); });
    assert.deepEqual(await page.evaluate(() => window._testMidi),[[144,60,100]],'connected SMK notes reach the simulator');
    await page.locator('.top-midi > summary').click();
    await page.locator('.library-ports summary').click();
    await page.locator('#libraryMidiInput').selectOption('in2');
    assert.equal(await page.locator('#midiDeviceInput').inputValue(),'in2');
    assert.match(await page.locator('#libraryConnectionStatus').textContent(),/Portas alteradas/);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.top-midi').evaluate(el=>el.open),false,'Escape closes the panel');
    for (const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:844});
      for (const tab of ['#tabSimulator','#tabLibrary','#tabMidi','#tabGuide']) {
        await page.locator(tab).click();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(overflow <= 1, `${tab} at ${width}px overflows horizontally by ${overflow}px`);
      }
      await page.locator('.top-midi > summary').click();
      const rect = await page.locator('.top-midi-panel').boundingBox();
      assert(rect.x >= 0 && rect.x + rect.width <= width + 1, `Connection panel is outside the viewport at ${width}px`);
      await page.locator('h1').click();
      assert.equal(await page.locator('.top-midi').evaluate(el=>el.open),false,'click outside closes the panel');
    }
    assert.deepEqual(errors,[]);
    const manual = await browser.newPage();
    await manual.goto(process.env.SMK_SIM_URL || 'http://127.0.0.1:8738/');
    await manual.locator('#tabLibrary').click();
    await manual.locator('.top-midi > summary').click();
    await manual.evaluate(() => {
      const a={id:'manual-in',name:'USB input'}, b={id:'manual-out',name:'USB output'};
      Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({inputs:new Map([[a.id,a]]),outputs:new Map([[b.id,b]])})});
    });
    await manual.locator('#libraryConnect').click();
    assert.equal(await manual.locator('.top-midi').evaluate((el) => el.open),true,'manual selection stays visible');
    assert.equal(await manual.locator('.library-ports').evaluate((el) => el.open),true,'manual port selector opens when auto-selection fails');
    assert.match(await manual.locator('#libraryConnectionStatus').textContent(),/Escolha a entrada e a saída/);
    assert.equal(await manual.locator('#topMidiState').textContent(),'desconectado');
    assert(await manual.locator('#libraryConnect').isEnabled());
    const failure = await browser.newPage();
    await failure.goto(process.env.SMK_SIM_URL || 'http://127.0.0.1:8738/');
    await failure.evaluate(() => {
      const input = {id:'in',name:'SMK-37 Pro Midi'}, output = {id:'out',name:'SMK-37 Pro Midi'};
      Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({inputs:new Map([[input.id,input]]),outputs:new Map([[output.id,output]])})});
      FMLiveMidiProtocol.MidiConfigLink = class { constructor(){this.lost=false;} close(){this.lost=true;} };
      FMLiveMidiProtocol.requestCapabilities = async () => { throw Error('sem resposta'); };
    });
    await failure.locator('.top-midi > summary').click();
    await failure.locator('#libraryConnect').click();
    await failure.waitForFunction(() => document.querySelector('#libraryConnectionStatus').textContent.includes('sem resposta'));
    assert.equal(await failure.locator('.top-midi').evaluate(el=>el.open),true,'connection errors stay visible');
    assert.equal(await failure.locator('#topMidiState').textContent(),'desconectado');
    assert.equal(await failure.evaluate(() => FMLiveMidiDevice.connected()),false);
    console.log('Library layout: connection shared, port selection, collapsed sections and mobile width OK');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode=1; });
