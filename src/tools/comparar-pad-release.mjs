// SPDX-License-Identifier: GPL-3.0-only
// Compare two previously generated PAD experiments, including sustain audio.
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
const [dir500,dir150,out]=process.argv.slice(2);assert(dir500&&dir150&&out,"usage: node tools/comparar-pad-release.mjs <500-dir> <150-dir> <report-file>");
const report={scope:"Snapshots from two dry FM6 chord sequences and PCM16 until pedal-up; eight voices. Release builds must come from the same source. No device timing.",cases:[]};
for(const file of ["resultados.json","resultados-quarteto.json"]){
 const [a,b]=await Promise.all([dir500,dir150].map(async d=>JSON.parse(await readFile(join(d,file)))));
 assert.equal(a.notesPerChord,b.notesPerChord);
 for(const pedal of ["pedal","sem-pedal"])for(const cap of [0,2,3,6]){
  const s500=a.scenarios[pedal][cap].snapshots,s150=b.scenarios[pedal][cap].snapshots;
  const noteSnapshotsMatch=s500.map((x,i)=>JSON.stringify(x.notesByPart)===JSON.stringify(s150[i].notesByPart));
  const gatedSnapshotsMatch=s500.map((x,i)=>JSON.stringify(x.gated)===JSON.stringify(s150[i].gated));
  let pcm16MatchBeforePedalUp=null;
  if(pedal==="pedal"){
   const audioDir=a.notesPerChord===4?"audio-quarteto":"audio";
   const [w500,w150]=await Promise.all([dir500,dir150].map(d=>readFile(join(d,audioDir,`pedal-pad-${cap}.wav`))));
   const end=44+500*88*4;assert(w500.length>=end&&w150.length>=end);pcm16MatchBeforePedalUp=w500.subarray(44,end).equals(w150.subarray(44,end));
   assert(pcm16MatchBeforePedalUp,"pedal-held PCM16 differs");
  }
  report.cases.push({notesPerChord:a.notesPerChord,pedal,cap,noteSnapshotsMatch,gatedSnapshotsMatch,pcm16MatchBeforePedalUp});
 }
}
await writeFile(out,JSON.stringify(report,null,2)+"\n");console.log(`Compared ${report.cases.length} PAD scenarios: ${out}`);
