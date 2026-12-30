# LiveGomezSynth simulator: owner review guide (G1)

The page runs the firmware's own C code (compiled to WebAssembly) on a simulated SMK-37 Pro. The panel follows the photo of the real keyboard (wheels, screen, 8 knobs, 2 x 8 pads, 4 faders, button blocks, 37 keys); the screen is also shown enlarged below it. The library provides DX7 import, favorites and three-layer performance controls. Connecting a physical SMK enables explicit MIDI transfers; normal simulator use does not write to it.

The **Guia de uso** tab is an owner manual for the physical SMK-37 Pro: mode switching, MIDI controls, octave LEDs, synth navigation and a short Cantabile check. A smaller section explains browser-only workflows and their limitations. The page can transfer MIDI profiles, FM6 voices and scenes to the keyboard only through explicit user actions; it does not install firmware.

Firmware 1.6.3 introduced an optional CPU test under **Guia de uso → Teste de desempenho do synth**. Connect a physical SMK in synth mode and choose its performance first. The automatic test plays MIDI notes, confirms ten actual voices and measures held notes, release and effect activity; the manual test records while the player performs. Results can be downloaded and compared as JSON. No presets are written. Tests time the audio path and selected groups, not total CPU use; detailed instrumentation and MIDI traffic have overhead. Individual effects require controlled separate runs. Disconnects can prevent note-off, and firmware ends a profiling session after 120 seconds. The diagnostics have been used on hardware for the C01–C05 review; measurements are scenario-specific and do not establish total CPU use, universal audio quality or long-duration stability.

Connect the SMK from the shared connection menu at the top of any tab or from **Modo MIDI**. The connection forwards keyboard MIDI to the simulator and also supports configuration transfer. Grant the browser MIDI permission. If ports are not selected automatically, choose both ports and click Connect again. In **Modo MIDI**, profiles A–D support key channels and curves, pad note/CC types, absolute/relative knob CCs and fader CCs. Sections start collapsed. **Salvar arquivo de perfis** downloads all four profiles; **Abrir arquivo de perfis** validates and restores them locally after confirmation. **Aplicar no simulador** applies the selected profile to the virtual MIDI controller after starting audio; select virtual MIDI mode to test it. To send a profile to the SMK, select the destination, prepare it and explicitly apply or save it. A prepared profile must be prepared again if the local MIDI assignments change.

The browser simulator starts in synth mode each time it is opened, even if MIDI mode was selected previously. This does not change the physical keyboard's startup mode. The on-screen mode selector and panel controls remain available during the session.

Pad colors are stored with each profile and shown on virtual pad borders. Firmware 1.2.1 adds physical LED colors to profile transfer, with seven-bit RGB components. Firmware 1.2.0 still accepts the existing mappings but not colors. The owner confirmed physical MIDI CC and pad colors; this is not a complete validation of every profile combination. The simulator does not emulate the physical USB audio return.

In the catalog, empty positions are dark, the selected pad blinks white and other available positions are blue. In performance, pads indicate scene availability, layer state and effect focus.

```sh
sh web/sim/build.sh
python3 -m http.server -d build/sim-site 8737      # then open http://localhost:8737/index.html?autostart
```

On Windows, install Zig and Binaryen separately. Supply paths to `zig.exe` and `wasm-opt.exe` using `-ZigPath` and `-WasmOptPath`, or set the `ZIG` and `WASM_OPT` environment variables. The script's fallback paths refer to the original development workspace and are not part of a standalone checkout:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File web/sim/build.ps1 -ZigPath 'C:\path\to\zig.exe' -WasmOptPath 'C:\path\to\wasm-opt.exe'
python -m http.server 8737 --directory build/sim-site
```

Open `http://localhost:8737/`. Zig's global/local caches are written under `build/`. The PowerShell build accepts `-Voices 8`, `-Voices 16`, or `-Voices 24`; the normal build uses 24.

For the ready-built workspace simulator, double-click `documentos_de_implementacao\Iniciar simulador.cmd`. It serves the current HTML/CSS/JS from source, uses the local `build/sim-site/lgs.wasm`, chooses a free local port starting at 8738, and opens the browser. Keep the terminal window open; press Ctrl+C there to stop the server. If the WASM file is missing, build it with the PowerShell command above.

### GitHub Pages

The `Simulator Pages` workflow builds and checks the simulator on `develop`, pull requests to `main`, and `main`. Only `main` deploys to GitHub Pages; enable the repository's Pages source as **GitHub Actions** before deploying. It builds the simulator only, not the firmware package or installer. Web MIDI and SysEx require browser support, HTTPS and permission; test device transfers on a supported browser. Browser-local data from the local simulator and the published site are separate. Export backups to move data between them. On the published site, diagnostic samples remain in browser memory until downloaded as JSON; the local development server continues saving batches to the workspace.

### FM performance workbench

The instrument uses one list of 128 favorites, which store patch references only. A performance holds up to three layers and their settings; the SMK and PC share one bank of 16 presets. Imported DX7 voices occupy up to 48 slots. A multi-position transfer can stop after some positions; read the instrument again before retrying.

1. Use the shared connection control at the top to connect the SMK for transfers, and start audio to audition on the computer.
2. Use **Montar performance** to choose the sound for each of the three layers. Apply it live or choose one of 16 destinations and save it on the SMK.
3. The physical instrument's performance controls provide layer and master levels, catalog access and the selected-layer editor.
4. In **Biblioteca**, open a DX7 single voice or 32-voice bank, search by name, select in transfer order, and choose the first of 48 device slots. Refresh the device slots to inspect their contents. A batch inspects all destinations and asks once before writing, then verifies each result by reading it back. The batch stops on error and can be canceled. An invalid DX7 bank is reported before initialization; overwritten slots can affect favorites and scenes. Packed records are normalized to the same parameter interpretation used by the firmware's DX7 engine before transfer.
5. **Favoritos do SMK** reads the 128 positions and installed voices. Search the 349 factory entries or installed DX7 voices, audition either a source or a favorite, choose a destination, and move or remove entries before writing. The owner has tested DX7, a saved performance and favorite corrections on the instrument; complete coverage of every slot and failure case remains unverified.

The favorites and performance lists group factory timbres by engine and provide independent engine filters. The DX7, favorite and performance destinations accept one-based numbers: 1–48, 1–128 and 1–16. DX7 destination status is based on the latest device scan; batch ranges are displayed before transfer. Favorite destination entry and list selection stay synchronized.

The shared SMK connection control reports when connection is in progress and closes after the firmware has responded successfully. On errors or when ports require manual selection, the panel stays open with instructions; it can be reopened to change ports.

In favorites, select multiple source timbres using Ctrl or Shift; the ordered selection persists across engine filters and searches. The destination shows the full range and how many occupied draft positions will be replaced. Applying the selection changes the PC draft only. DX7 references are checked before applying the entire selection, and the existing explicit save writes and verifies the edited favorites on the SMK.

Each Library block can read the connected SMK into a separate JSON backup. Firmware 1.4.0 and later use one shared bank of 16 presets. A version 3 preset backup preserves the saved layer settings, effects, global BPM and master volume and restores all 16 positions, including empty ones, to their original slots. Earlier unified records are converted with defaults for BPM and drive values that were not saved at the time. The backup includes referenced DX7 data for verification; restore DX7 voices to their original slots first if needed. Factory-only presets do not require an initialized DX7 bank. Older compact PC preset formats cannot be restored to the unified bank. Importing a backup prepares its raw records for transfer; it does not load them into the simulator's performance editor.

If the firmware cannot validate the shared database, it cannot provide a trustworthy backup of the saved presets. Restoring a validated PC backup can initialize that shared database after an explicit warning: the SMK's current in-memory settings are saved, while previously unreadable presets, favorites and MIDI settings may be replaced. DX7 storage is separate. Initialization uses the existing 1.4.x protocol and leaves the current in-memory favorite list unchanged. If initialization or a later write cannot be confirmed, consult the SMK before retrying.

The targeted regression suite uses Node; the browser scenario also needs `playwright-core` and a local Chromium/Chrome executable:

```powershell
node tests/fm_live_layers_test.mjs
node tests/fm_live_pad_filter_test.mjs
node tests/fm_live_polyphony_test.mjs
node tests/fm_live_browser_test.cjs
node tests/fm_live_voice_library_browser_test.cjs
```

Set `PLAYWRIGHT_MODULE`, `BROWSER_PATH`, and `SMK_SIM_URL` for the browser test when they are not on the default paths.

Computer keyboard: Z..M / Q..R rows play notes, `1` KNOB BANK, `5` FADER BANK, `7` PATCH, `-` PARA, `]` BT, arrows `<` `>`, Space = sustain pedal. Mouse: drag or scroll a knob; the CHORD button presses KNOB BANK + FADER BANK together. "Reset user data" clears the favorites and performances kept in this browser.

## Flows to try

1. **Enter synth.** Hold PATCH for one second to switch from MIDI to the three-layer performance screen.
2. **PERFORMANCE.** Arrows select a layer; K1–K3 browse all available favorites for EP1, EP2 and PAD. Pads 1–8 select scenes in the current bank; a short KNOB BANK + FADER BANK chord changes banks. In bank 1, pads 9–11 toggle layers, 12 mutes/restores them, 13–15 open individual layer effects and 16 opens shared effects. In bank 2, pad 16 opens or closes the audio diagnostic.
3. **Catalog.** Select a layer and press KNOB BANK. Arrows choose categories, K1 selects a timbre, K2 moves groups of 16 and pads choose a position. SEQ REC adds or removes a favorite. KNOB BANK confirms and FADER BANK cancels. The preview plays only the selected timbre.
4. **Faders.** F1–F3 control the three layer volumes and F4 controls master, including while in the catalog or EDIT. Soft takeover requires crossing the saved value after a context change.
5. **EDIT.** Select a layer in PERFORMANCE and press PARA. K1 sets its relative octave, K2 fine tuning, K3 pan, K4 sustain, K5 bend and K6 mod-wheel action. Turn K4/K5 right to enable or left to disable. OCT−/+ controls the global octave. Press PARA again to return with edits applied; no preset is saved automatically.
6. **Save.** Press BT, choose one of 16 preset slots with K1 and confirm with CHORD; BT cancels. An occupied destination shows its three stored layer timbres and on/off states. Saved favorites and presets remain after a simulator reload.
7. **Effects and pages.** ARP, NOTE REPEAT, SCALE, CHORD and GLOBE open their parameter pages; press again to step through. FX or pad 16 opens shared effects; pad 16 advances and FX closes. K5 adjusts EP1+EP2 sends, K6 switches the effect, and delay K4 sets global BPM. Individual layer effects use K1–K4 for sends; PAD cutoff is K5. Hold SEQ PLAY for one second to reset the relevant sends. Presets retain the effects and BPM.
8. **Panel check.** Hold KNOB BANK for 0.7 s, or use pad 16 in performance bank 2 for a persistent diagnostic.

## Decisions for sign-off

- Does navigation between catalog, PERFORMANCE and EDIT feel practical on the instrument?
- Soft takeover on the faders: keep, or make the faders jump to their position?
- Mod actions FILTER / BRIGHT / SWELL / REVERB: names and ranges (FILTER opens the cutoff up to +64, BRIGHT up to +127, SWELL adds up to +27 level, REVERB raises the reverb send).
- Screens: wording, which rows to show, colours.
- Catalog: 349 patches (synth, FM, 6-op FM, organ, vocal and drum kits). Former FM Mock entries were replaced by FM6 variations while retaining their IDs.

Known gaps of the simulator: `DOCs/sim-gaps.md`. The general SLOOP-era `ui_scenarios.mjs` and `sim_wasm_test.mjs` still describe the older PATCH/PERFORM emulator; use the targeted `fm_live_*` tests for the LiveGomezSynth FM workbench.
