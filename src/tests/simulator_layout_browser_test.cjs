// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH, args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(process.env.SMK_SIM_URL || 'http://127.0.0.1:8738/');
    assert.equal(await page.locator('#simulatorView .info > .box').count(), 3);
    const boxes = await page.locator('#simulatorView .info > .box').evaluateAll((elements) => elements.map((el) => ({ cls: el.className, ...el.getBoundingClientRect().toJSON() })));
    assert.ok(boxes[0].cls.includes('zoom') && boxes[1].cls.includes('connection-box') && boxes[2].cls.includes('quick-guide'));
    assert.ok(boxes[0].x < boxes[1].x && boxes[1].x < boxes[2].x, 'desktop panels are left-to-right');
    assert.ok((await page.locator('#screenBig').boundingBox()).width > 300, 'zoom is larger than 240 px');
    assert.equal(await page.locator('#simulatorView .performance-box, #simulatorView .chord').count(), 0);
    assert.equal(await page.getByText('TOQUE AQUI', { exact: true }).count(), 0);
    await page.screenshot({ path: 'build/shots/simulator-layout.png', fullPage: true });
    await page.locator('#power').click();
    await page.locator('#power').waitFor({ state: 'hidden', timeout: 20000 });
    await page.locator('#tabLibrary').click();
    assert.equal(await page.locator('#performanceLayer0').isVisible(), true, 'performance controls remain accessible');
    await page.locator('#tabSimulator').click();
    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await page.locator('#simulatorView .info > .box').evaluateAll((elements) => elements.map((el) => el.getBoundingClientRect().toJSON()));
    assert.ok(mobile[0].y < mobile[1].y && mobile[1].y < mobile[2].y, 'mobile panels stack in the same order');
    await page.screenshot({ path: 'build/shots/simulator-layout-mobile.png', fullPage: true });
    assert.deepEqual(errors, []);
    console.log('Simulator browser: layout, enlarged display, mobile stacking, audio and library performance OK');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
