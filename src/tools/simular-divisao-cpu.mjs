// SPDX-License-Identifier: GPL-3.0-only
// Optimistic two-worker arithmetic model, not a hardware measurement or firmware simulation.
import assert from "node:assert/strict";
import {mkdir, writeFile} from "node:fs/promises";
import {join} from "node:path";

const output = process.argv[2];
assert(output, "usage: node tools/simular-divisao-cpu.mjs <output-directory>");
const rate = 44100, halfFrames = 256, controlFrames = 16, jobs = halfFrames / controlFrames;
const deadlineUs = halfFrames * 1e6 / rate;
// Illustrative reported render peak; it does not characterize the workload distribution.
const referenceUs = 5219;
const cases = [];
for (const parallelFraction of [0.25, 0.5, 0.75]) for (const overheadPerJobUs of [0, 10, 50, 100]) {
  const serialUs = referenceUs * (1 - parallelFraction);
  const parallelUs = referenceUs * parallelFraction;
  const optimisticComputeUs = serialUs + parallelUs / 2;
  const estimatedUs = optimisticComputeUs + jobs * overheadPerJobUs;
  const maximumOverheadToBreakEvenUs = (referenceUs - optimisticComputeUs) / jobs;
  cases.push({parallelFraction, overheadPerJobUs, jobs, optimisticComputeUs, estimatedUs,
    hypotheticalSlackUs: deadlineUs - estimatedUs, gainUs: referenceUs - estimatedUs,
    maximumOverheadToBreakEvenUs});
}
assert.equal(jobs, 16);
assert(cases.every(x => x.estimatedUs >= x.optimisticComputeUs));
for (const fraction of [0.25, 0.5, 0.75]) {
  const group = cases.filter(x => x.parallelFraction === fraction);
  assert(group.every((x, i) => !i || x.estimatedUs >= group[i - 1].estimatedUs));
}
const report = {scope: "Optimistic arithmetic sensitivity analysis only. One illustrative 5219us render peak, 256 frames at 44.1kHz and 16 imagined synchronization jobs; equal work split, perfect concurrency and no shared-memory contention. Fractions and overheads are hypothetical, not measured, and the model does not implement audio or imply device safety, MIDI behavior, CPU1 availability, or a physical result.",
  referenceUs, deadlineUs, jobs, cases};
await mkdir(output, {recursive: true});
await writeFile(join(output, "modelo-divisao-cpu.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
