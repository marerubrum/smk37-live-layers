# LiveGomezSynth firmware (`/src`)

**Current SMK37 Live Layers source:** this file retains historical upstream material. The inherited `release/latest` and `DOCs/install-guide.md` do not describe a validated installation of the current firmware. See [publication review](../DOCs/open-source-review.md) and the [project overview](../README.md) for current status and limitations. Version 1.6.18 avoids repeated DX7-name flash reads while drawing the performance screen; the experimental build improved the owner's reported keyboard response. Version 1.6.17 adds a doubled-octave FM6 piano as factory preset 1 and moves the previous factory presets to slots 2–4. Version 1.6.16 extends rebound suppression to synth command pads. Regular builds still need physical validation.

Project overview, current status, risks and credits: [../README.md](../README.md).

Own firmware for the M-Vave SMK-37 Pro, focused on live performance. This is an **independent code base, not a fork**:
the repositories next to it (`SMKSYNTH/`, `smk37_open/`, `clipper-smk/`) are **references**. Code that was taken from them
is listed in [PROVENANCE.md](PROVENANCE.md) with its license; nothing here tracks or syncs with them.

License: GPL-3.0-only ([LICENSE](LICENSE)); third-party notices in [THIRD_PARTY.md](THIRD_PARTY.md).
Specs and task cards: [../DOCs/README.md](../DOCs/README.md).

## Performance and layer editor

The owner closed milestone **1.6.0** after the synth parameter and effects revisions and considers the synth screen, function and navigation review complete. The owner reported successful practical operation of the displayed parameters in all four effects; that does not establish validation of every save/restore or stability scenario. Audio dropouts reported on earlier builds remain for a future optimization plan with live diagnostics.

Version 1.4.8 uses CHORD to confirm preset saving and BT to cancel. Version 1.4.7 shows all three saved layers in an occupied preset destination. Version 1.4.6 adds the redesigned preset save dialog and selects the destination with K1. Version 1.4.5 replaces EDIT with a single selected-layer editor and removes keyboard-range restrictions. Version 1.4.3 adds the MIDI-style battery indicator to the performance header. Version 1.4.2 adds arrow selection of the active performance layer without changing its sound; the catalog keeps its category navigation. Version 1.4.1 implemented the S02 performance screen, full-list favorite navigation, PARA access to EDIT and the normal ten-voice limit in diagnostics. Version 1.4.0 introduced the unified preset bank described below.

The owner considers MIDI mode, the simulator, and patch import satisfactory. Physical SMK tests confirmed MIDI and USB audio return with Audio Evolution, pad CC and colors, catalog selection, performance and preset backup recovery on earlier builds. Long-duration stability remains separate work. See [../README.md](../README.md) and [../../Resultados_Praticos.md](../../Resultados_Praticos.md).

Version 1.6.14 improves physical encoder transition detection and suppresses duplicate effect-pad navigation. The owner approved the experimental encoder response, stable values and audio load; the regular build still needs device validation. Version 1.6.13 optimizes circular chorus reads while preserving stereo and Hermite interpolation. A short hardware comparison of the experimental build showed lower effects-group time with ten voices and active chorus; the owner approved its sound and transitions. The final build still requires hardware validation. Version 1.6.12 skips per-sample send calculations for layers whose four effect sends are zero, retaining the original mixer path when any send is active. A short hardware comparison of the experimental build measured lower mixer-group time with ten voices and two layers; the owner reported no audible problems. The final build still requires validation on the instrument. Version 1.6.11 arranges MIDI GLOBAL in six matching panels, adds stereo/mono USB playback, automatic MIDI output gain and a linked sample-peak limiter, and smooths USB playback underflow and recovery without extra buffering. SEQ REC opens MIDI audio diagnostics. The owner approved the gain in a long practical session and reported no clicks during two simulated USB failures on the preceding experimental builds; this release and its revised screen still require hardware validation. In 1.6.10, a MIDI GLOBAL save that cannot proceed for two seconds returns to the editable screen with a not-saved indication; the draft can be retried or cancelled. The existing protection against flash writes during active USB audio remains in force. Version 1.6.9 reduces PAD filter processing when its input is silent and its internal state is stationary, preserving constant residual output. Short hardware tests measured lower idle cost; mixed FM6 and SYN playback has shown audio deadline overruns on both the previous stable and experimental firmware, and a restart remains unexplained. Version 1.6.8 shares a velocity floor of 22 across physical keys in MIDI and synth modes and MIDI note pads, and forwards queued MIDI events during LCD transfers. Hardware tests of the instrumented experimental build showed reduced internal queue latency, successful reconnection and normal USB audio during a short listening test; the final build still needs physical validation and longer use. Optional profiling sessions and automated ten-voice tests are available in the simulator guide; they have been used on hardware with the scenario and instrumentation limits recorded in the workspace CPU review. Synth theme switching was removed; graphical screens retain their designs and text screens use the default appearance. The diagnostic header shows the firmware version; its screen's CPU2 block counter runs only while that screen is open and resets on exit. The SMK and simulator share one bank of 16 presets, including layer settings, effect parameters and switches, global BPM, master volume and DX7 voice revisions. The simulator reads and restores the complete bank using version 3 backup files and accepts earlier unified preset records; older records default previously unsaved BPM and drive values. Older compact PC presets are not migrated; DX7 voices, favorites and MIDI settings remain in their respective stores. Version 1.3.7 prevents a pending knob movement from replacing a just-confirmed catalog timbre with a performance favorite; previous 1.3.x catalog and sound-level updates remain included.

The 1.3.0 local build passed the protected-file, flash-write and memory-budget checks and the targeted simulator, MIDI, library and mock-installer tests. In 1.3.1, `catalog_health.mjs` passes its peak and level checks on the 16-voice diagnostic simulator: the four adjusted patches reach -7.0, -7.1, -6.9 and -7.0 dBFS respectively in the test's velocity-100 single-note measurement. All 349 render hashes still differ from the older golden file; the cause has not been established and that reference was not replaced. At velocity 127 in a separate two-channel isolated test, two adjusted patches reached -5.5 dBFS; no single-note test establishes polyphonic headroom.

## Earlier development snapshot 1.0.32

The following notes describe historical development and tests, not the current release status.

The source includes PAD lowest-note preference and flexible layer balancing within a ten-voice normal allocation limit and a three-voice PAD limit in performance mode, half-rate interpolated reverb accepted in one listening comparison, lower-overhead multicore dispatch, detailed read-only CPU2 timing, MIDI controller fixes, a 16-voice diagnostic pool, read-only MIDI diagnostics, a 150 ms performance release with a 30 ms final fade, fixed-frequency FM operator caching, and automatic CPU1 work for analog and FM6 voices. The release limit does not apply to held or pedal-sustained notes. CPU1 works on private state; a detected worker fault discards its result and CPU0 retries, with no user-selectable single-core mode. On the physical 1.0.22 build, three keys with two FM layers exceeded the audio deadline despite CPU2 remaining active. On 1.0.23, four keys with two FM layers completed the short physical test without new overruns; the fifth overloaded the device. On 1.0.24, four keys measured 5,043 microseconds and the fifth produced one new overrun. On 1.0.25, assigning more FM work to CPU2 increased waiting and caused overruns at four keys. Version 1.0.27 starts with the 1.0.24 distribution and adds temporary diagnostic-only MIDI selection of three precompiled FM split strategies. The selector worked on the physical SMK; short FM-only trials favored the quarter split. The owner accepted the half-rate reverb on the instrument, and a short five-key, two-layer test stayed within the deadline; broader stability and sound validation remain pending. The Pro test package passed its local flash/provenance and memory-budget checks; listening, load, sustain, MIDI and multicore tests on the instrument remain pending. `release/latest` is not this snapshot. The formal release gates are not all green: legacy UI scenarios fail on the previous build too, and the catalog health check has reported peaks above -6 dBFS; resolve the gates before publishing.

For a manual test, first place the built package at `build/livegomezsynth-<VERSION>-smk37.fwsc`, using the version in `VERSION`, then run `node tools/servidor-instalador-teste.cjs` from `src/` and open `http://127.0.0.1:8749/` in desktop Chrome or Edge. The server checks the package structure, identity and SHA-256 before serving it; keep the terminal open. Read `../DOCs/install-guide.md` and retain the existing firmware package and backups before updating. In the audio diagnostic screen, `CPU2 pronto` indicates the worker started and `blocos` counts dispatched work; `CPU2 indisponivel` means it is not available. Measure the peak audio time and overruns with the same patches, layers and effects used previously. This is a test build, not a published release. `Ctrl+C` stops the local server.

On Windows, build the simulator with `powershell -ExecutionPolicy Bypass -File web/sim/build.ps1 -Voices 16 -DebugVoicePool`, then run `node tools/servidor-simulador.cjs`. The server saves user-started diagnostic captures outside this repository in `documentos_de_implementacao/diagnosticos_smk`.

## Layout

```
firmware/   app + update loader + HAL (hal/ and loader/ are imported verbatim, see PROVENANCE.md)
tools/      lgs_build.py (our build entry), build.py + fm1pkg_make.py + lz4blk.py (imported build steps), get_toolchain.sh
tests/      run_tests.sh (all gates), ui_scenarios.mjs, engines_test.mjs, store_test.mjs, store_ab_test.c, screens_dump.mjs, flash_safety_test.sh; run_host.sh + host.c (fake FM-1, Docker on macOS)
web/sim/    browser simulator (sh web/sim/build.sh; python3 -m http.server -d build/sim-site 8737; open /index.html?autostart)
```

Application: `firmware/src/lgs_app.c` includes the OberVave voice core, the Clipper engine adapter and the LiveGomezSynth model and
UI (`lgs_model.h`, `lgs_ui.h`, `lgs_store.h`, `lgs_midi.h`). There is no step sequencer; the old monolith is gone.
Catalog: `catalog/catalog.json` -> `tools/gen_catalog.py` -> `firmware/src/lgs_catalog_data.h`.

## Build (macOS or Linux)

Prerequisites (one-time, details in `DOCs/notes/T0.1-build-notes.md`):

```sh
sh tools/get_toolchain.sh                       # JieLi toolchain -> ~/.jieli/toolchain
git clone --depth 1 --branch AC79NN_SDK_V1.2.1_2023-12-13 https://gitee.com/Jieli-Tech/fw-AC79_AIoT_SDK ~/fw-AC79_AIoT_SDK
python3 -m venv ~/.lgs-venv && ~/.lgs-venv/bin/pip install Pillow
# macOS: Docker (Colima) must be running; the toolchain is x86-64
```

```sh
export JIELI_TOOLCHAIN=$HOME/.jieli/toolchain AC79_SDK=$HOME/fw-AC79_AIoT_SDK
~/.lgs-venv/bin/python tools/lgs_build.py                 # build/livegomezsynth-0.1-dev-smk37.fwsc
python3 tools/check_provenance.py                         # hal/ and loader/ must still match the imported files
sh tests/flash_safety_test.sh                             # flash-safety gates (also run by lgs_build.py: provenance + write sites)
```

Release: `python3 tools/package_release.py --build` checks names, levels and the installer, then writes `release/<version>/` and
`release/latest/` (package, manifest, SHA256SUMS, notes, install guide, and `site/`: simulator at `/`, installer at `/install/`).
Catalog tools: `node tests/catalog_health.mjs [--trim|--update]` (level match, golden renders), `python3 tools/name_review.py`.

Safety: **do not install on a device before the checklist in `DOCs/06-storage-and-safety.md` (backup first, P-01).**
Test suites include `sh tests/run_tests.sh` (add `--quick` to skip the package build); the simulator is described in `web/sim/README.md`. Hardware test results and remaining limits are recorded in the current milestone section above.
