// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
(async () => {
  const server = spawn(process.execPath, ['tools/servidor-simulador.cjs'], {env:{...process.env, SMK_SIM_NO_BROWSER:'1', SMK_SIM_PORT:'18758'}});
  let browser;
  try {
    const url = await new Promise((resolve,reject) => {
      const timeout = setTimeout(() => reject(Error('server timeout')), 10000);
      server.stdout.on('data', data => { const m=String(data).match(/Simulador: (http:\/\/\S+)/); if(m){clearTimeout(timeout);resolve(m[1]);} });
      server.on('error', reject);
    });
    browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_PATH});
    const page = await browser.newPage({acceptDownloads:true}), errors=[];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      const input = {id:'in',name:'SMK-37 Pro',state:'connected',onmidimessage:null,addEventListener(){},removeEventListener(){}};
      const held = new Set();
      const state = window.fakeCpu = {active:false, group:0, stops:0, ons:0, offs:0};
      const output = {id:'out',name:'SMK-37 Pro',state:'connected', send(bytes) {
        const a=Array.from(bytes), p=window.FMLiveMidiProtocol;
        if(a[0]===0x90) { held.add(a[1]); state.ons++; return; }
        if(a[0]===0x80) { held.delete(a[1]); state.offs++; return; }
        const req=p.parseFrame(a); let command, body;
        if(req.command===p.CMD.CAPABILITIES) { command=p.CMD.CAPABILITIES_REPLY; body=[0x46,0x4d,0x4c,1,1,4,2,1]; }
        else if(req.command===p.CMD.DEBUG_READ) { command=p.CMD.DEBUG_REPLY; body=Array(31).fill(0); body[0]=req.body[0]; body[1]=1; body[3]=10; body[7]=held.size; body[10]=held.size; }
        else if(req.command===p.CMD.CPU_SESSION) {
          const [tx,op,value]=req.body;
          if(op===1) {state.active=true;state.group=value;}
          if(op===2) {state.active=false;state.stops++;}
          const pg=op===0?value:0;
          command=p.CMD.CPU_SESSION_REPLY; body=[tx,1,Number(state.active),state.group,pg,...Array(24).fill(0)];
          if(pg===0){body[5]=10;body[9]=100;}
          if(pg===3){body[5]=10;}
        } else throw Error('Unexpected request '+req.command);
        setTimeout(() => input.onmidimessage?.({data:p.frame(command,body)}),0);
      }};
      Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>({inputs:new Map([['in',input]]),outputs:new Map([['out',output]])})});
    });
    await page.goto(url); await page.locator('.top-midi > summary').click(); await page.locator('#libraryConnect').click();
    await page.waitForFunction(() => window.FMLiveMidiDevice.connected());
    await page.locator('#tabGuide').click(); await page.getByText('Teste de desempenho do synth', {exact:true}).click();
    await page.locator('#cpuTestStart').click();
    await page.waitForFunction(() => window.fakeCpu.ons === 10, null, {timeout:7000});
    await page.locator('#cpuTestStop').click();
    await page.waitForFunction(() => !window.fakeCpu.active && window.fakeCpu.offs === 10, null, {timeout:7000});
    await page.waitForFunction(() => !document.querySelector('#cpuTestExport').disabled);
    assert.match(await page.locator('#cpuTestResult').textContent(), /interrompido/i);
    await page.waitForFunction(() => !document.querySelector('#cpuTestStart').disabled);
    await page.locator('#cpuTestStart').click();
    await page.waitForFunction(() => document.querySelector('#cpuTestResult').textContent.includes('"concluido": true'), null, {timeout:50000});
    const report = JSON.parse(await page.locator('#cpuTestResult').textContent());
    assert.deepEqual(Object.keys(report.fases), ['repouso_inicial','dez_vozes','apos_soltar','repouso_final']);
    assert.equal(report.vozesAtingidas, 10);
    assert.ok(report.fases.apos_soltar.amostras.length >= 20);
    assert.deepEqual(await page.evaluate(() => ({active:fakeCpu.active, ons:fakeCpu.ons, offs:fakeCpu.offs})), {active:false, ons:20, offs:20});
    await page.locator('#cpuTestCompare').setInputFiles([
      {name:'a.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(report))},
      {name:'b.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(report))}
    ]);
    await page.waitForFunction(() => document.querySelector('#cpuTestResult').textContent.includes('diferencas'));
    assert.match(await page.locator('#cpuTestResult').textContent(), /dez_vozes/);
    assert.deepEqual(errors, []);
    console.log('CPU test browser: connection, cancellation, ten-voice complete run, release samples and report comparison');
  } finally { if(browser) await browser.close(); server.kill(); }
})().catch(e => {console.error(e);process.exitCode=1;});
