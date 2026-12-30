# 08 - Test Plan

## Current milestone — 1.7.0

The owner reported successful physical use of the experimental synth-pad protection and DX7 display-name cache. The DX7 latency comparison reached ten active voices without recorded audio overruns; it did not directly measure key latency or establish long-duration stability. Targeted simulator tests cover pad rebound, DX7 cache invalidation, factory presets, catalog navigation, layer controls, storage and preset codec. The final 1.7.0 package still requires physical validation. An older performance voice-allocation test still depends on removed key-range behavior; the catalog golden baseline mentioned below also remains unresolved.

## Current firmware checks — 1.6.14

The experimental encoder build passed synthetic slow/fast quadrature, bounce, reversal and invalid-transition tests. The owner reported satisfactory physical encoder response, stable values and normal audio load; the pad-only experiment was also approved in physical use. The final regular package requires its own device validation and long-duration testing.

## Previous firmware checks — 1.6.13

The regular 1.6.13 build passed provenance, flash-write, register and memory gates. Chorus audio, effect-gate, navigation and effect-control simulator tests passed; 616,000 samples per channel matched the C06 experimental build in the tested scenarios, including varied chorus settings. The owner approved the experimental sound and transitions. Physical measurements and listening refer to the experiment, not the final 1.6.13 package; long-duration stability remains open.

## Previous firmware checks — 1.6.12

The regular 1.6.12 build passed provenance, flash-write, register and memory gates. Layer, layer-control, PAD-filter and effect-gate simulator tests passed; 616,000 samples per channel matched the C05 experimental build in the tested scenarios. The owner reported satisfactory sound on that experimental build. Physical measurements and listening refer to the experiment, not the final 1.6.12 package; long-duration stability and paired measurements with active sends remain open. See the workspace CPU review and progress log for the measurements and their limits.

## Current interface checks — 1.6.0

For the current synth flows, see [03-ux-spec.md](03-ux-spec.md) and [ModoSynth.md](../../ModoSynth.md). The targeted simulator tests include the catalog, performance, layer editor, save dialog, parameter pages, FX navigation and reset, global tempo, preset persistence, migration and backup. The owner confirmed the displayed parameters in practical tests of all four effects; detailed save/restore, effect transitions and sustained-load scenarios remain separate physical checks. The milestone reports and original plan below are historical; their old controls and expected outcomes are not current instructions.

Prior targeted results and the remaining hardware questions are recorded in [PROGRESS.md](../../../Agents/PROGRESS.md). Audio dropouts previously reported on 1.4.3 remain a subject for the future live-diagnostic optimization plan.

The local 1.6.0 build passed targeted simulator checks for catalog, performance, layer editing, saving, battery and meters, parameter pages, FX navigation and audio transitions, global BPM, effect preset persistence, legacy migration and the MIDI protocol. Browser backup/restore passed against a simulated MIDI device. Provenance, flash-write sites and firmware memory checks passed. The 1.6.0 package itself and its sustained hardware performance were not tested in this build step.

## Milestone 1.3.0 — local verification

The owner accepted the MIDI, simulator and patch-import milestone and reported successful MIDI/audio, pad colors and CC, DX7/preset and favorite fixes on earlier firmware through 1.2.6. The 1.3.0 firmware package was built locally but has not itself been tested on the instrument. Targeted simulator, MIDI protocol, favorites and scenes, browser layouts and mock installer checks passed. Provenance, permitted flash-write sites and build budgets also passed.

The separate `catalog_health.mjs` check did not pass on the 16-voice diagnostic simulator build: patches 95 SYN Ensemble, 249 Mello Strings, 293 SYN Laser and 302 SYN Upside Arp exceeded its -6 dBFS threshold, and all 349 current render hashes differ from `catalog/golden.json`. The cause has not been established. Review the audio baseline and levels before packaging a formal release; do not automatically update the golden file. The legacy `src/release/latest` is not the 1.3.0 package.

### 1.3.1 follow-up

The four patch output trims were reduced and the full `catalog_health.mjs` peak and level checks passed on the 16-voice diagnostic simulator. At velocity 100 in that sequential test, peaks for IDs 95, 249, 293 and 302 were -7.0, -7.1, -6.9 and -7.0 dBFS. A separate stereo A/B test covered velocities 64, 100 and 127, compared three unchanged control patches and found no change in those controls; at velocity 127 two adjusted sounds peaked at -5.5 dBFS. These are single-note simulator tests, not proof of hardware or polyphonic headroom. The 349 older golden hashes remain different and were not replaced.

Proportional validation: pure logic gets exhaustive host tests; UI gets scenario + framebuffer-hash tests; audio gets
golden/health/CPU tests; storage gets fault injection; hardware gets a checklist.

## 1. Owner-facing SMK-37 controller check

Run this short sequence in Cantabile after the firmware version is identified. Keep the MIDI monitor open and test one control at a time.

1. Select `SMK-37 Pro Midi` as the input. Confirm the keyboard display says `USB MIDI CONNECTED`.
2. Play and release every key from C3 through C6 in order. Each key must have a unique note number from 48 through 84; each release must be Note Off for that note.
3. Press OCT+. The lowest key must now send C4 (60). Press OCT- to return one step. Press OCT- and OCT+ together to reset; both LEDs should be off and the lowest key should send C3 (48).
4. Play a quiet, medium, then strong touch on the same key. Check the response of the selected velocity curve, including quiet notes and the upper range.
5. Press and release the sustain pedal; confirm CC64 values 127 and 0. Move each wheel, then leave both untouched; verify movement and no repeating idle stream.
6. With the default MIDI profile, move faders 1–4 and encoders K1–K7. Confirm bank 1 sends CC20–23 and CC70–76. Press FADER BANK and KNOB BANK, move them again, and confirm bank 2 sends CC24–27 and CC102–108. Turn K8 and confirm the physical output volume changes without sending CC7.
7. Hold PATCH for about 1 s and confirm the screen opens the synth performance. Tap PATCH briefly and confirm it toggles the selected layer. Hold PATCH again for about 1 s to return to MIDI mode; the short press in MIDI mode must not switch modes.
8. In MIDI mode, hold GLOBE to open MIDI GLOBAL. K1 and K2 select the key and pad curves independently; K3 sets the pitch-bend range from 1 to 12 semitones. K4 starts and ends wheel calibration. Turn K8 to save or press PARA to cancel. Reopen after a restart to check persistence. Pitch range also depends on the receiving instrument supporting MIDI RPN.

Record the firmware version, host, expected event, observed event and result for any step that differs. The owner reported that Android/Audio Evolution USB audio playback worked on 1.1.8 after the interrupted-audio fix; this Cantabile sequence does not itself validate Android playback or a long-duration test.

## 2. Test layers

| Layer                   | What                                                                                                                                                                           | Tooling                                     | Gate  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- | ----- |
| Unit (host C)           | catalog generator output, range/split resolution, solo state machine, chord detection, favorites/performance records (CRC, A/B), macro maps, master virtual pot, soft takeover | `src/tests/*.c`, `tests/run_tests.sh` style | G0    |
| Scenario (wasm + node)  | full flows from 03 via event scripts; assert state + framebuffer hash + pad LED colors                                                                                         | `*_wasm_test.mjs` style                     | G0/G1 |
| Audio golden            | every engine x preset render hash; health (peak, DC, clipping, silence-at-end, voice release, no hang)                                                                         | `hostsim`                                   | G0    |
| CPU/RAM                 | worst-case combos, budget script, regression vs baseline (+25% fails)                                                                                                          | `check_budget.py`                           | G0    |
| Storage fault injection | power cut at every write step, byte flips, truncation, unknown version, empty flash                                                                                            | host flash model                            | G0    |
| Installer/package       | identity, SHA manifest, allow-list/guard intersection, loader hash identical to SMKSYNTH                                                                                       | existing installer tests adapted            | G0    |
| Hardware checklist      | panel check, calibration, LEDs, pads/knobs mapping, CPU counters, USB rescue, stock return                                                                                     | manual                                      | G2/G3 |

## 3. Required scenarios (each = a JSON event script + expected state)

1. Boot -> PATCH screen text, K8 sets MASTER, level starts at ~70%.
2. K1-K4 show overlays with engine labels; tweaks reset on patch load.
3. PATCH: category via arrows/K6, patch via K7, favorites tap/hold/confirm/timeout/other-pad cancel, 5 s and 2 s timings.
4. KNOB BANK cycles A-D; FADER BANK -> PERFORM cycles A-H; chord enters EDIT (single-press suppressed).
5. PERFORM: combo load atomic; solo enter/leave; combo pad while solo only exits solo; held notes released cleanly.
6. Ranges: octave-granular `lo_oct..hi_oct` (split, overlap, disjoint), octave shift interaction, note-off routing after mode change.
7. EDIT: K1 line, K2 patch, K3 low octave, K4 high octave, K5 line volume, page 2 (PARA) K5 sustain / K6 bend / K7 mod, pad category preselect, popup K1/pad1/pad2/arrows,
   exit prompt save/discard/timeout.
8. Faders: soft takeover on mode/line change; sends per line stored in performance.
9. ARP/CHORD/GLOBAL regressions: SMKSYNTH's existing tests still pass with K-index remap (sequencer tests are dropped, D-50);
   Drums patch pad behavior (D-04 / D-12).
10. Storage: save -> reboot -> load identical; corrupt slot A -> falls back to B; both bad -> defaults, no crash.

## 4. Hardware checklist (G2/G3)

- Flash backup done and verified (P-01: `trimdat` at 0xC1224) **before** first install; photo of panel check after install.
- Every knob K1-K8, fader, pad (RGB), button, wheel responds per 03; K8 endless behavior and 70% start.
- Install, power-cycle x10, USB rescue (OCTAVE- at power-on), reinstall, stock-return test once.
- CPU counters during worst-case performance: no overload in 15 min; soak 2 h (G3).
- Save/load 200 cycles of favorites and performances; yank power during 20 saves (on a sacrificial run).
- MIDI in/out, USB audio smoke test, sustain/bend/mod per line.
