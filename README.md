# SMK37 Live Layers

**SMK37 Live Layers** is an independent firmware and browser-simulator project for the M-VAVE SMK-37 Pro, focused on live performance and MIDI control. Previously developed as FM-Live, it builds on LiveGomezSynth, SMKSYNTH and other credited work; it is not made or endorsed by M-VAVE. The Elite has not been validated for this project.

The keyboard can be used as a standalone three-layer synthesizer or as a MIDI controller with USB audio playback. The simulator runs the firmware's synthesis and interface code in a browser, and includes MIDI configuration, a DX7 voice library, favorites, performances and backups. Browser simulation does not reproduce every hardware or USB-audio behavior.

**Português:** consulte o [manual do usuário](MANUAL_DO_USUARIO.md) para controles, navegação, efeitos, biblioteca e backups.

The current development source is **1.6.18**. The published firmware is available in [releases](https://github.com/marerubrum/smk37-live-layers/releases); a first-install procedure has not been validated. See [the project review](DOCs/open-source-review.md) for provenance and testing limitations. Some older development checkouts contain an inherited **0.1.14** package; it is not this version.

## Provenance and license

SMK37 Live Layers contains code derived from the GPL-3.0-only LiveGomezSynth/SMKSYNTH source and other acknowledged components. Original copyright and SPDX notices are retained. Review [`src/PROVENANCE.md`](src/PROVENANCE.md), [`src/LICENSE`](src/LICENSE), and [`src/THIRD_PARTY.md`](src/THIRD_PARTY.md) for lineage and notices. Some build paths and internal identifiers still use earlier names; the `LIVEGMZ` family and device identity are retained for compatibility.

## Current status

- Current milestone: `1.6.0`; current development version: `1.6.18`. Version 1.6.18 caches imported DX7 names on the performance screen to avoid repeated flash reads; the owner reported improved response with the experimental build. Version 1.6.17 adds a doubled-octave FM6 piano as factory preset 1 and shifts the three earlier factory presets to slots 2–4. Version 1.6.16 extends synth command-pad rebound suppression. Regular builds still need physical validation. The synth interface review is complete, and CPU optimization is in progress. Some detailed measurements remain in the private development workspace and are not included here.
- MIDI mode supports Bass Down, stereo or summed mono USB audio, automatic output gain, a linked peak limiter and underflow smoothing. The owner accepted the experimental behavior in practical use; the final regular packages have not themselves been validated on the instrument.
- The owner confirmed physical MIDI and USB audio with Audio Evolution, pad CC and colors, catalog selection, performance and preset backup recovery, and the displayed parameters of all four synth effects. These reports do not validate every backup scenario or long-duration stability.
- Mixed FM6 and SYN audio deadline overruns occurred during both stable and experimental testing; a restart remains unexplained. The C05 experimental test showed lower mixer-group time with two layers and zero sends, and the owner reported no audible issue. This does not establish stability under every load.
- Encoder scanning accepts valid fast transitions without the rejected UI acceleration; FX navigation pads suppress brief repeated triggers. Presets, favorites and DX7 voices can be backed up through the simulator library; preset backups include BPM, drive and effect switches.
- The project tree is copied from the implementation repository only. Workspace backups, flasher packages, SDK/toolchain folders, and other files outside that repository are not included.

## Layout

- [`DOCs/`](DOCs/) — design, safety notes, and technical documentation, including historical upstream material that may describe older behavior.
- [`src/`](src/) — firmware, browser simulator, tests, and release tooling.

The Windows simulator build is documented in [`src/web/sim/README.md`](src/web/sim/README.md); set the `ZIG` and `WASM_OPT` environment variables to the tools on your machine. Firmware compilation requires the JieLi toolchain and AC79 SDK described in [`src/README.md`](src/README.md); those development dependencies are kept outside this source repository. The simulator can be used without connecting or writing to a keyboard.

Before any installation, read the [installation and recovery preparation](DOCs/install-safety.md) and preserve a verified full device backup including calibration. The inherited [installation guide](DOCs/install-guide.md) describes an older upstream release and is not a validated installation procedure for the current firmware. Compatibility, migration and recovery must be checked for the exact device and package.

See [contribution guidance](CONTRIBUTING.md) for testing and reporting issues. Firmware defects can cause data loss or an unresponsive device; hardware results and simulator results are different evidence.
