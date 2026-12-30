// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
require('../web/sim/midi-protocol.js');
const p = globalThis.FMLiveMidiProtocol;
let calls = [], bad = false;
const link = {
  timeoutMs: 50, lost: false, drain() {},
  send(data) { const request = p.parseFrame(data); calls.push(request); return true; },
  async read() {
    const req = calls.at(-1), page = req.body[1] === 0 ? req.body[2] : 0;
    const values = [page + 1, 100000, 55, 3, 4, 5];
    const encoded = values.flatMap(n => [n & 127, n >> 7 & 127, n >> 14 & 127, n >> 21 & 127]);
    return p.frame(p.CMD.CPU_SESSION_REPLY, [bad ? 99 : req.body[0], 1, 0, 3, page, ...encoded]);
  }
};
(async () => {
  let tx = 0;
  const report = await p.readCpuSession(link, () => ++tx);
  assert.equal(calls.length, 5);
  assert.equal(report.blocks, 1);
  assert.equal(report.totalUs, 100000);
  assert.equal(report.groupSamples, 2);
  assert.equal(report.irqBlocks, 5);
  assert.equal(report.irqTotalUs, 100000);
  assert.equal(report.workerPeakUs, 4);
  await assert.rejects(() => p.cpuSession(link, 1, 0, 5), /inválido/);
  bad = true;
  await assert.rejects(() => p.cpuSession(link, 1, 0, 0), /incompatível/);
  console.log('CPU session protocol: five pages, decoding and invalid responses');
})().catch(e => { console.error(e); process.exitCode = 1; });
