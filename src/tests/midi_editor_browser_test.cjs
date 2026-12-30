// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

(async () => {
  const server = spawn(process.execPath, ['tools/servidor-simulador.cjs'], { env: { ...process.env, SMK_SIM_NO_BROWSER: '1', SMK_SIM_PORT: '18738' } });
  let browser;
  try {
    const url = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Simulator server timeout')), 10000);
      server.stdout.on('data', (data) => { const m = String(data).match(/Simulador: (http:\/\/\S+)/); if (m) { clearTimeout(timeout); resolve(m[1]); } });
      server.on('error', reject);
      server.on('exit', (code) => reject(Error(`Simulator server exited: ${code}`)));
    });
    browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH, args: ['--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url);
    await page.locator('#tabMidi').click();
    assert.equal(await page.locator('#midiDeviceConnect').isVisible(), true);
    assert.equal(await page.locator('#midiView details[open]').count(), 0);
    assert.equal(await page.locator('#midiView #midiDebugCapture').count(), 0);
    await page.locator('#midiView summary').filter({ hasText: 'Pads ·' }).click();
    await page.locator('[data-midi-path="pad.assignments.0.number"]').fill('45');
    await page.locator('[data-midi-path="pad.assignments.0.number"]').dispatchEvent('change');
    await page.locator('[data-midi-path="pad.colors.0"]').fill('#ff8844');
    await page.locator('[data-midi-path="pad.colors.0"]').dispatchEvent('change');
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#midiProfileExport').click();
    const download = await downloadPromise;
    const chunks = []; for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const backup = Buffer.concat(chunks);
    const data = JSON.parse(backup);
    assert.equal(data.state.profiles[0].pad.assignments[0].number, 45);
    assert.equal(data.state.profiles[0].pad.colors[0], '#ff8844');
    await page.locator('[data-midi-path="pad.assignments.0.number"]').fill('50');
    await page.locator('[data-midi-path="pad.assignments.0.number"]').blur();
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('#midiProfileImport').setInputFiles({ name: 'perfis.json', mimeType: 'application/json', buffer: backup });
    await page.waitForFunction(() => document.querySelector('#midiProfileStatus').textContent.includes('restaurados'));
    assert.equal(await page.locator('[data-midi-path="pad.assignments.0.number"]').inputValue(), '45');
    await page.reload(); await page.locator('#tabMidi').click();
    assert.equal(await page.evaluate(() => FMLiveMidiEditor.getProfile().pad.colors[0]), '#ff8844');
    assert.equal(await page.evaluate(() => FMLiveMidiEditor.getProfile().pad.assignments[0].number), 45);
    await page.locator('#startAudio').click();
    await page.waitForFunction(() => document.querySelector('#startAudio').hidden, null, { timeout: 20000 });
    await page.locator('#midiProfileSimulate').click();
    assert.match(await page.locator('#midiProfileStatus').textContent(), /instrumento virtual/);
    assert.equal(await page.locator('#pads .pad').first().evaluate((el) => el.style.borderColor), 'rgb(255, 136, 68)');
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('#midiProfileImport').setInputFiles({ name: 'invalido.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"smk-fm-live-midi-profiles","version":1,"state":{}}') });
    await page.waitForFunction(() => document.querySelector('#midiProfileStatus').textContent.includes('inválido'));
    assert.equal(await page.evaluate(() => FMLiveMidiEditor.getProfile().pad.assignments[0].number), 45);
    await page.screenshot({ path: 'build/shots/midi-editor-v12.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `mobile horizontal overflow: ${overflow}`);
    assert.deepEqual(errors, []);
    console.log('MIDI editor browser: collapsible sections, connection, export/import and mobile OK');
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
