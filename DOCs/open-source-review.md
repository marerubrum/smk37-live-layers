# Open-source publication review

Status: source publication review. This is an inventory and evidence trail, not a legal opinion or proof that all third-party rights are cleared. Published firmware packages are available in the repository's releases.

## Project and source

- SMK37 Live Layers, previously called FM-Live, is based on LiveGomezSynth and SMKSYNTH, with further inherited components. Existing notices identify the firmware as GPL-3.0-only. Retain original authors, license text, applicable notices and modification information. See [provenance](../src/PROVENANCE.md), [third-party notices](../src/THIRD_PARTY.md), and [license](../LICENSE).
- The app includes the Apache-2.0 MSFA core; [its license text](../src/LICENSES/Apache-2.0-msfa.txt) is included. Check all actual compiled components and generated data against upstream notices; the existing list is not a completed audit.
- 128 FM6 voices are generated into `firmware/gen/lgs_fm6_dx.h` from M-VAVE's `factory_dx7.inc`. All 16,384 voice bytes match the [M-VAVE file](https://github.com/m-vave/smk37_open/blob/main/app/factory_dx7.inc), blob `f0e03405fee4bef03e2d9b84972bf4ea9b681680`. [M-VAVE's notice](https://github.com/m-vave/smk37_open/blob/main/THIRD_PARTY.md#factory-dx7-voice-resource) traces them to a recovery resource and describes modifications and the notice it retained. This verifies immediate data provenance, not earlier origin or underlying rights. Review the complete applicable notice and distribution terms; do not assert that earlier origin is cleared.
- `firmware/gen/lgs_samples.h` and its generator are byte-identical to the files in LiveGomezSynth tree `5940d5c3061dd06bd23bdcf7e9a7b633f6ff1691`. The [Clipper SMK attribution](../src/LICENSES/Clipper-samples-ATTRIBUTION.txt) has been included from tree `42cb76ed6a4942ce3b471cd6cb0801dfa3b3e817` (attribution blob `e31357650ce572c24dcdd3cbe3c3781d4244d9ab`), naming sources for PIANO, HORNS, STRGS and FLUTE. The exact Clipper input revision used by the inherited generator is not established; verify it and the synthesized sets before treating the audit as complete.
- The UI uses `firmware/gen/felucca_font.h`. Terminus input and its OFL notice were retrieved from the same Clipper SMK tree; a GPL-3.0-only [font generator](../src/tools/gen_font.py) from tastywaves tree `12d3499d056ae4c93908783748ca3ddb5d4d61fc` reproduces all eight font data/offset/advance/width arrays exactly from that input. Header formatting differs and the original generator's identity remains unknown. Reproduction: `python3 tools/gen_font.py build/font-audit.h --small assets/fonts/ter-u16n.bdf --large assets/fonts/ter-u16n.bdf:sx=2,sy=2` from `src/`. Preserve [font license and copyright](../src/LICENSES/Terminus-LICENSE.txt).
- Review embedded images, other generated tables, installer code and all other bundled data separately. The upstream projects contain assets under different terms; a source license alone does not establish rights to every asset.

## Build and package

- Device builds read `uboot.boot`, `cfg_tool.bin` and `cfg/eq_cfg_hw.bin` from a separate JieLi AC79 SDK. Their local SHA-256 values matched the references in `src/tools/build.py`; `fm1pkg_make.py` incorporates those files in the package. The project documents them as Apache-2.0 and the pi32v2 toolchain as vendor-supplied. This verifies local inputs against the build references, not the provenance or notices of every component of a future distributed package. Verify the SDK revision and corresponding-source obligations, and preserve applicable notices.
- The separate M-VAVE SMK37 OPEN application has its own SDK linking exception and separately licensed binary SDK. Do not assume that exception applies to SMK37 Live Layers. Identify actual build inputs rather than importing another project's permissions by analogy.
- An inherited LiveGomezSynth 0.1.14 release snapshot and the automatic Pages and GitHub Release workflows that targeted it were excluded from this public source copy. That snapshot is not the current source build.
- Version 1.7.0 packages the current milestone. The owner validated the pad protection and DX7 response changes on experimental builds, not the final 1.7.0 package. Long-duration stability and first installation remain unverified. Existing old test failures and golden references require separate review; see [test plan](08-test-plan.md).

## Safety and documentation

- Only SMK-37 Pro is supported by evidence from this project. The inherited [installation guide](install-guide.md) is historical, not validated for the current package. A new [preparation guide](install-safety.md) separates known facts from unverified procedures. Before distribution, document and verify exact first-install and update prerequisites, device identity, memory compatibility, backup, interrupted transfer and recovery for the actual package. A simulator identity record is not a complete flash or calibration backup.
- Some legacy development documents describe older source and behavior. Check user-facing links and instructions against current code. The current simulator guide is [here](../src/web/sim/README.md); standalone build dependencies still need verification on a clean computer.
- Record the exact source revision used to build each distributed binary.

## Privacy and publication

- Review every file and any intended branches and tags before publication, including author metadata, local paths and binary artifacts. The separate public copy must not inherit the private development repository's history or author metadata. Do not rewrite the private history.
- A targeted scan of patches in all local refs found no matches for selected private-key headers, GitHub tokens, AWS access keys or credential assignments. This was not a complete scan of every blob, binary, ignored file or sensitive-data pattern and cannot establish that the history is clean. Existing forks, caches and clones can preserve published history.
- The owner prefers a separate public repository. Prepare it from reviewed files without the existing private history or stale release snapshot, while preserving upstream attribution and required notices. Review the exact contents, destination and visibility before publication; the private development repository remains intact.
- A separate local candidate was assembled from the working tree, excluding the private Git history, inherited release snapshot, obsolete agent instructions and an uncredited historical simulator image. Selected patterns for personal identifiers, local user paths, keys and tokens had no matches in that candidate's text files; this is not an exhaustive privacy or rights audit. The standalone candidate built its simulator with explicitly supplied local Zig and Binaryen paths, and targeted MIDI and FX tests passed. Its generated `build/` is local and ignored, not intended for publication.

## Project name

- Historical names include `SMK FM-Live Pro`, `SMK FM Live`, and `FM-Live`; internal identity `LIVEGMZ` and package/build names come from the predecessor and must not be changed casually because compatibility may depend on them.
- The project owner selected the name **SMK37 Live Layers** for the public repository. Firmware identifiers and historical names remain unchanged for compatibility and attribution.
