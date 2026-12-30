// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
const net = require('node:net');
const { spawn } = require('node:child_process');
const path = require('node:path');

(async () => {
  const blockers = [];
  let child;
  try {
    for (const port of [48237, 48238]) {
      const server = net.createServer();
      await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
      blockers.push(server);
    }
    child = spawn(process.execPath, [path.join(__dirname, '../tools/servidor-simulador.cjs')], {
      env: { ...process.env, SMK_SIM_NO_BROWSER: '1', SMK_SIM_PORT: '48237' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (data) => { output += data; });
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(Error(`server did not start: ${output}`)), 5000);
      const check = setInterval(() => {
        if (output.includes('Simulador:')) { clearInterval(check); clearTimeout(deadline); resolve(); }
      }, 20);
      child.once('exit', (code) => { clearInterval(check); clearTimeout(deadline); reject(Error(`server exited: ${code}`)); });
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.match(output, /Simulador: http:\/\/127\.0\.0\.1:48239\//);
    assert.equal((output.match(/Simulador:/g) || []).length, 1, 'port retries must start only one browser');
    console.log('Simulator server: two occupied ports cause exactly one startup');
  } finally {
    if (child) child.kill();
    await Promise.all(blockers.map((server) => new Promise((resolve) => server.close(resolve))));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
