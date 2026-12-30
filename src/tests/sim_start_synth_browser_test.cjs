// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH, args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => localStorage.setItem('smk-fm-live-virtual-settings-v01', JSON.stringify({ mode: 1, keyCurve: 2, padCurve: 3 })));
    await page.goto(process.env.SMK_SIM_URL || 'http://127.0.0.1:8738/');
    assert.equal(await page.locator('#virtualMode').inputValue(), '0', 'previous MIDI setting does not override synth startup');
    assert.equal(await page.locator('#keyVelocityCurve').inputValue(), '2', 'key velocity setting is retained');
    assert.equal(await page.locator('#padVelocityCurve').inputValue(), '3', 'pad velocity setting is retained');
    await page.locator('#power').click();
    await page.locator('#power').waitFor({ state: 'hidden', timeout: 20000 });
    await page.locator('#virtualMode').selectOption('1');
    assert.equal(await page.locator('#virtualMode').inputValue(), '1', 'MIDI remains selectable');
    console.log('Browser startup: synth default, saved velocity curves and MIDI selection OK');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
