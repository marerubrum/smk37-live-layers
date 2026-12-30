// SPDX-License-Identifier: GPL-3.0-only
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_PATH, args:['--autoplay-policy=no-user-gesture-required']});
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => {
      const Original = window.AudioWorkletNode; window._workletMessages = [];
      window.AudioWorkletNode = class extends Original {
        constructor(...args) { super(...args); const log=[]; window._workletMessages.push(log); const send=this.port.postMessage.bind(this.port); this.port.postMessage=(m,...rest)=>{log.push(m); return send(m,...rest);}; }
      };
    });
    await page.goto(process.env.SMK_SIM_URL || 'http://127.0.0.1:8738/');
    await page.locator('#startAudio').click(); await page.locator('#startAudio').waitFor({state:'hidden',timeout:20000});
    await page.locator('#tabLibrary').click();
    await page.waitForFunction(() => document.querySelectorAll('#factoryPresetList option').length === 349);
    const before=await page.evaluate(()=>localStorage.getItem('smk-fm-live-layers-v02'));
    await page.locator('#factoryPresetList').selectOption('30'); await page.locator('#factoryPresetLoad').click();
    assert(await page.locator('#auditionPanel').isVisible());
    assert.equal(await page.locator('#factoryTarget').count(),0); assert.equal(await page.locator('#libraryTarget').count(),0);
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('smk-midi-input',{detail:[144,60,100]})));
    await page.locator('#auditionKeys button').first().click();
    const messages=await page.evaluate(()=>window._workletMessages);
    assert.equal(messages.length,2,'audition uses an independent worklet');
    assert(messages[1].some((m)=>m.t==='previewPatch' && m.patch===30));
    assert(messages[1].some((m)=>m.t==='midi' && m.d[0]===144 && m.d[1]===60));
    assert.equal(await page.evaluate(()=>localStorage.getItem('smk-fm-live-layers-v02')),before,'audition must not modify saved performance');
    await page.locator('#tabSimulator').click(); assert.equal(await page.locator('#auditionPanel').isVisible(),false);
    console.log('Library preview: one isolated sound, shared MIDI input, on-screen keys and performance preserved');
  } finally { await browser.close(); }
})().catch((e)=>{console.error(e);process.exitCode=1;});
