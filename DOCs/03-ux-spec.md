# 03 - UX Specification

This describes the current SMK-37 Pro synth interface in firmware 1.6.0. The owner-facing review, including individually numbered blocks and remaining decisions, is [ModoSynth.md](../../ModoSynth.md). The development history is recorded in [PROGRESS.md](../../../Agents/PROGRESS.md). The owner confirmed the four effects' displayed parameters in practical tests; not every storage or performance scenario is validated.

## Instrument and modes

The instrument has a 240 × 240 display, K1–K8 encoders, four faders, 16 pads, arrows, octave buttons and dedicated function buttons. Hold PATCH for about one second to switch between MIDI controller and synth. Synth opens PERFORMANCE. K8 controls the physical master volume.

## PERFORMANCE

The header shows scene, three-bar battery indicator and pad bank. EP1, EP2 and PAD show patch name, on/off state, volume and activity; the selected layer is highlighted. The horizontal bar represents the fader volume, while four small bars show each layer's audio activity.

- Arrows select a layer without changing its patch. K1, K2 and K3 browse the complete list of populated favorites for EP1, EP2 and PAD respectively. K4–K7 are unassigned on the main screen.
- Pads 1–8 select scenes 1–8 or 9–16. Press KNOB BANK + FADER BANK together briefly to switch pad bank.
- In bank 1, pads 9–11 toggle EP1/EP2/PAD, pad 12 mutes/restores layers, pads 13–15 open individual effects for EP1, EP2 or PAD, and pad 16 opens the shared effects pages.
- In bank 2, pad 16 opens/closes the audio diagnostic.
- Faders 1–3 control layer volumes; fader 4 controls master. Soft takeover applies when the control and stored value differ.
- All enabled layers play throughout the keyboard. OCT−/+ controls global octave; per-layer octave offsets are set in EDIT.

## Catalog

Select the destination layer and press KNOB BANK. The arrows change category, K1 browses patches, K2 moves groups of 16, and pads select a position in the current group. Categories include favorites, factory patches and installed DX7 voices. SEQ REC adds or removes a favorite; a star indicates favorites.

Only the selected preview sounds while the catalog is open, at the destination layer's volume. The normal faders and global octave controls remain available. KNOB BANK confirms the patch to the destination layer; FADER BANK cancels. The selection changes the working performance and must be saved in a preset to persist.

## Layer EDIT

Select a layer in PERFORMANCE and press PARA. The screen displays the selected layer and timbre. The remaining enabled layers remain audible while editing.

| Control | Layer adjustment |
| --- | --- |
| K1 | Relative octave, −2 to +2 |
| K2 | Fine tuning, −100 to +100 cents |
| K3 | Pan, −64 to +63 |
| K4 | Sustain response: right enables, left disables |
| K5 | Pitch-bend response: right enables, left disables |
| K6 | Mod-wheel action: DEFAULT, OFF, FILTER, BRIGHT, SWELL or REVERB |

OCT−/+ continues to control global keyboard octave. PARA returns to PERFORMANCE with the changes applied to the working performance, without automatically saving. The PAD cutoff is controlled in focused FX, not in EDIT.

## Save performance

BT opens the save dialog in PERFORMANCE or EDIT. K1 selects one of the 16 preset positions; CHORD confirms and BT cancels. An occupied destination displays the timbre and on/off state of each stored layer. Panel and computer share the same preset bank.

## Parameter and effect pages

ARP, NOTE REPEAT, SCALE, CHORD and GLOBE open their respective parameter pages from PERFORMANCE. Repeated presses advance the available pages and then close them. Page availability depends on the sound engine. FX opens shared effect controls; pad 16 advances the shared pages and closes them after DRIVE. FX also closes them.

The individual layer screen uses K1–K4 for chorus, delay, reverb and drive sends; PAD additionally has cutoff on K5. The same layer pad or FX closes it. In shared effects, K1–K3 control available parameters, K5 adjusts the EP1+EP2 sends, and K6 switches the current effect on/off. Delay also uses K4 for global BPM and K1 for rhythmic division. Holding SEQ PLAY for one second resets the displayed layer's sends or the current shared effect's sends in all layers; PAD cutoff resets to 127. Presets store effect settings, switches and BPM. External MIDI clock does not control synth timing.

## Diagnostic

Hold KNOB BANK for the temporary diagnostic or use pad 16 in PERFORMANCE bank 2 to open/close the persistent diagnostic. The physical build limits both normal and diagnostic operation to 10 voices. Further investigation of audio dropouts and live debugging belongs to the future optimization plan.
