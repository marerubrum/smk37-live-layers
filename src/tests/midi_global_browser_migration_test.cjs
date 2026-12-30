// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

(async () => {
  const wasm = fs.readFileSync('build/sim-site/lgs.wasm');
  const x = (await WebAssembly.instantiate(wasm, {})).instance.exports;
  x.sim_init(44100); for (let i = 0; i < 200; i++) x.sim_render(88);
  const n = x.sim_db_size(), db = new Uint8Array(x.memory.buffer,x.sim_db_export(),n).slice(0,n-204);
  const dv = new DataView(db.buffer); dv.setUint32(4,5,true);
  let crc = 0xffffffff; for (const v of db.subarray(0,db.length-4)) { crc ^= v; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  dv.setUint32(db.length-4,(crc ^ 0xffffffff) >>> 0,true);
  const old = Buffer.from(db).toString('base64');
  const browser = await chromium.launch({ headless:true, executablePath:process.env.BROWSER_PATH, args:['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript((image) => localStorage.setItem('lgs-user-db-v1',image),old);
    await page.goto(process.env.SMK_SIM_URL || 'http://127.0.0.1:8738/');
    await page.locator('#power').click(); await page.locator('#power').waitFor({state:'hidden',timeout:20000});
    await page.waitForTimeout(1000);
    assert.equal(await page.evaluate(() => localStorage.getItem('lgs-user-db-v1')),old,'valid v5 browser image is loaded without being overwritten by defaults');
    assert.deepEqual(errors,[]);
    console.log('Browser: prior v5 local data reach the new firmware without being overwritten');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
