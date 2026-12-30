/* SPDX-License-Identifier: GPL-3.0-only */
/* LiveGomezSynth user interface (M1): PATCH / 3-layer PERFORMANCE / EDIT modes, favorites and scenes,
 * the save dialog, search popup, pad/button LEDs and soft-takeover faders.
 * Layout and flows: DOCs/03-ux-spec.md. Data and routing: lgs_model.h. Storage is RAM-only until T1.9. */
#include "lgs_model.h"
#include "lgs_store.h"
#include "lgs_user_bank_storage.h"
#include "lgs_dx7_pack.h"
#include "lgs_panel_performance.h"

enum { M_PATCH, M_PERF, M_EDIT };
enum { OV_NONE = 0, OV_FAVSAVE = 1, OV_SC = 2, OV_CHECK = 5, OV_CATALOG = 6 };
#define CHORD_MS 120u
#define HOLD_MS 700u
#define PANEL_MS 700u

static uint8_t mode = M_PATCH, ov;
static uint8_t midi_vel_config, midi_vel_key, midi_vel_pad, midi_octave_double_edit;
static uint8_t midi_audio_mono_edit;
static uint8_t midi_profile_active_slot;
static uint8_t midi_active_colors[16][3];
static lgs_midi_global_t midi_global_edit, midi_cal_capture;
static uint8_t midi_calibrating, midi_cal_failed, midi_config_saving, midi_config_error, midi_rpn_pending;
static uint32_t midi_save_started;
static lgs_midi_global_t midi_global_before;
static lgs_midi_profile_t midi_profile_before, midi_controller_before;
static smk_pw_t midi_pitch_before;
static uint32_t midi_theme_before;
static uint8_t midi_slot_before;
static void midi_global_save(void);
static void midi_calibration_toggle(void);
static uint32_t midi_diag_under_base, midi_diag_over_base;
static uint32_t midi_diag_packets_seen, midi_diag_packets_ms;
static void midi_diag_toggle(void);
static uint8_t kb_bank, fb_bank, ps_slot;       /* four favorite banks; 16 performance scenes map to the pads */
static int performance_patch_available(uint32_t patch)
{
    uint32_t slot;
    if (!patch) return 0;
    if (lgs_user_patch_slot(patch, &slot)) { lgs_library_voice_t voice; return lgs_user_bank_voice(slot, &voice) == 1; }
    return pat_by_id(patch) != 0;
}
static uint8_t scene_pad_bank, global_mute_active, global_mute_snapshot;
static uint8_t check_latched;
static int8_t fx_focus = -1;                     /* -1 shared effect settings; 0..2 layer send */
static int8_t cur_slot = -1;                    /* the loaded scene index 0..15; -1 = none */
static uint8_t active_line, edit_line;
static perf_t cur;
static sound_t pat;                             /* PATCH mode: the sound on part 0 */
static sound_t catalog_sound;
static uint8_t catalog_layer, catalog_cat, catalog_idx, catalog_preview_active, catalog_was_muted, catalog_exit_knob_guard;
static uint8_t catalog_dx_slots[LGS_USER_PATCH_COUNT], catalog_dx_count;
static uint8_t pat_cat = 1, pat_idx, pat_pad = 255;
static uint8_t drum_pads, load_from_pad, pad_vel;   /* PATCH with a drum kit: the pads hit the kit (HOME toggles back to favorites) */
#define DRUM_PAD_VEL 100u                       /* a drum pad hits at a fixed velocity: its own dynamics made soft hits quiet or silent */
#define DRUM_PAD_GUARD_MS 40u                   /* a hit this soon after the same pad's release is a rebound, not a new hit: it would cut the tail */
static uint32_t drum_rel_t[16];
static uint8_t ui_dirty = 1;

static void midi_diag_toggle(void)
{
    fm1_irq_off();
    if (lgs_midi_audio_diag_active) lgs_midi_audio_diag_active = 0u;
    else {
        lgs_diag_clear();
#if !defined(OBV_HOST) && FELUCCA_UAC_OUT
        midi_diag_under_base = uac_playback.underruns;
        midi_diag_over_base = uac_playback.overruns;
        midi_diag_packets_seen = uac_playback.packets;
        midi_diag_packets_ms = fm1_ms;
        uac_playback.diag_min_fill = UINT32_MAX;
        uac_playback.diag_last_shortage = 0u;
#endif
        lgs_midi_audio_diag_active = 1u;
    }
    fm1_irq_on();
    ui_dirty = 1u;
}
static int8_t page_btn = -1;                    /* the parameter page open: index into PGBTN, -1 = none */
static uint8_t page_i;
static uint32_t pedal_down, mod_key;

static int midi_oct_min(void)
{
    int base = lgs_midi_bridge.controller.profile.key_base;
    int low = -(base / 12);
    return low < -2 ? -2 : low;
}

static int midi_oct_max(void)
{
    int high = (91 - (int)lgs_midi_bridge.controller.profile.key_base) / 12;
    return high > 2 ? 2 : high;
}

static uint32_t midi_key_base_for_oct(int shift)
{
    int note = (int)lgs_midi_bridge.controller.profile.key_base + shift * 12;
    return (uint32_t)clampi(note, 0, 91);
}

/* ---- text rows ---------------------------------------------------------------------------------- */
#define ROWS 12u
#define COL_WHITE RGB(255, 255, 255)
#define COL_DIM RGB(110, 130, 160)
#define COL_ACC RGB(96, 176, 255)
#define COL_GRN RGB(90, 220, 120)
#define COL_ORG RGB(255, 160, 40)
#define COL_RED RGB(255, 80, 70)
static char row_t[ROWS][40];
static uint16_t row_c[ROWS];

static const char *nb(uint32_t v, uint32_t w)   /* zero-padded number in one of four rotating buffers */
{
    static char b[4][12];
    static uint32_t n;
    char *o = b[n++ & 3u], t[12];
    uint32_t l;
    fmt_u(t, v);
    o[0] = 0;
    for (l = slen(t); l < w; l++) scat(o, "0");
    scat(o, t);
    return o;
}

static const char *snb(int32_t v)               /* a signed number, two rotating buffers */
{
    static char b[2][8];
    static uint32_t n;
    char *o = b[n++ & 1u];
    o[0] = 0;
    if (v < 0) { scat(o, "-"); v = -v; }
    scat(o, nb((uint32_t)v, 0));
    return o;
}

static void rowf(uint32_t r, uint16_t c, const char *a, const char *b, const char *c2, const char *d)
{
    char *o = row_t[r];
    o[0] = 0;
    row_c[r] = c;
    if (a) scat(o, a);
    if (b) scat(o, b);
    if (c2) scat(o, c2);
    if (d) scat(o, d);
}

static void scr_clear(void) { uint32_t r; for (r = 0; r < ROWS; r++) row_t[r][0] = 0; }

/* ---- splash: the name and the author for a few seconds after power-on (any button or pad ends it) ----- */
#ifdef OBV_WASM
static uint32_t splash_ms;                       /* the simulator page asks for it (sim_splash_set); tests run without */
#else
static uint32_t splash_ms = 5000u;
#endif
static uint32_t splash_until;

enum { MIDI_VIEW_HOME, MIDI_VIEW_KEYS, MIDI_VIEW_KNOB, MIDI_VIEW_FADER, MIDI_VIEW_PAD, MIDI_VIEW_PITCH, MIDI_VIEW_MOD };
static uint8_t midi_view, midi_view_index;
static uint16_t midi_view_value;
static uint32_t midi_view_time;
static void midi_show_control(uint32_t view, uint32_t index, uint32_t value)
{
    midi_view = (uint8_t)view; midi_view_index = (uint8_t)index;
    midi_view_value = (uint16_t)value; midi_view_time = fm1_ms; ui_dirty = 1u;
}

static void cv_text2x(int32_t y, const char *s, uint16_t c, uint16_t bg)   /* FONT_S doubled, centred; the canvas's top 16 rows are scratch */
{
    int32_t w = text_w(&FONT_S, s), x0 = (240 - 2 * w) / 2, ix, iy;
    cv_rect(0, 0, w, 16, bg);
    cv_text(0, 0, &FONT_S, s, c);
    for (iy = 0; iy < 16; iy++)
        for (ix = 0; ix < w; ix++) {
            uint16_t px = cv_px[(uint32_t)iy * cv_w + (uint32_t)ix];
            uint32_t d = (uint32_t)(y + 2 * iy) * cv_w + (uint32_t)(x0 + 2 * ix);
            cv_px[d] = cv_px[d + 1u] = cv_px[d + cv_w] = cv_px[d + cv_w + 1u] = px;
        }
    cv_rect(0, 0, w, 16, bg);
}

static void splash_draw(uint32_t s)
{
    uint16_t bg = C_BLACK, fg = COL_WHITE, dim = COL_DIM;
    int32_t top = (int32_t)(s * 120u);
    cv_begin(240, 120, bg);
    if (s == 0u) {
        cv_text2x(38, "SMK37", fg, bg);
        cv_text2x(76, "LIVE LAYERS", fg, bg);
        cv_rect(25, 114, 190, 2, RGB(0, 120, 255));
    } else {
        {
            static char ver[24];
            ver[0] = 0;
            scat(ver, "v");
            scat(ver, APP_VER);
            cv_text((240 - text_w(&FONT_S, ver)) / 2, 148 - top, &FONT_S, ver, dim);
        }
    }
    cv_blit(0, s * 120u);
}

/* A row wider than the screen scrolls: it waits, slides to its end, waits, slides back (the clock restarts when the row's text
 * changes, so a still screen always starts at the beginning). mq_on asks for a redraw every few frames while one does. */
#define ROW_X 6
#define ROW_W (240 - ROW_X - 4)
static uint32_t row_h[ROWS], row_t0[ROWS];
static uint8_t mq_on;

static int32_t row_shift(uint32_t r, int32_t w)
{
    enum { WAIT = 900, STEP = 28 };             /* ms: at each end; per pixel */
    int32_t room = w - ROW_W;
    uint32_t t, run;
    if (room <= 0) return 0;
    run = (uint32_t)room * STEP;
    t = (fm1_ms - row_t0[r]) % (2u * (WAIT + run));
    if (t < WAIT) return 0;
    t -= WAIT;
    if (t < run) return (int32_t)(t / STEP);
    t -= run;
    if (t < WAIT) return room;
    return room - (int32_t)((t - WAIT) / STEP);
}

static uint32_t row_sig[ROWS];                  /* what the LCD shows of each row: its text, colour and scroll */
static uint8_t scr_full = 1;                    /* the LCD holds something else (start-up, the splash): send every row */

/* Only the strips whose row changed are sent: a full redraw is 115 KB over the SPI and keeps the main loop waiting for tens of
 * milliseconds; a level meter or a scrolling name changes one or two rows. A row is 20 lines and draws nothing outside them. */
static void scr_flush(void)
{
    uint32_t s, r, sig[ROWS];
    int32_t shift[ROWS];
    if (splash_until) { splash_draw(0); splash_draw(1); scr_full = 1; return; }
    mq_on = 0;
    for (r = 0; r < ROWS; r++) {
        uint32_t h = 2166136261u;
        const char *c;
        int32_t w = row_t[r][0] ? text_w(&FONT_S, row_t[r]) : 0;
        for (c = row_t[r]; *c; c++) h = (h ^ (uint8_t)*c) * 16777619u;
        if (h != row_h[r]) { row_h[r] = h; row_t0[r] = fm1_ms; }
        if (w > ROW_W) mq_on = 1;
        shift[r] = row_shift(r, w);
        sig[r] = ((h ^ row_c[r]) * 16777619u ^ (uint32_t)shift[r]) * 16777619u;
    }
    for (s = 0; s < 2u; s++) {
        uint32_t first = ROWS, last = 0;
        for (r = s * 6u; r < s * 6u + 6u; r++)
            if (scr_full || sig[r] != row_sig[r]) { if (r < first) first = r; last = r; }
        if (first == ROWS) continue;
        cv_begin(240, 120, C_BLACK);
        for (r = s * 6u; r < s * 6u + 6u; r++) {
            int32_t y = (int32_t)((r - s * 6u) * 20u);
            if (row_t[r][0]) cv_text(ROW_X - shift[r], y + 2, &FONT_S, row_t[r], row_c[r]);
            if (mode == M_PERF && ov == OV_NONE && page_btn < 0 && r >= 4u && r <= 8u && !(r & 1u) && row_t[r][0] == 'V') {
                uint32_t level = cur.line[(r - 4u) / 2u].vol;
                if (level > 99u) level = 99u;
                cv_rect(100, y + 5, 130, 10, RGB(40, 55, 65));
                if (level) cv_rect(100, y + 5, (int32_t)(130u * level / 99u), 10, COL_ACC);
            }
        }
        cv_blit_rows(0, s * 120u, (first - s * 6u) * 20u, (last - s * 6u + 1u) * 20u);
        for (r = first; r <= last; r++) row_sig[r] = sig[r];
    }
    scr_full = 0;
}

static char bank_l(uint32_t b) { return (char)('A' + b); }
static const char *bk(uint32_t b) { static char s[2]; s[0] = bank_l(b); s[1] = 0; return s; }
static const char *pname(uint32_t id)
{
    const lgs_patch_t *p = pat_by_id(id);
    static char user_name[11];
    uint32_t slot;
    lgs_library_voice_t voice;
    if (p) return p->name;
    if (!lgs_user_patch_slot(id, &slot)) return "-";
    if (lgs_user_bank_voice(slot, &voice) != 1) return "DX7 User";
    for (uint32_t i = 0; i < 10u; i++) {
        uint8_t c = voice.packed[118u + i];
        user_name[i] = c >= 32u && c <= 126u ? (char)c : ' ';
    }
    user_name[10] = 0;
    for (uint32_t i = 10u; i && user_name[i - 1u] == ' '; i--) user_name[i - 1u] = 0;
    return user_name[0] ? user_name : "DX7 User";
}

/* Keep the names visible in PERFORMANCE in RAM: reading a user voice by name
 * validates an entire flash-bank chunk and must not repeat on meter redraws. */
static const char *performance_name(uint32_t layer)
{
    static struct { uint32_t id, generation; uint8_t valid; char name[11]; } cache[LGS_NLINE];
    uint32_t id = cur.line[layer].s.patch, slot;
    if (!id) return "---";
    if (!lgs_user_patch_slot(id, &slot)) return pname(id);
    if (!cache[layer].valid || cache[layer].id != id || cache[layer].generation != lgs_user_bank_generation) {
        lgs_library_voice_t voice;
        if (lgs_user_bank_voice(slot, &voice) != 1) { cache[layer].valid = 0u; return "DX7 User"; }
        for (uint32_t i = 0; i < 10u; i++) {
            uint8_t c = voice.packed[118u + i];
            cache[layer].name[i] = c >= 32u && c <= 126u ? (char)c : ' ';
        }
        cache[layer].name[10] = 0;
        for (uint32_t i = 10u; i && cache[layer].name[i - 1u] == ' '; i--) cache[layer].name[i - 1u] = 0;
        if (!cache[layer].name[0]) memcpy(cache[layer].name, "DX7 User", 9u);
        cache[layer].id = id; cache[layer].generation = lgs_user_bank_generation;
        cache[layer].valid = 1u;
    }
    return cache[layer].name;
}
static const char *pshow(const lgs_patch_t *p)    /* the name without its engine prefix ("SYN ", "SP ", ...); a name that has none is shown whole */
{
    static const char *const PFX[] = {"SYN ", "FM2 ", "FM6 ", "ORG ", "SP ", "VOC ", "DRM ", "PLY ", "SVF ", "LAD ", "SFX "};
    uint32_t i, n;
    for (i = 0; i < sizeof PFX / sizeof PFX[0]; i++) {
        for (n = 0; PFX[i][n] && p->name[n] == PFX[i][n]; n++) ;
        if (!PFX[i][n]) return p->name + n;
    }
    return p->name;
}

/* ---- messages and the value bar ----------------------------------------------------------------- */
static char msg[40], bar[40];
static uint16_t msg_c;
static uint32_t msg_until, bar_until;

static void say(const char *s, uint16_t c, uint32_t ms)
{
    uint32_t i;
    for (i = 0; s[i] && i < 39u; i++) msg[i] = s[i];
    msg[i] = 0;
    msg_c = c;
    msg_until = fm1_ms + ms;
    ui_dirty = 1;
}

#define METER_T0 400u                            /* peaks of ui_trk_peak for 1..4 bars */
#define METER_T1 1500u
#define METER_T2 5000u
#define METER_T3 12000u

static uint8_t save_pending;
static const char *save_ok = "Saved successfully";

static void save_request(void)                  /* the data are in db; "Saved" is shown once they are in non-volatile storage */
{
    db_dirty = 1;
    save_pending = 1;
    save_ok = "Saved successfully";
    say("Saving...", COL_ORG, 60000);
}

static void bar_set_value(const char *name, uint32_t v, uint32_t max, uint32_t shown, const char *extra)
{
    char *o = bar;
    uint32_t i, n = v * 10u / (max ? max : 1u);
    o[0] = 0;
    scat(o, name);
    scat(o, " ");
    for (i = 0; i < 10u; i++) scat(o, i < n ? "#" : "-");
    scat(o, " ");
    scat(o, nb(shown, 0));
    if (extra) scat(o, extra);
    bar_until = fm1_ms + 1500u;
    ui_dirty = 1;
}

static void bar_set(const char *name, uint32_t v, uint32_t max, const char *extra)
{
    bar_set_value(name, v, max, v, extra);
}

/* ---- context: whose K1-K4 and faders ------------------------------------------------------------- */
static sound_t *ctx_s(void) { return mode == M_PATCH ? &pat : &cur.line[mode == M_EDIT ? edit_line : active_line].s; }
static uint32_t ctx_part(void) { return mode == M_PATCH ? 0u : mode == M_EDIT ? edit_line : active_line; }
static uint32_t ctx_vol(void) { return mode == M_PATCH ? 99u : cur.line[ctx_part()].vol; }

/* faders: soft takeover (D-23). After a context change a fader does nothing until it crosses the stored value. */
static const char *const LAYER_FADER_NAME[4] = {"EP 1", "EP 2", "PAD", "MASTER"};
static uint8_t fd_last[4], fd_caught[4];
static int8_t fd_side[4];

/* PATCH: F1-F4 are the sound's four sends. PERFORM and EDIT: one reverb send, F1-F4 set how much each of the four lines feeds it. */
static uint32_t fd_value(uint32_t f)
{
    if (f < 3u) return cur.line[f].vol;
    return (smk_master * 127u + 511u) / 1023u;
}
static uint32_t fd_live(uint32_t f) { return f == 3u || cur.line[f].s.patch != 0u || (ov == OV_CATALOG && catalog_preview_active && f == catalog_layer); }
static void fd_apply(uint32_t f, uint32_t v)
{
    if (f < 3u) {
        cur.line[f].vol = (uint8_t)v;
        if (ov == OV_CATALOG && catalog_preview_active && f == catalog_layer) part_levels(f, &catalog_sound, cur.line[f].vol);
        else if (cur.line[f].s.patch) part_levels(f, &cur.line[f].s, cur.line[f].vol);
    }
    else smk_master = (v * 1023u + 63u) / 127u;
}

static void fd_reset(void)
{
    uint32_t f;
    for (f = 0; f < 4u; f++) {
        uint32_t t = fd_value(f);
        fd_side[f] = fd_last[f] > t ? 1 : fd_last[f] < t ? -1 : 0;
        fd_caught[f] = fd_side[f] == 0;             /* already matching: live at once */
    }
}

static void faders_poll(void)
{
    uint32_t f;
    for (f = 0; f < 4u; f++) {
        uint32_t v = fm1_in.fader[f];
        const char *name = LAYER_FADER_NAME[f];
        int32_t tgt, sd;
        if (v == fd_last[f]) continue;
        fd_last[f] = (uint8_t)v;
        if (smk_controller_active && lgs_midi_bridge_ready) {
            uint32_t before = lgs_midi_bridge.controller.write;
            lgs_ctl_fader(&lgs_midi_bridge.controller, f, v);
            if (before != lgs_midi_bridge.controller.write) midi_show_control(MIDI_VIEW_FADER, f, v);
            continue;
        }
        if (ov == OV_SC || !fd_live(f)) continue;
        tgt = (int32_t)fd_value(f);
        sd = (int32_t)v > tgt ? 1 : (int32_t)v < tgt ? -1 : 0;
        if (!fd_caught[f]) {
            int32_t dd = (int32_t)v - tgt;
            if (sd == 0 || (dd <= 2 && dd >= -2) || (fd_side[f] && sd != fd_side[f])) fd_caught[f] = 1;
            if (sd) fd_side[f] = (int8_t)sd;
        }
        if (fd_caught[f]) {
            fd_apply(f, v);
            bar_set(name, v, 127, 0);
        } else {
            char x[16];
            x[0] = 0;
            scat(x, " > ");
            scat(x, nb((uint32_t)tgt, 0));
            bar_set(name, v, 127, x);
            ui_dirty = 1;
        }
    }
}

/* ---- loading ------------------------------------------------------------------------------------ */
static void pat_load(const sound_t *s)
{
    page_btn = -1;
    keys_release_all();
    pat = *s;
    drum_pads = !load_from_pad && sound_engine(&pat) == OBV_DRUMS;
    part_apply(0, &pat, 99);
    fd_reset();
    ui_dirty = 1;
}

static void pat_select(void)                    /* the list cursor (pat_cat, pat_idx) -> the sound */
{
    sound_t s;
    memset(&s, 0, sizeof s);
    if (pat_cat == 1u) {
        if (!db.fav[pat_idx]) { ui_dirty = 1; return; }
        sound_defaults(&s, db.fav[pat_idx]);
        pat_load(&s);
        pat_pad = (uint8_t)(pat_idx & 15u);
    } else {
        if (pat_idx >= cat_n[pat_cat]) return;
        sound_defaults(&s, LGS_PATCH[cat_first[pat_cat] + pat_idx].id);
        pat_load(&s);
    }
}

static uint32_t fav_first(uint32_t bank)       /* the first filled favorite of a bank (else its first slot) */
{
    uint32_t i;
    for (i = bank * 16u; i < bank * 16u + 16u; i++) if (db.fav[i]) return i;
    return bank * 16u;
}

static uint32_t perf_first(uint32_t bank)      /* the first filled performance of a bank (else the current slot) */
{
    uint32_t s;
    (void)bank;
    for (s = 0; s < 16u; s++) if (perf_filled(&db.perf[s])) return s;
    return ps_slot;
}

static void perf_apply_all(void)
{
    page_btn = -1;
    uint32_t i;
    keys_release_all();
    for (i = 0; i < 3u; i++) {
        line_controls_apply(i, &cur.line[i]);
        if (cur.line[i].s.patch) part_apply(i, &cur.line[i].s, cur.line[i].vol);
    }
    fd_reset();
    ui_dirty = 1;
}

static int preset_refs_valid(const perf_t *performance, const lgs_preset_extra_t *extra)
{
    for (uint32_t p = 0; p < LGS_NLINE; p++) {
        uint32_t slot;
        if (lgs_user_patch_slot(performance->line[p].s.patch, &slot) &&
            (!extra->voice_revision[p] || !lgs_user_bank_voice_matches(slot, extra->voice_revision[p]))) return 0;
    }
    return 1;
}

static void preset_apply(const perf_t *performance, const lgs_preset_extra_t *extra, int32_t slot)
{
    keys_release_all(); cur = *performance;
    memcpy(fx_g, extra->fx, sizeof fx_g);
    ctl_fx_disabled = extra->reserved & 15u;
    ctl_tempo = extra->bpm; ctl_dv_type = extra->drive_type; ctl_dv_amt = extra->drive_amount; ctl_dv_tone = extra->drive_tone;
    for (uint32_t i = 0; i < LGS_NFX; i++) live_p[0].v[P_CHO_RATE + i] = fx_g[i];
    smk_master = extra->master;
    cur_slot = (int8_t)slot; active_line = 0u; global_mute_active = global_mute_snapshot = 0u; fx_focus = -1;
    lgs_layer_disabled = 0u; ctl_mix_off &= ~7u;
    for (uint32_t p = 0; p < LGS_NLINE; p++) if (!cur.line[p].enabled) { lgs_layer_disabled |= (uint8_t)(1u << p); ctl_mix_off |= 1u << p; }
    perf_apply_all();
}

static void perf_select(uint32_t bank, uint32_t slot)
{
    uint32_t idx = slot;
    (void)bank;
    if (slot >= 16u) return;
    fb_bank = 0u;
    ps_slot = (uint8_t)slot;
    scene_pad_bank = (uint8_t)(idx / 8u);
    global_mute_active = global_mute_snapshot = 0u;
    fx_focus = -1;
    ui_dirty = 1;
    if (!perf_filled(&db.perf[idx])) return;
    if (!preset_refs_valid(&db.perf[idx], &db.preset_extra[idx])) { say("DX7 preset stale", COL_RED, 2500u); return; }
    preset_apply(&db.perf[idx], &db.preset_extra[idx], (int32_t)idx);
}

static void enter_patch(void)
{
    page_btn = -1;
    keys_release_all();
    lgs_layer_disabled = 0;
    lgs_three_layers = 0;
    global_mute_active = 0u;
    fx_focus = -1;
    lgs_priority_main = 0;
    lgs_pad_bass_priority = 0;
    lgs_short_release = 0;
    ctl_mix_off &= ~7u;
    ctl_pad_cutoff = 127u;
    for (uint32_t p = 0; p < 3u; p++) { lgs_part_fine[p] = 0; ctl_mix_pan[p] = 0; }
    mode = M_PATCH; ov = OV_NONE;
    fx_sends4 = 1;
    part_apply(0, &pat, 99);
    fd_reset();
    ui_dirty = 1;
}

static void enter_perf(void)
{
    lgs_three_layers = 1u;
    lgs_pad_bass_priority = 1u;
    lgs_short_release = 1u;
    mode = M_PERF; ov = OV_NONE;
    fx_sends4 = 1u;
    scene_pad_bank = (uint8_t)(ps_slot / 8u);
    global_mute_active = global_mute_snapshot = 0u;
    fx_focus = -1;
    if (cur_slot < 0 || cur_slot >= 16) perf_select(0u, 0u);
    else {
        lgs_layer_disabled = 0u;
        ctl_mix_off &= ~7u;
        for (uint32_t p = 0; p < 3u; p++) if (!cur.line[p].enabled) {
            lgs_layer_disabled |= (uint8_t)(1u << p);
            ctl_mix_off |= 1u << p;
        }
        perf_apply_all();
    }
    fd_reset();
    ui_dirty = 1;
}

static void enter_edit(void)
{
    page_btn = -1;
    if (mode != M_PERF) enter_perf();
    mode = M_EDIT; ov = OV_NONE; edit_line = active_line;
    fd_reset();
    ui_dirty = 1;
}

static uint32_t patch_cat_of(uint32_t id)
{
    const lgs_patch_t *p = pat_by_id(id);
    return p ? p->cat : 2u;
}

/* ---- popup (search) and dialogs ------------------------------------------------------------------- */
static uint8_t sc_bank, sc_slot;
static uint32_t ov_until;
static uint8_t fs_pad;

static void edit_set_line(uint32_t l, const sound_t *s, uint32_t origin)
{
    cur.line[l].s = *s;
    cur.line[l].origin = (uint8_t)origin;
    line_controls_apply(l, &cur.line[l]);
    keys_release_all();
    part_apply(l, s, cur.line[l].vol);
    fd_reset();
    ui_dirty = 1;
}

static int32_t wrap(int32_t v, int32_t n);
/* The catalog is an audition overlay: the performance stays untouched until OK. */
static void catalog_dx_refresh(void)
{
    catalog_dx_count = 0;
    for (uint32_t i = 0; i < LGS_USER_PATCH_COUNT; i++) {
        lgs_library_voice_t voice;
        if (lgs_user_bank_voice(i, &voice) == 1) catalog_dx_slots[catalog_dx_count++] = (uint8_t)i;
    }
}
static uint32_t catalog_count(void)
{
    return catalog_cat == 1u ? LGS_NFAV : catalog_cat == LGS_USER_CATEGORY ? catalog_dx_count : cat_n[catalog_cat];
}
static uint32_t catalog_id(uint32_t i)
{
    if (i >= catalog_count()) return 0u;
    if (catalog_cat == 1u) return db.fav[i];
    if (catalog_cat == LGS_USER_CATEGORY) return LGS_USER_PATCH_BASE + catalog_dx_slots[i];
    return LGS_PATCH[cat_first[catalog_cat] + i].id;
}
static uint32_t catalog_favorite(uint32_t id)
{
    if (!id) return 0u;
    for (uint32_t i = 0; i < LGS_NFAV; i++) if (db.fav[i] == id) return 1u;
    return 0u;
}
static void catalog_preview(void)
{
    uint32_t id = catalog_id(catalog_idx);
    keys_release_all();
    catalog_preview_active = 0u;
    if (id) {
        memset(&catalog_sound, 0, sizeof catalog_sound);
        sound_defaults(&catalog_sound, id);
        memcpy(catalog_sound.snd, cur.line[catalog_layer].s.snd, sizeof catalog_sound.snd);
        catalog_preview_active = 1u;
        part_apply(catalog_layer, &catalog_sound, cur.line[catalog_layer].vol);
    } else if (cur.line[catalog_layer].s.patch) part_apply(catalog_layer, &cur.line[catalog_layer].s, cur.line[catalog_layer].vol);
    ui_dirty = 1u;
}
static void catalog_open(void)
{
    uint32_t id, c;
    catalog_layer = active_line;
    catalog_was_muted = (uint8_t)(ctl_mix_off >> catalog_layer & 1u);
    ctl_mix_off &= ~(1u << catalog_layer);
    id = cur.line[catalog_layer].s.patch;
    catalog_dx_refresh();
    c = lgs_user_patch_slot(id, 0) ? LGS_USER_CATEGORY : patch_cat_of(id);
    catalog_cat = (uint8_t)(c ? c : 2u);
    catalog_idx = 0u;
    for (uint32_t i = 0; i < catalog_count(); i++) if (catalog_id(i) == id && id) { catalog_idx = (uint8_t)i; break; }
    ov = OV_CATALOG;
    catalog_preview();
}
static void catalog_cancel(void)
{
    keys_release_all();
    catalog_preview_active = 0u;
    if (cur.line[catalog_layer].s.patch) part_apply(catalog_layer, &cur.line[catalog_layer].s, cur.line[catalog_layer].vol);
    if (catalog_was_muted) ctl_mix_off |= 1u << catalog_layer;
    catalog_exit_knob_guard = 1u;
    ov = OV_NONE;
    ui_dirty = 1u;
}
static void catalog_confirm(void)
{
    if (!catalog_preview_active) { say("Selecione um timbre", COL_ORG, 1500); return; }
    catalog_preview_active = 0u;
    edit_set_line(catalog_layer, &catalog_sound, 0u);
    if (catalog_was_muted) ctl_mix_off |= 1u << catalog_layer;
    catalog_exit_knob_guard = 1u;
    ov = OV_NONE;
    ui_dirty = 1u;
}
static void catalog_category(int32_t delta)
{
    catalog_cat = (uint8_t)(1 + wrap((int32_t)catalog_cat - 1 + delta, (int32_t)LGS_USER_CATEGORY));
    if (catalog_cat == LGS_USER_CATEGORY) catalog_dx_refresh();
    catalog_idx = 0u;
    catalog_preview();
}
static void catalog_move(int32_t delta, uint32_t pages)
{
    uint32_t n = catalog_count();
    if (!n) return;
    if (pages) {
        uint32_t groups = (n + 15u) / 16u;
        uint32_t group = (uint32_t)wrap((int32_t)(catalog_idx / 16u) + delta, (int32_t)groups);
        uint32_t next = group * 16u + catalog_idx % 16u;
        catalog_idx = (uint8_t)(next < n ? next : n - 1u);
    } else catalog_idx = (uint8_t)wrap((int32_t)catalog_idx + delta, (int32_t)n);
    catalog_preview();
}
static void catalog_pad(uint32_t p)
{
    uint32_t i = (catalog_idx / 16u) * 16u + p;
    if (i < catalog_count()) { catalog_idx = (uint8_t)i; catalog_preview(); }
}
static void catalog_toggle_favorite(void)
{
    uint32_t id = catalog_id(catalog_idx), last = 0u, found = 0u;
    if (!id) { say("Selecione um timbre", COL_ORG, 1500); return; }
    for (uint32_t i = 0; i < LGS_NFAV; i++) {
        if (db.fav[i] == id) { db.fav[i] = 0u; found = 1u; }
        if (db.fav[i]) last = i + 1u;
    }
    if (!found) {
        if (last == LGS_NFAV) { for (last = 0; last < LGS_NFAV && db.fav[last]; last++) ; }
        if (last == LGS_NFAV) { say("Favoritos cheios", COL_ORG, 2000); return; }
        db.fav[last] = id;
    }
    if (catalog_cat == 1u && found) catalog_preview();
    save_request();
    save_ok = found ? "Favorito removido" : "Favorito salvo";
}

static void edit_set_patch(uint32_t l, uint32_t id)
{
    sound_t s;
    memset(&s, 0, sizeof s);
    sound_defaults(&s, id);
    edit_set_line(l, &s, 0);
}

static void sc_open(void)
{
    if (mode == M_PATCH) { sc_bank = kb_bank; sc_slot = pat_pad < 16u ? pat_pad : 0u; }
    else { sc_bank = 0u; sc_slot = cur_slot >= 0 && cur_slot < 16 ? (uint8_t)cur_slot : ps_slot; }
    ov = OV_SC;
    ov_until = fm1_ms + 10000u;
    ui_dirty = 1;
}

static void edit_leave(void)                    /* back to PERFORM, performance already stored or restored */
{
    mode = M_PERF; ov = OV_NONE;
    perf_apply_all();
}

static void sc_confirm(void)
{
    if (mode == M_PATCH) {
        db.fav[sc_bank * 16u + sc_slot] = pat.patch;
    } else {
        uint32_t idx = sc_slot;
        lgs_preset_extra_t extra; preset_extra_defaults(&extra, &cur);
        if (!preset_refs_valid(&cur, &extra)) { say("DX7 unavailable: not saved", COL_RED, 3000); return; }
        db.perf[idx] = cur;
        db.preset_extra[idx] = extra;
        cur_slot = (int8_t)idx;
        fb_bank = sc_bank;
        ps_slot = sc_slot;
    }
    ov = OV_NONE;
    if (mode == M_EDIT) edit_leave();
    save_request();
}

/* ---- knobs --------------------------------------------------------------------------------------- */
static void tweak(uint32_t i, int32_t d)
{
    sound_t *s = ctx_s();
    knob_t k = knob_desc(sound_engine(s), i);
    s->tw[i] = (uint8_t)clampi((int32_t)s->tw[i] + d * (k.range > 20u ? 2 : 1), 0, k.range);
    live_p[ctx_part()].v[k.slot] = s->tw[i];
    bar_set(k.name, s->tw[i], k.range, 0);
}

static int32_t wrap(int32_t v, int32_t n) { return n > 0 ? ((v % n) + n) % n : 0; }

static void tempo_knob(int32_t d)
{
    ctl_tempo = (uint32_t)clampi((int32_t)ctl_tempo + d, 40, 240);
    bar_set_value("BPM", ctl_tempo - 40u, 200, ctl_tempo, 0);
    ui_dirty = 1;
}

static void pat_nav(int32_t dc, int32_t di)
{
    uint32_t n;
    if (dc) { pat_cat = (uint8_t)(1 + wrap((int32_t)pat_cat - 1 + dc, (int32_t)LGS_NCAT)); pat_idx = (uint8_t)(pat_cat == 1u ? fav_first(kb_bank) : 0u); }
    n = pat_cat == 1u ? LGS_NFAV : cat_n[pat_cat];
    if (di) pat_idx = (uint8_t)wrap((int32_t)pat_idx + di, (int32_t)n);
    if (pat_cat == 1u) kb_bank = (uint8_t)(pat_idx >> 4);     /* the bank letter follows the favorites list */
    pat_select();
    ui_dirty = 1;
}

static void edit_knobs(uint32_t k, int32_t d)
{
    lgline_t *l = &cur.line[edit_line];
    if (k == LGS_K1) { keys_release_all(); line_oct_set(l, clampi(line_oct(l) + d, -2, 2)); }
    else if (k == LGS_K2) l->cents = (int16_t)clampi((int32_t)l->cents + d, -100, 100);
    else if (k == LGS_K3) l->pan = (int8_t)clampi((int32_t)l->pan + d, -64, 63);
    else if (k == LGS_K4) { if (d > 0) l->flags |= LF_SUSTAIN; else l->flags &= (uint8_t)~LF_SUSTAIN; }
    else if (k == LGS_K5) { if (d > 0) l->flags |= LF_BEND; else l->flags &= (uint8_t)~LF_BEND; }
    else if (k == LGS_K6) {
        int32_t m = clampi((int32_t)(l->flags >> LF_MOD_SHIFT & 7u) + d, 0, (int32_t)MOD_N - 1);
        l->flags = (uint8_t)((l->flags & ~(7u << LF_MOD_SHIFT)) | (uint32_t)m << LF_MOD_SHIFT);
    }
    line_controls_apply(edit_line, l);
    ui_dirty = 1;
}

/* ---- parameter pages (ARP, ENV, LFO, FILTER ... on their buttons; FX = the global effect units) ---------------------- */
enum { PGX_DRIVE = NPAGE };                     /* the global DRIVE send: type, amount, tone (no patch parameter) */
typedef struct { uint8_t btn; uint8_t n; uint8_t pg[5]; } pgbtn_t;
static const pgbtn_t PGBTN[] = {
    {BTN_ARP, 1, {PG_ARP}},
    {BTN_LFO, 2, {PG_LFO, PG_LFODEST}},
    {BTN_SEL, 5, {PG_OSC1, PG_OSC2, PG_OSCMOD, PG_FILTER, PG_FILTER2}},
    {BTN_ENV, 2, {PG_AENV, PG_FENV}},
    {BTN_GLO, 2, {PG_VOICE, PG_OUTPUT}},
    {BTN_FX, 4, {PG_CHORUS, PG_DELAY, PG_REVERB, PGX_DRIVE}},
};

static uint32_t page_id(void) { return PGBTN[page_btn].pg[page_i]; }
static uint32_t page_is_fx(uint32_t pg) { return pg == PG_CHORUS || pg == PG_DELAY || pg == PG_REVERB || pg == PGX_DRIVE; }

static int page_allowed(uint32_t pg)            /* the borrowed analog slots mean something else under the other engines */
{
    uint32_t e = sound_engine(ctx_s());
    if (page_is_fx(pg)) return mode == M_PATCH || (mode == M_PERF && lgs_three_layers);
    if (e == OBV_DRUMS) return 0;
    return e == OBV_ANALOG || pg == PG_ARP || pg == PG_AENV;
}

static int page_param(uint32_t pg, uint32_t k)  /* the parameter of knob k on a page, -1 none (MIX of the effects is fixed) */
{
    int p;
    if (pg == PGX_DRIVE) return k < 3u ? 100 + (int)k : -1;
    p = PAGE[pg].p[k];
    return p == P_CHO_MIX || p == P_DLY_MIX || p == P_REV_MIX ? -1 : p;
}

static void page_value_text(char *o, int p, uint32_t v)
{
    o[0] = 0;
    if (p == 100) { static const char *const T[4] = {"OVERDRIVE", "DIST", "FUZZ", "CRUSH"}; scat(o, T[v & 3u]); return; }
    if (p >= 100) { scat(o, nb(v, 0)); return; }
    if (PDEF[p].kind == K_ARP) scat(o, ARP_NAME[v % NARPMODE]);
    else if (PDEF[p].kind == K_DIV) scat(o, DIV_NAME[v % NDIV]);
    else if (PDEF[p].kind == K_ONOFF) scat(o, v ? "ON" : "OFF");
    else scat(o, nb(v, 0));
}

static uint32_t page_get(int p)
{
    if (p == 100) return ctl_dv_type;
    if (p == 101) return ctl_dv_amt;
    if (p == 102) return ctl_dv_tone;
    if ((uint32_t)p >= P_CHO_RATE && (uint32_t)p <= P_REV_MIX) return fx_g[(uint32_t)p - P_CHO_RATE];
    return live_p[ctx_part()].v[p];
}

static void page_set(int p, uint32_t v)
{
    if (p == 100) ctl_dv_type = (uint8_t)v;
    else if (p == 101) ctl_dv_amt = (uint8_t)v;
    else if (p == 102) ctl_dv_tone = (uint8_t)v;
    else if ((uint32_t)p >= P_CHO_RATE && (uint32_t)p <= P_REV_MIX) {
        fx_g[(uint32_t)p - P_CHO_RATE] = (uint8_t)v;
        live_p[0].v[p] = (uint8_t)v;
    } else {
        sound_t *s = ctx_s();
        uint32_t i;
        live_p[ctx_part()].v[p] = (uint8_t)v;
        for (i = 0; i < 4u; i++)                        /* a parameter that is also one of K1-K4 keeps them in step */
            if (knob_desc(sound_engine(s), i).slot == (uint32_t)p) s->tw[i] = (uint8_t)v;
    }
}

static void page_knob(uint32_t k, int32_t d)
{
    uint32_t pg = page_id();
    int p = page_param(pg, k);
    uint32_t mx;
    if (p < 0) return;
    mx = p == 100 ? 3u : p >= 100 ? 127u : PDEF[p].max;
    page_set(p, (uint32_t)clampi((int32_t)page_get(p) + d * (mx > 32u ? 2 : 1), 0, (int32_t)mx));
    ui_dirty = 1;
}

static void page_press(uint32_t b)              /* a page button: first press opens, further presses step through the pages, the last leaves */
{
    uint32_t i;
    if (ov != OV_NONE || mode == M_EDIT) return;
    if (b == BTN_FX && mode == M_PERF && lgs_three_layers) {
        if (page_btn >= 0 && page_is_fx(page_id())) { page_btn = -1; fx_focus = -1; }
        else { page_btn = 5; page_i = 0u; fx_focus = -1; }
        ui_dirty = 1u;
        return;
    }
    for (i = 0; i < sizeof PGBTN / sizeof PGBTN[0]; i++) {
        uint32_t fresh = page_btn != (int8_t)i;
        if (PGBTN[i].btn != b) continue;
        if (!fresh) {
            if (++page_i >= PGBTN[i].n) page_btn = -1;
        } else { page_btn = (int8_t)i; page_i = 0; }
        while (page_btn >= 0 && !page_allowed(page_id())) {          /* skip pages this engine cannot use */
            if (++page_i >= PGBTN[page_btn].n) { page_btn = -1; if (fresh) say("Not for this engine", COL_DIM, 1500); }
        }
        ui_dirty = 1;
        return;
    }
}

static void performance_fx_open(int8_t focus)
{
    if (mode != M_PERF || !lgs_three_layers || focus < 0 || focus > 3) return;
    if (focus == 3) focus = -1;
    if (page_btn >= 0 && page_is_fx(page_id()) && fx_focus == focus) {
        if (focus < 0 && page_i < 3u) page_i++;
        else { page_btn = -1; fx_focus = -1; }
        ui_dirty = 1u;
        return;
    }
    fx_focus = focus;
    if (focus >= 0) active_line = (uint8_t)focus;
    page_btn = 5; page_i = 0u;
    fd_reset();
    ui_dirty = 1u;
}

static void performance_send_knob(uint32_t effect, int32_t delta)
{
    static const uint8_t snd_index[4] = {0u, 1u, 3u, 2u};
    uint32_t first, last;
    if (fx_focus > 2 || page_btn != 5 || effect >= 4u) return;
    first = fx_focus < 0 ? 0u : (uint32_t)fx_focus;
    last = fx_focus < 0 ? 2u : first + 1u;
    for (uint32_t p = first; p < last; p++) {
        uint8_t *send = &cur.line[p].s.snd[snd_index[effect]];
        *send = (uint8_t)clampi((int32_t)*send + delta, 0, 127);
        if (cur.line[p].s.patch) part_levels(p, &cur.line[p].s, cur.line[p].vol);
    }
    ui_dirty = 1u;
}

static void performance_fx_reset(void)
{
    static const uint8_t snd_index[4] = {0u, 1u, 3u, 2u};
    if (fx_focus >= 0 && fx_focus < 3) {
        uint32_t layer = (uint32_t)fx_focus;
        memset(cur.line[layer].s.snd, 0, sizeof cur.line[layer].s.snd);
        if (layer == 2u) { cur.line[2].cutoff = 127u; ctl_pad_cutoff = 127u; }
        part_levels(layer, &cur.line[layer].s, cur.line[layer].vol);
    } else for (uint32_t layer = 0; layer < LGS_NLINE; layer++) {
        cur.line[layer].s.snd[snd_index[page_i]] = 0u;
        part_levels(layer, &cur.line[layer].s, cur.line[layer].vol);
    }
    say("NIVEIS REDEFINIDOS", COL_ACC, 1500u); ui_dirty = 1u;
}

static uint32_t nav_pad_release_at[16];
static uint16_t nav_pad_released, nav_pad_seen;
#define NAV_PAD_RELEASE_MS 35u

static void knobs_poll(void)
{
    uint32_t k;
    uint8_t fx_send_edit = 0u;
    int32_t d[7];
    for (k = 0; k < 7u; k++) d[k] = lgs_knob(k);
    if (smk_controller_active && lgs_midi_bridge_ready) {
        int32_t master_delta = fm1_enc_take(LGS_K8);
        if (master_delta && midi_vel_config && !midi_config_saving) { midi_calibration_toggle(); ui_dirty = 1u; }
        else if (master_delta && !midi_vel_config) {
            smk_master = clampi(smk_master + clampi(master_delta, -43, 43) * 24, 0, 1023);
            ui_dirty = 1u;
        }
        if (midi_vel_config && !midi_config_saving) {
            if (d[0]) midi_vel_key = (uint8_t)wrap((int32_t)midi_vel_key + d[0], LGS_VEL_N);
            if (d[1]) midi_vel_pad = (uint8_t)wrap((int32_t)midi_vel_pad + d[1], LGS_VEL_N);
            if (d[2]) midi_global_edit.bend_range = (uint8_t)clampi((int32_t)midi_global_edit.bend_range + d[2], 1, 12);
            if (d[3]) {
                midi_octave_double_edit = (uint8_t)wrap((int32_t)midi_octave_double_edit + d[3], 4);
                lgs_ctl_octave_double_set(&lgs_midi_bridge.controller, midi_octave_double_edit);
            }
            if (d[4]) {
                midi_audio_mono_edit = (uint8_t)wrap((int32_t)midi_audio_mono_edit + d[4], 2);
                smk_midi_audio_mono = midi_audio_mono_edit;
            }
            if (d[0] || d[1] || d[2] || d[3] || d[4]) ui_dirty = 1u;
        } else if (!midi_vel_config) for (k = 0; k < 7u; k++) if (d[k]) {
            lgs_controller_t *c = &lgs_midi_bridge.controller;
            uint32_t before = c->write;
            lgs_ctl_enc(c, k, d[k]);
            if (before != c->write) midi_show_control(MIDI_VIEW_KNOB, k, c->last_cc_value);
        }
        return;
    }
    if (catalog_exit_knob_guard) { catalog_exit_knob_guard = 0u; return; }
    if (ov == OV_CATALOG) {
        if (d[0]) catalog_move(d[0], 0u);
        if (d[1]) catalog_move(d[1], 1u);
        return;
    }
    if (ov == OV_SC) {
        if (mode == M_PATCH && d[5]) { sc_bank = (uint8_t)wrap((int32_t)sc_bank + d[5], 8); ui_dirty = 1; }
        int32_t delta = mode == M_PATCH ? d[6] : d[0];
        if (delta) { sc_slot = (uint8_t)wrap((int32_t)sc_slot + delta, 16); ui_dirty = 1; }
        return;
    }
    if (ov != OV_NONE) return;
    if (mode == M_EDIT) {
        for (k = 0; k < 7u; k++) if (d[k]) edit_knobs(k, d[k]);
        return;
    }
    if (page_btn >= 0) {
        if (mode == M_PERF && lgs_three_layers && page_is_fx(page_id()) && fx_focus >= 0) {
            for (k = 0; k < 4u; k++) if (d[k]) performance_send_knob(k, d[k]);
            if (d[4] && fx_focus == 2) {
                cur.line[2].cutoff = (uint8_t)clampi((int32_t)cur.line[2].cutoff + d[4], 0, 127);
                ctl_pad_cutoff = cur.line[2].cutoff; ui_dirty = 1u;
            }
            return;
        }
        for (k = 0; k < 4u; k++) if (d[k]) {
            if (mode == M_PERF && lgs_three_layers && fx_focus < 0 && page_id() == PG_DELAY && k == 3u) tempo_knob(d[k]);
            else page_knob(k, d[k]);
        }
        if (mode == M_PERF && lgs_three_layers && page_is_fx(page_id())) {
            if (fx_focus < 0 && d[4]) performance_send_knob(page_i, d[4]);
            if (fx_focus < 0 && d[5]) {
                if (d[5] > 0) ctl_fx_disabled &= (uint8_t)~(1u << page_i);
                else ctl_fx_disabled |= (uint8_t)(1u << page_i);
                ui_dirty = 1u;
            }
            fx_send_edit = 1u;
        }
    }
    else if (mode == M_PERF && lgs_three_layers) {
        for (k = 0; k < 3u; k++) if (d[k]) {
            uint32_t start = LGS_NFAV;
            for (uint32_t j = 0; j < LGS_NFAV; j++) if (db.fav[j] == cur.line[k].s.patch && cur.line[k].s.patch) { start = j; break; }
            int32_t idx = start < LGS_NFAV ? (int32_t)start : (d[k] > 0 ? -1 : (int32_t)LGS_NFAV);
            int32_t steps = d[k] > 0 ? d[k] : -d[k], direction = d[k] > 0 ? 1 : -1;
            while (steps-- > 0) {
                uint32_t searched = 0;
                do { idx = wrap(idx + direction, LGS_NFAV); searched++; } while (!performance_patch_available(db.fav[(uint32_t)idx]) && searched < LGS_NFAV);
                if (searched == LGS_NFAV && !performance_patch_available(db.fav[(uint32_t)idx])) break;
            }
            if (idx >= 0 && idx < (int32_t)LGS_NFAV && performance_patch_available(db.fav[(uint32_t)idx])) {
                active_line = (uint8_t)k;
                edit_set_patch(k, db.fav[(uint32_t)idx]);
            }
        }
    } else for (k = 0; k < 4u; k++) if (d[k]) tweak(k, d[k]);
    if (d[4] && !fx_send_edit && !(mode == M_PERF && lgs_three_layers && page_btn < 0)) tempo_knob(d[4]);
    if (mode == M_PATCH) {
        if (d[5] || d[6]) pat_nav(d[5], d[6]);
    }
}

/* ---- keys --------------------------------------------------------------------------------------- */
static uint8_t kb_ext;                          /* the note comes from MIDI: no OCTAVE shift */

static void kb_note(uint32_t on, uint32_t key, uint32_t vel)
{
    uint32_t n, m, p;
    if (key >= 128u) return;
    if (on && !vel) on = 0;
    if (on && !kb_ext) vel = lgs_velocity_key_apply(vel);
    if (on) {
        n = (uint32_t)clampi((int32_t)key + (kb_ext ? 0 : oct_shift * 12), 0, 127);
        m = mode == M_PATCH ? 1u : route_mask(&cur, n);
        if (ov == OV_CATALOG) m = catalog_preview_active ? 1u << catalog_layer : 0u;
        if (held_mask[key]) return;
        held_mask[key] = (uint8_t)m;
        for (p = 0; p < NPART; p++)
            if (m >> p & 1u) {
                uint32_t pn = mode == M_PATCH ? n : (uint32_t)clampi((int32_t)n + line_oct(&cur.line[p]) * 12, 0, 127);   /* the line's own octave */
                held_note[key][p] = (uint8_t)pn;
                note_event_p(p, 1, pn, vel);
            }
        if (m && mode != M_PATCH) {
            for (p = 0; p < NPART && !(m >> p & 1u); p++) ;
            if (!lgs_three_layers && active_line != p && !(mode == M_EDIT)) { active_line = (uint8_t)p; fd_reset(); ui_dirty = 1; }
        }
    } else if (held_mask[key]) {
        for (p = 0; p < NPART; p++)
            if (held_mask[key] >> p & 1u) note_event_p(p, 0, held_note[key][p], 0);
        held_mask[key] = 0;
    }
}

/* ---- pads --------------------------------------------------------------------------------------- */
static uint32_t pad_t[16];
static uint16_t pad_dn;

static void layer_toggle(uint32_t p)
{
    uint32_t k;
    if (p >= 3u || !cur.line[p].s.patch) return;
    if (global_mute_active) { global_mute_active = 0u; global_mute_snapshot = 0u; }
    if (cur.line[p].enabled) {
        for (k = 0; k < 128u; k++) if (held_mask[k] >> p & 1u) {
            note_event_p(p, 0, held_note[k][p], 0);
            held_mask[k] &= (uint8_t)~(1u << p);
        }
        cur.line[p].enabled = 0u;
        lgs_layer_disabled |= (uint8_t)(1u << p);
        ctl_mix_off |= 1u << p;
        say(p == 2u ? "PAD off" : p == 1u ? "EP 2 off" : "EP 1 off", COL_ORG, 1000);
    } else {
        cur.line[p].enabled = 1u;
        lgs_layer_disabled &= (uint8_t)~(1u << p);
        ctl_mix_off &= ~(1u << p);
        say(p == 2u ? "PAD on" : p == 1u ? "EP 2 on" : "EP 1 on", COL_GRN, 1000);
    }
    ui_dirty = 1;
}

static void global_mute_toggle(void)
{
    uint8_t snapshot = 0u;
    if (!global_mute_active) {
        for (uint32_t p = 0; p < 3u; p++) if (cur.line[p].enabled) snapshot |= (uint8_t)(1u << p);
        global_mute_snapshot = snapshot;
        for (uint32_t p = 0; p < 3u; p++) if (cur.line[p].enabled) layer_toggle(p);
        global_mute_active = 1u;
        say("MIX muted", COL_ORG, 1200u);
    } else {
        snapshot = global_mute_snapshot;
        global_mute_active = 0u;
        global_mute_snapshot = 0u;
        for (uint32_t p = 0; p < 3u; p++) if ((snapshot >> p & 1u) && !cur.line[p].enabled) layer_toggle(p);
        say("MIX restored", COL_GRN, 1200u);
    }
    ui_dirty = 1u;
}

static void pad_press(uint32_t p)
{
    if (smk_controller_active && lgs_midi_bridge_ready) {
        nav_pad_seen &= (uint16_t)~(1u << p);
        lgs_ctl_pad(&lgs_midi_bridge.controller, p, pad_vel);
        midi_show_control(MIDI_VIEW_PAD, p, 0u);
        return;
    }
    /* Command pads accept the first touch immediately; a rebound from the
     * same pad is ignored. Drum hits and MIDI pads retain their own handling. */
    if (!(mode == M_PATCH && drum_pads && ov == OV_NONE)) {
        uint32_t bit = 1u << p;
        if ((nav_pad_seen & bit) && (!(nav_pad_released & bit) ||
            fm1_ms - nav_pad_release_at[p] < NAV_PAD_RELEASE_MS)) return;
        nav_pad_seen |= (uint16_t)bit;
        nav_pad_released &= (uint16_t)~bit;
    } else nav_pad_seen &= (uint16_t)~(1u << p);
    if (ov == OV_CHECK && check_latched && p == 15u) {
        lgs_diagnostic_voices = 0u; check_latched = 0u; ov = OV_NONE; ui_dirty = 1u; return;
    }
    if (ov == OV_CHECK) return;
    if (ov == OV_CATALOG) { catalog_pad(p); return; }
    if (ov == OV_SC) {
        if (mode == M_PATCH) { if (p == 0u) sc_confirm(); else if (p == 1u) ov = OV_NONE; }
        ui_dirty = 1; return;
    }
    if (ov == OV_FAVSAVE) {
        if (p == fs_pad) {
            db.fav[kb_bank * 16u + p] = pat.patch;
            save_request();
        }
        ov = OV_NONE;
        ui_dirty = 1;
        return;
    }
    if (mode == M_PATCH && drum_pads) {
        if (fm1_ms - drum_rel_t[p] >= DRUM_PAD_GUARD_MS) note_event_p(0, 1, DRUM_NOTE[p & 7u], DRUM_PAD_VEL);
    } else if (mode == M_PATCH) {
        pad_dn |= (uint16_t)(1u << p);
        pad_t[p] = fm1_ms;
    } else if (mode == M_PERF) {
        if (p < 8u) perf_select(0u, (uint32_t)scene_pad_bank * 8u + p);
        else if (!scene_pad_bank) {
            if (p < 11u) layer_toggle(p - 8u);
            else if (p == 11u) global_mute_toggle();
            else performance_fx_open((int8_t)(p - 12u));
        } else if (p == 15u) {
            check_latched = 1u; ov = OV_CHECK;
            lgs_diagnostic_voices = 1u;
#if OBV_VOICE_HW
            ui_render_peak_us = ui_render_overruns = 0u;
#ifndef OBV_HOST
            mc_worker_peak_ticks = fm1_mc_max_ticks = 0u;
#endif
#endif
            ui_dirty = 1u;
        }
    }
}

static void pad_release(uint32_t p)
{
    if (nav_pad_seen & (1u << p)) {
        nav_pad_release_at[p] = fm1_ms;
        nav_pad_released |= (uint16_t)(1u << p);
    }
    if (smk_controller_active && lgs_midi_bridge_ready) {
        lgs_ctl_pad(&lgs_midi_bridge.controller, p, 0);
        if (midi_view == MIDI_VIEW_PAD && midi_view_index == p) midi_view_time = fm1_ms;
        return;
    }
    if (mode == M_PATCH && drum_pads) {         /* the key path's note-off, so the held list is the same */
        drum_rel_t[p] = fm1_ms;
        note_event_p(0, 0, DRUM_NOTE[p & 7u], 0);
        return;
    }
    if (mode == M_PATCH && ov == OV_NONE && (pad_dn >> p & 1u)) {      /* a tap: load the favorite */
        pad_dn &= (uint16_t)~(1u << p);
        pat_cat = 1;
        pat_idx = (uint8_t)(kb_bank * 16u + p);
        load_from_pad = 1;
        pat_select();
        load_from_pad = 0;
    }
}

static void pads_hold_poll(void)
{
    uint32_t p;
    if (mode != M_PATCH || ov != OV_NONE) return;
    for (p = 0; p < 16u; p++)
        if ((pad_dn >> p & 1u) && fm1_ms - pad_t[p] >= HOLD_MS) {
            pad_dn &= (uint16_t)~(1u << p);
            fs_pad = (uint8_t)p;
            ov = OV_FAVSAVE;
            ov_until = fm1_ms + 5000u;
            ui_dirty = 1;
        }
}

/* ---- buttons ------------------------------------------------------------------------------------ */
static uint32_t kb_t, fb_t;
static uint8_t kb_dn, fb_dn, kb_sup, fb_sup;
static uint8_t perf_combo_pending, perf_combo_fired;
static uint32_t perf_combo_since;
static uint32_t midi_saved_mix_off;

static void midi_velocity_config_open(void)
{
    midi_vel_key = lgs_midi_bridge.controller.profile.key_curve;
    midi_vel_pad = lgs_midi_bridge.controller.profile.pad_curve;
    midi_global_edit = db.midi_global;
    midi_octave_double_edit = lgs_midi_bridge.controller.octave_double;
    midi_audio_mono_edit = smk_midi_audio_mono;
    midi_calibrating = midi_cal_failed = midi_config_saving = midi_config_error = 0u;
    midi_vel_config = 1u;
    ui_dirty = 1u;
}

static void midi_velocity_config_close(void)
{
    lgs_ctl_octave_double_set(&lgs_midi_bridge.controller, (db.theme >> 21) & 3u);
    smk_midi_audio_mono = (uint8_t)((db.theme >> 23) & 1u);
    midi_vel_key = lgs_midi_bridge.controller.profile.key_curve;
    midi_vel_pad = lgs_midi_bridge.controller.profile.pad_curve;
    midi_calibrating = 0u;
    midi_vel_config = 0u;
    ui_dirty = 1u;
}

static void midi_calibration_toggle(void)
{
    uint32_t pitch = fm1_in.wheel[0], mod = fm1_in.wheel[1];
    if (!midi_calibrating) {
        if (fm1_in.frames < 300u || !pitch || !mod) { midi_cal_failed = 1u; return; }
        memset(&midi_cal_capture, 0, sizeof midi_cal_capture);
        midi_cal_capture.pitch_center = midi_cal_capture.pitch_low = midi_cal_capture.pitch_high = (uint16_t)pitch;
        midi_cal_capture.mod_low = midi_cal_capture.mod_high = (uint16_t)mod;
        midi_calibrating = 1u; midi_cal_failed = 0u;
        lgs_ctl_pitch14(&lgs_midi_bridge.controller, 8192u, 0u);
    } else {
        midi_calibrating = 0u;
        if (midi_cal_capture.pitch_center - midi_cal_capture.pitch_low < 20u ||
            midi_cal_capture.pitch_high - midi_cal_capture.pitch_center < 20u ||
            midi_cal_capture.mod_high - midi_cal_capture.mod_low < 40u) { midi_cal_failed = 1u; return; }
        midi_global_edit.pitch_center = midi_cal_capture.pitch_center;
        midi_global_edit.pitch_low = midi_cal_capture.pitch_low;
        midi_global_edit.pitch_high = midi_cal_capture.pitch_high;
        midi_global_edit.mod_low = midi_cal_capture.mod_low;
        midi_global_edit.mod_high = midi_cal_capture.mod_high;
        midi_global_edit.calibrated = 1u; midi_cal_failed = 0u;
    }
}

static void midi_global_save(void)
{
    if (midi_config_saving) return;
    if (midi_calibrating || midi_cal_failed) { midi_cal_failed = 1u; ui_dirty = 1u; return; }
    midi_theme_before = db.theme; midi_slot_before = db.midi_profile_selected;
    midi_global_before = db.midi_global; midi_profile_before = db.midi_profiles[midi_profile_active_slot];
    midi_controller_before = lgs_midi_bridge.controller.profile;
    midi_pitch_before = smk_pitch_calibration;
    db.theme = (db.theme & ~((3u << 17) | (3u << 19) | (3u << 21) | (1u << 23))) | ((uint32_t)midi_vel_key << 17) | ((uint32_t)midi_vel_pad << 19) | ((uint32_t)midi_octave_double_edit << 21) | ((uint32_t)midi_audio_mono_edit << 23);
    lgs_midi_bridge.controller.profile.key_curve = midi_vel_key;
    lgs_midi_bridge.controller.profile.pad_curve = midi_vel_pad;
    db.midi_profile_selected = midi_profile_active_slot;
    db.midi_profiles[midi_profile_active_slot].key_curve = midi_vel_key;
    db.midi_profiles[midi_profile_active_slot].pad_curve = midi_vel_pad;
    db.midi_global = midi_global_edit;
    if (db.midi_global.calibrated) {
        smk_pitch_calibration.pc = db.midi_global.pitch_center;
        smk_pitch_calibration.plo = db.midi_global.pitch_low;
        smk_pitch_calibration.phi = db.midi_global.pitch_high;
        smk_pitch_calibration.drift_ms = fm1_ms;
    }
    lgs_velocity_curves_set(midi_vel_key, midi_vel_pad);
    midi_rpn_pending = 1u;
    midi_config_saving = 1u; midi_config_error = 0u; midi_save_started = fm1_ms;
    save_request();
    ui_dirty = 1u;
}

static void controller_mode_set(uint32_t midi, uint32_t persist)
{
    midi = midi != 0;
    if (midi == (smk_controller_active != 0) || !lgs_midi_bridge_ready) return;
    if (!midi && midi_vel_config) midi_velocity_config_close();
    if (!midi) lgs_midi_audio_diag_active = 0u;
    if (midi) {
        keys_release_all();
        midi_saved_mix_off = ctl_mix_off;
        ctl_mix_off |= 15u;
        lgs_ctl_mode(&lgs_midi_bridge.controller, 1u);
        (void)lgs_ctl_key_rebase(&lgs_midi_bridge.controller, midi_key_base_for_oct(oct_shift));
        lgs_ctl_pedal(&lgs_midi_bridge.controller, pedal_down);
        for (uint32_t f = 0; f < 4u; f++) lgs_ctl_fader(&lgs_midi_bridge.controller, f, fm1_in.fader[f]);
        midi_rpn_pending = 1u;
        midi_view = MIDI_VIEW_HOME;
        smk_controller_active = 1u;
        db.theme &= ~LGS_BOOT_SYNTH_BIT;
    } else {
        lgs_ctl_mode(&lgs_midi_bridge.controller, 0u);
        smk_controller_active = 0u;
        ctl_ext_quarter = 0u; ctl_arp_restart = 0u;
        ctl_mix_off = midi_saved_mix_off;
        db.theme |= LGS_BOOT_SYNTH_BIT;
        if (mode != M_PERF) enter_perf();    /* SYNTH MODE opens the three-layer performance surface */
        else { lgs_three_layers = 1u; ui_dirty = 1; }
    }
    if (persist) {
        if (midi) db.theme &= ~LGS_BOOT_SYNTH_BIT;
        else db.theme |= LGS_BOOT_SYNTH_BIT;
        if (lgs_store_valid) save_request(); /* don't initialize an unknown bank just to save a mode toggle */
    }
    ui_dirty = 1;
}

static void chord_action(void)
{
    if (mode != M_EDIT && ov == OV_NONE) enter_edit();
    ui_dirty = 1;
}

static void panel_chord(void)
{
    kb_sup = fb_sup = 1u;
    if (mode == M_PERF && ov == OV_NONE) {
        perf_combo_pending = 1u;
        perf_combo_fired = 0u;
        perf_combo_since = fm1_ms;
    } else chord_action();
}

static void performance_scene_bank_toggle(void)
{
    if (mode != M_PERF || ov != OV_NONE) return;
    scene_pad_bank ^= 1u;
    ui_dirty = 1u;
}

static void kb_single(void)
{
    if (ov == OV_CATALOG) { catalog_confirm(); return; }
    if (ov != OV_NONE) { ov = OV_NONE; ui_dirty = 1; return; }
    if (mode == M_EDIT) return;
    else if (mode == M_PERF) catalog_open();
    else if (mode != M_PATCH) enter_patch();
    else {                                       /* next bank: the list jumps to its first favorite and loads it */
        kb_bank = (uint8_t)((kb_bank + 1u) & 7u);
        pat_cat = 1;
        pat_idx = (uint8_t)fav_first(kb_bank);
        pat_select();
    }
    ui_dirty = 1;
}

static void fb_single(void)
{
    if (ov == OV_CATALOG) { catalog_cancel(); return; }
    if (ov != OV_NONE) { ov = OV_NONE; ui_dirty = 1; return; }
    if (mode == M_EDIT) return;
    else if (mode != M_PERF) enter_perf();
    ui_dirty = 1;
}

static void arrows(int32_t d)
{
    if (mode != M_EDIT && ov == OV_NONE) {
        if (mode == M_PATCH) pat_nav(d, 0);
        else if (mode == M_PERF) {
            if (page_btn < 0) active_line = (uint8_t)wrap((int32_t)active_line + d, LGS_NLINE);
        }
        else perf_select(0u, (uint32_t)wrap((int32_t)ps_slot + d, 16));
    }
    ui_dirty = 1;
}

static void synth_octave_buttons(uint32_t e)
{
    if (!((e >> BTN_OCT_DOWN & 1u) || (e >> BTN_OCT_UP & 1u))) return;
    keys_release_all();
    {
        if ((e >> BTN_OCT_DOWN & 1u) && (e >> BTN_OCT_UP & 1u)) oct_shift = 0;
        else oct_shift = (int8_t)clampi(oct_shift + ((e >> BTN_OCT_UP & 1u) ? 1 : -1), -2, 2);
        bar_set("OCTAVE", (uint32_t)(oct_shift + 2), 4, 0);
    }
}

static void buttons_poll(void)
{
    uint32_t rel, e = fm1_input_edges(&rel);
    static uint32_t patch_hold_since;
    static uint8_t patch_hold_pending, patch_hold_fired;
    static uint32_t fx_reset_since;
    static uint8_t fx_reset_pending;
    static uint8_t fx_reset_page;
    static int8_t fx_reset_focus;
    uint8_t fx_reset_context = !smk_controller_active && mode == M_PERF && lgs_three_layers && ov == OV_NONE && page_btn >= 0 && page_is_fx(page_id());
    if ((e >> BTN_PLAY & 1u) && fx_reset_context) { fx_reset_since = fm1_ms; fx_reset_pending = 1u; fx_reset_page = page_i; fx_reset_focus = fx_focus; }
    if (fx_reset_pending && (!fx_reset_context || page_i != fx_reset_page || fx_focus != fx_reset_focus || !(fm1_in.buttons >> BTN_PLAY & 1u))) fx_reset_pending = 0u;
    if (fx_reset_pending && fm1_ms - fx_reset_since >= 1000u) { fx_reset_pending = 0u; performance_fx_reset(); }
    if (splash_until && e) { splash_until = 0; ui_dirty = 1; }
    if (smk_controller_active && (e >> BTN_GLO & 1u) && ov == OV_NONE && !midi_config_saving) {
        lgs_midi_audio_diag_active = 0u;
        if (midi_vel_config) midi_velocity_config_close(); else midi_velocity_config_open();
    }
    if (smk_controller_active && !midi_vel_config && (e >> BTN_REC & 1u) && ov == OV_NONE)
        midi_diag_toggle();
    if (e >> BTN_HOME & 1u) { patch_hold_since = fm1_ms; patch_hold_pending = 1u; patch_hold_fired = 0; }
    if (patch_hold_pending && !patch_hold_fired && (fm1_in.buttons >> BTN_HOME & 1u) &&
        fm1_ms - patch_hold_since >= 1000u && ov == OV_NONE && !midi_config_saving) {
        controller_mode_set(!smk_controller_active, 1u);
        patch_hold_fired = 1u;
        ui_dirty = 1u;
    }
    if (rel >> BTN_EDIT & 1u) {
        if (smk_controller_active && ov == OV_NONE && !midi_config_saving) {
            if (midi_vel_config) midi_global_save();
        } else if (!smk_controller_active && mode == M_EDIT && ov == OV_NONE) {
            mode = M_PERF; active_line = edit_line; fd_reset(); ui_dirty = 1;
        } else if (!smk_controller_active && mode == M_PERF && ov == OV_NONE && page_btn < 0) {
            enter_edit();
        }
    }
    if (rel >> BTN_HOME & 1u) {
        if (patch_hold_pending && !patch_hold_fired && !smk_controller_active && ov == OV_NONE) {
            if (mode == M_PATCH && sound_engine(&pat) == OBV_DRUMS) {
                drum_pads = !drum_pads;
                say(drum_pads ? "Pads: drum hits" : "Pads: favorites", COL_ACC, 1500);
            } else if (mode == M_PATCH) say("Not a drum kit", COL_DIM, 1500);
            ui_dirty = 1u;
        }
        patch_hold_pending = patch_hold_fired = 0u;
    }
    if (smk_controller_active) {
        if (midi_vel_config) return;
        if (e >> BTN_KNOB_BANK & 1u) {
            lgs_ctl_knob_bank(&lgs_midi_bridge.controller, !lgs_midi_bridge.controller.knob_bank);
            ui_dirty = 1u;
        }
        if (e >> BTN_FADER_BANK & 1u) {
            lgs_ctl_fader_bank(&lgs_midi_bridge.controller, !lgs_midi_bridge.controller.fader_bank);
            ui_dirty = 1u;
        }
        if ((e >> BTN_OCT_DOWN & 1u) || (e >> BTN_OCT_UP & 1u)) {
            int next = (e >> BTN_OCT_DOWN & 1u) && (e >> BTN_OCT_UP & 1u) ? 0 :
                       clampi(oct_shift + ((e >> BTN_OCT_UP & 1u) ? 1 : -1), midi_oct_min(), midi_oct_max());
            oct_shift = (int8_t)next;
            (void)lgs_ctl_key_rebase(&lgs_midi_bridge.controller, midi_key_base_for_oct(next));
            bar_set("OCTAVE", (uint32_t)(next + 2), 4, 0);
        }
        return;
    }
    if (e >> BTN_KNOB_BANK & 1u) { kb_dn = 1; kb_t = fm1_ms; if (fb_dn && !kb_sup && !fb_sup && fm1_ms - fb_t <= CHORD_MS) panel_chord(); }
    if (e >> BTN_FADER_BANK & 1u) { fb_dn = 1; fb_t = fm1_ms; if (kb_dn && !kb_sup && !fb_sup && fm1_ms - kb_t <= CHORD_MS) panel_chord(); }
    if (rel >> BTN_KNOB_BANK & 1u) { if (kb_dn && !kb_sup) kb_single(); kb_dn = 0; if (!fb_dn) kb_sup = fb_sup = 0; }
    if (rel >> BTN_FADER_BANK & 1u) { if (fb_dn && !fb_sup) fb_single(); fb_dn = 0; if (!kb_dn) kb_sup = fb_sup = 0; }
    if (perf_combo_pending) {
        uint32_t both = (1u << BTN_KNOB_BANK) | (1u << BTN_FADER_BANK);
        if (!perf_combo_fired && (fm1_in.buttons & both) == both && fm1_ms - perf_combo_since >= HOLD_MS) {
            perf_combo_fired = 1u;
            perf_combo_pending = 0u;
            /* A long hold has no action on the performance screen. */
        } else if ((fm1_in.buttons & both) != both) {
            if (!perf_combo_fired) performance_scene_bank_toggle();
            perf_combo_pending = 0u;
            if (!kb_dn && !fb_dn) kb_sup = fb_sup = 0u;
        }
    }
    if (ov == OV_CATALOG) {
        if (e >> BTN_LEFT & 1u) catalog_category(-1);
        if (e >> BTN_RIGHT & 1u) catalog_category(1);
        if (e >> BTN_REC & 1u) catalog_toggle_favorite();
        synth_octave_buttons(e);
        return;
    }
    if (ov == OV_SC && mode != M_PATCH) {
        if (e >> BTN_SAVE & 1u) { ov = OV_NONE; ui_dirty = 1u; }
        else if (e >> BTN_ENV & 1u) sc_confirm();
        return;
    }
    if (kb_dn && !kb_sup && !fb_dn && ov == OV_NONE && fm1_ms - kb_t >= PANEL_MS) { ov = OV_CHECK; kb_sup = 1; ui_dirty = 1; }   /* KNOB BANK held: panel check */
    { static const uint8_t PB[6] = {BTN_ARP, BTN_LFO, BTN_SEL, BTN_ENV, BTN_GLO, BTN_FX}; uint32_t q; for (q = 0; q < 6u; q++) if (e >> PB[q] & 1u) page_press(PB[q]); }
    if (e >> BTN_LEFT & 1u) arrows(-1);
    if (e >> BTN_RIGHT & 1u) arrows(1);
    synth_octave_buttons(e);
    if (e >> BTN_SAVE & 1u) { if (ov == OV_NONE) sc_open(); else if (ov == OV_SC) { ov = OV_NONE; ui_dirty = 1; } }
}

static void ov_timers(void)
{
    if (ov != OV_CHECK) { check_latched = 0u; lgs_diagnostic_voices = 0u;
#if !defined(OBV_HOST) || defined(LGS_MC_HOST_TEST)
        mc_debug_split = 0u;
#endif
    }
    if (splash_until && (int32_t)(fm1_ms - splash_until) >= 0) { splash_until = 0; ui_dirty = 1; }
    if (ov == OV_CHECK) {                       /* live values while KNOB BANK stays down */
        static uint32_t last;
        if (!kb_dn && !check_latched) { ov = OV_NONE; ui_dirty = 1; }
        else if (fm1_ms - last >= 100u) { last = fm1_ms; ui_dirty = 1; }
    } else if (ov != OV_NONE && ov != OV_CATALOG && (int32_t)(fm1_ms - ov_until) >= 0) { ov = OV_NONE; ui_dirty = 1; }
#if !defined(OBV_HOST) || defined(LGS_MC_HOST_TEST)
    mc_jobs_session_set(ov == OV_CHECK);
#endif
    if (mq_on) {                                /* a scrolling row: the next frame of it */
        static uint32_t mq_last;
        if (fm1_ms - mq_last >= 66u) { mq_last = fm1_ms; ui_dirty = 1; }
    }
    if (msg_until && (int32_t)(fm1_ms - msg_until) >= 0) { msg_until = 0; msg[0] = 0; ui_dirty = 1; }
    if (bar_until && (int32_t)(fm1_ms - bar_until) >= 0) { bar_until = 0; bar[0] = 0; ui_dirty = 1; }
}

/* ---- screens ------------------------------------------------------------------------------------ */
static void rows_tweaks(void)
{
    const sound_t *s = ctx_s();
    uint32_t i;
    for (i = 0; i < 2u; i++) {
        char *o = row_t[9u + i];
        o[0] = 0;
        scat(o, knob_desc(sound_engine(s), i * 2u).name); scat(o, " "); scat(o, nb(s->tw[i * 2u], 0));
        scat(o, "   ");
        scat(o, knob_desc(sound_engine(s), i * 2u + 1u).name); scat(o, " "); scat(o, nb(s->tw[i * 2u + 1u], 0));
        row_c[9u + i] = COL_DIM;
    }
}

static const char *engine_label(uint32_t e)
{
    return e == OBV_DRUMS ? "Drum Engine" : e == OBV_FM2 ? "4-Op FM Engine" : e == OBV_ORG ? "Organ Engine" : e == OBV_SP ? "Sample Engine" : e == OBV_FM6 ? "6-Op FM Engine" : e == OBV_VOC ? "Vocal Engine" : "Synth Engine";
}

static void rows_footer(void)
{
    char *o = row_t[11];
    o[0] = 0;
    scat(o, engine_label(sound_engine(ctx_s())));
    scat(o, "   ");
    scat(o, nb(ctl_tempo, 0));
    scat(o, " BPM");
    row_c[11] = COL_DIM;
    if (msg[0]) { rowf(mode == M_PERF ? 10 : 8, msg_c, msg, 0, 0, 0); }
    else if (bar[0]) { rowf(mode == M_PERF ? 10 : 8, COL_ACC, bar, 0, 0, 0); }
    else if (mode == M_PATCH) { if (drum_pads) rowf(8, COL_DIM, "Pads play the drum kit", 0, 0, 0); }
}

static void screen_patch(void)
{
    uint32_t n = pat_cat == 1u ? LGS_NFAV : cat_n[pat_cat], first, i;
    const lgs_patch_t *cp = pat_by_id(pat.patch);
    if (drum_pads) rowf(0, COL_WHITE, "[PATCH] Drum pads", 0, 0, 0);
    else rowf(0, COL_WHITE, "[PATCH] Bank ", bk(kb_bank), pat_pad < 16u ? " - " : 0, pat_pad < 16u ? nb(pat_pad + 1u, 0) : 0);
    if (cp) rowf(1, COL_ACC, LGS_CAT_NAME[cp->cat], " - ", nb(cp->id, 3), "");
    else if (lgs_user_patch_slot(pat.patch, 0)) rowf(1, COL_ACC, "DX7 USER ", nb(pat.patch - LGS_USER_PATCH_BASE + 1u, 2), 0, 0);
    if (cp) { scat(row_t[1], " - "); scat(row_t[1], pshow(cp)); }
    first = pat_idx < 2u ? 0u : pat_idx - 2u;
    if (n > 5u && first > n - 5u) first = n - 5u;
    rowf(2, COL_DIM, LGS_CAT_NAME[pat_cat], " (", nb(n, 0), ")");
    for (i = 0; i < 5u && first + i < n; i++) {
        uint32_t k = first + i;
        char *o = row_t[3u + i];
        o[0] = 0;
        scat(o, k == pat_idx ? "> " : "  ");
        if (pat_cat == 1u) {
            scat(o, "F"); scat(o, nb(k + 1u, 3)); scat(o, " ");
            scat(o, db.fav[k] ? pname(db.fav[k]) : "-");
        } else {
            scat(o, nb(LGS_PATCH[cat_first[pat_cat] + k].id, 3)); scat(o, " ");
            scat(o, LGS_PATCH[cat_first[pat_cat] + k].name);
        }
        row_c[3u + i] = k == pat_idx ? COL_WHITE : COL_DIM;
    }
    rows_tweaks();
}

static uint8_t line_meter[LGS_NLINE];           /* 0..4: how loud each line is sounding (PERFORM) */
static uint32_t meter_t;

static void meters_poll(void)
{
    uint32_t i;
    if (mode != M_PERF || ov != OV_NONE || page_btn >= 0 || fm1_ms - meter_t < 80u) return;
    meter_t = fm1_ms;
    for (i = 0; i < LGS_NLINE; i++) {
        uint32_t pk = ui_trk_peak[i], n = (pk > METER_T0) + (pk > METER_T1) + (pk > METER_T2) + (pk > METER_T3);
        ui_trk_peak[i] = 0;
        if (n < line_meter[i] && line_meter[i] - n > 1u) n = line_meter[i] - 1u;
        if (n != line_meter[i]) { line_meter[i] = (uint8_t)n; ui_dirty = 1; }
    }
}

static void screen_perf(void)
{
    uint32_t i, idx = ps_slot;
    rowf(0, COL_WHITE, "[PERFORMANCE] Scene ", nb(ps_slot + 1u, 0), " / 16", 0);
    if (!perf_filled(&db.perf[idx])) {
        if (cur_slot >= 0) rowf(1, COL_RED, "(empty scene) current: ", nb((uint32_t)cur_slot + 1u, 0), 0, 0);
        else rowf(1, COL_RED, "(empty scene)", 0, 0, 0);
    }
    else if ((int32_t)idx != cur_slot) rowf(1, COL_ORG, "loading...", 0, 0, 0);
    else rowf(1, COL_DIM, scene_pad_bank ? "Pad bank 2: scenes 9-16" : "Pad bank 1: scenes 1-8", 0, 0, 0);
    rowf(2, COL_DIM, scene_pad_bank ? "PAD BANK 2" : "PAD BANK 1", 0, 0, 0);
    for (i = 0; i < 3u; i++) {
        char *o = row_t[3u + i * 2u];
        o[0] = 0;
        o[0] = i == active_line ? '>' : ' ';
        o[1] = cur.line[i].s.patch && line_meter[i] ? ".:+#"[line_meter[i] - 1u] : ' ';   /* how loud the line sounds */
        o[2] = ' '; o[3] = 0;
        scat(o, i == 0u ? "EP1 " : i == 1u ? "EP2 " : "PAD ");
        scat(o, performance_name(i));
        scat(o, cur.line[i].enabled ? "  ON" : " OFF");
        row_c[3u + i * 2u] = cur.line[i].enabled ? COL_WHITE : COL_DIM;
        o = row_t[4u + i * 2u]; o[0] = 0; row_c[4u + i * 2u] = COL_ACC;
        scat(o, "VOL "); scat(o, nb(cur.line[i].vol, 0));
    }
}

static void screen_edit(void)
{
    const lgline_t *l = &cur.line[edit_line];
    static const char *const mod_names[MOD_N] = {"DEFAULT", "OFF", "FILTER", "BRIGHT", "SWELL", "REVERB"};
    rowf(0, COL_WHITE, "EDIT | ", edit_line == 0u ? "EP1" : edit_line == 1u ? "EP2" : "PAD", 0, 0);
    rowf(1, COL_ACC, l->s.patch ? pname(l->s.patch) : "---", 0, 0, 0);
    rowf(2, COL_WHITE, "K1 OCT: ", snb(line_oct(l)), 0, 0);
    rowf(3, COL_WHITE, "K2 FINE: ", snb(l->cents), 0, 0);
    rowf(4, COL_WHITE, "K3 PAN: ", snb(l->pan), 0, 0);
    rowf(5, COL_WHITE, "K4 SUSTAIN: ", l->flags & LF_SUSTAIN ? "ON" : "OFF", 0, 0);
    rowf(6, COL_WHITE, "K5 BEND: ", l->flags & LF_BEND ? "ON" : "OFF", 0, 0);
    rowf(7, COL_WHITE, "K6 MOD: ", mod_names[(l->flags >> LF_MOD_SHIFT & 7u) % MOD_N], 0, 0);
    rowf(11, COL_ACC, "SAIR: PARA", 0, 0, 0);
}

static void screen_sc(void)
{
    char *o;
    rowf(0, COL_WHITE, mode == M_PATCH ? "SAVE FAVORITE" : "SAVE PERFORMANCE", 0, 0, 0);
    if (mode == M_PATCH) rowf(2, COL_ACC, "K6 Bank: ", bk(sc_bank), 0, 0);
    else rowf(2, COL_ACC, "16-scene library", 0, 0, 0);
    rowf(3, COL_ACC, mode == M_PATCH ? "K7 Slot: " : "K1 Destino: ", nb(sc_slot + 1u, 0), 0, 0);
    o = row_t[5];
    o[0] = 0;
    row_c[5] = COL_ORG;
    if (mode == M_PATCH) {
        uint32_t d = db.fav[sc_bank * 16u + sc_slot];
        if (d) { scat(o, "Overwrites: "); scat(o, pname(d)); } else scat(o, "Empty slot");
    } else {
        const perf_t *d = &db.perf[sc_slot];
        if (perf_filled(d)) {
            scat(o, "Overwrites:");
            for (uint32_t p = 0; p < 3u; p++) {
                const lgline_t *l = &d->line[p];
                rowf(6u + p, COL_WHITE, p == 0u ? "EP1: " : p == 1u ? "EP2: " : "PAD: ", l->s.patch ? pname(l->s.patch) : "---", l->s.patch ? (l->enabled ? " ON" : " OFF") : "", 0);
            }
        } else scat(o, "Empty slot");
    }
    if (msg[0]) rowf(9, msg_c, msg, 0, 0, 0);
    rowf(10, COL_ACC, mode == M_PATCH ? "Pad1 OK    Pad2 cancel" : "CHORD SALVAR   BT CANCELAR", 0, 0, 0);
}

static void screen_favsave(void)
{
    uint32_t f = kb_bank * 16u + fs_pad;
    const lgs_patch_t *old = db.fav[f] ? pat_by_id(db.fav[f]) : 0, *now = pat_by_id(pat.patch);
    rowf(1, COL_WHITE, old ? "Overwrite favorite " : "Save to favorite ", nb(f + 1u, 0), "?", 0);
    if (old) rowf(3, COL_DIM, "now:  ", pshow(old), 0, 0);
    rowf(4, COL_ACC, "with: ", now ? pshow(now) : "-", 0, 0);
    rowf(6, COL_WHITE, "Press the same pad to save", 0, 0, 0);
    rowf(7, COL_DIM, "(5 s: cancel)", 0, 0, 0);
}

#ifndef OBV_HOST
/* Stack high-water marks for the panel check: the unused part of each stack is painted at start-up (interrupts off, below the
 * live stack pointer) and the lowest word that no longer holds the pattern is the deepest use. */
extern char _ustack_top[];                      /* app.ld (fm1_guard.h declares the others) */
#define STACK_PAT 0xA5A5A5A5u
#define STACK_KEEP 1024u                       /* the top of the stack is not painted: it may be in use right now */
static void stack_paint(void)
{
    char here;
    uint32_t *p;
    fm1_irq_off();
    for (p = (uint32_t *)(void *)_sstack_lo; (char *)p < _sstack_top - STACK_KEEP; p++) *p = STACK_PAT;
    for (p = (uint32_t *)(void *)_ustack_lo; (char *)p < &here - STACK_KEEP; p++) *p = STACK_PAT;
    fm1_irq_on();
}
static uint32_t stack_used(const char *lo, const char *top)    /* bytes from the top to the deepest word touched */
{
    const uint32_t *p = (const uint32_t *)(const void *)lo;
    while ((const char *)p < top && *p == STACK_PAT) p++;
    return (uint32_t)(top - (const char *)p);
}
#endif

static const char *hex(uint32_t v)
{
    static char b[12];
    uint32_t i;
    for (i = 0; i < 8u; i++) b[i] = "0123456789ABCDEF"[v >> (28u - 4u * i) & 15u];
    b[8] = 0;
    return b + (v > 0xFFFFu ? 0 : 4);
}

static uint32_t audio_deadline_pct(uint32_t us, uint32_t budget)
{
    return budget ? (us / budget) * 100u + ((us % budget) * 100u + budget / 2u) / budget : 0u;
}

static void lgs_debug_u21(uint8_t *out, uint32_t value)
{
    if (value > 0x1fffffu) value = 0x1fffffu;
    for (uint32_t i = 0; i < 3u; i++) out[i] = (uint8_t)((value >> (7u * i)) & 127u);
}

/* Main-loop sample: audio may advance while it is read. No engine or flash state is changed. */
static void lgs_debug_snapshot(uint8_t out[31], uint32_t transaction)
{
    memset(out, 0, 31u);
    out[0] = (uint8_t)transaction; out[1] = 1u; out[2] = lgs_diagnostic_voices;
    out[3] = (uint8_t)lgs_voice_limit(); out[4] = pedal_down != 0u;
    out[5] = ctl_sustain != 0u; out[6] = (uint8_t)(ctl_hold & 7u);
    for (uint32_t i = 0; i < NV; i++) {
        uint32_t p = vc[i].part;
        if (p >= 3u || (!vc[i].gate && vc[i].ae.stage == E_IDLE)) continue;
        out[7u + p]++;
        if (vc[i].gate) out[10u + p]++; else out[13u + p]++;
    }
    for (uint32_t p = 0; p < 3u; p++) {
        uint32_t count = nheld[p] < NHELD ? nheld[p] : NHELD;
        for (uint32_t i = 0; i < count; i++) if (held[p][i].phys) out[28u + p]++;
    }
#if OBV_VOICE_HW
    lgs_debug_u21(out + 16u, ui_render_us); lgs_debug_u21(out + 19u, ui_render_peak_us);
    lgs_debug_u21(out + 22u, ui_render_budget_us); lgs_debug_u21(out + 25u, ui_render_overruns);
#endif
}

static void screen_check(void)
{
    uint32_t i, n = 0, gated = 0, parts[NPART] = {0};
    rowf(0, COL_WHITE, "DIAGNOSTICO AUDIO v", APP_VER, 0, 0);
#ifndef OBV_HOST
    uint32_t budget = ui_render_budget_us, current = ui_render_us, peak = ui_render_peak_us;
    uint32_t current_pct = audio_deadline_pct(current, budget);
    uint32_t peak_pct = audio_deadline_pct(peak, budget);
    rowf(1, COL_DIM, "Prazo audio: ", nb(budget, 0), " us", 0);
    rowf(2, COL_ACC, "Atual: ", nb(current_pct, 0), "% do prazo", 0);
    rowf(3, peak_pct >= 90u ? COL_ORG : COL_ACC, "Pico: ", nb(peak_pct, 0), "% do prazo", 0);
    rowf(4, COL_DIM, "Pico: ", nb(peak, 0), " us", 0);
    rowf(5, ui_render_overruns ? COL_RED : COL_ACC, "Atrasos: ", nb(ui_render_overruns, 0), 0, 0);
#else
    rowf(1, COL_DIM, "Audio: somente no SMK", 0, 0, 0);
#endif
    for (i = 0; i < NV; i++) if (vc[i].gate || vc[i].ae.stage != E_IDLE) {
        n++;
        gated += vc[i].gate != 0u;
        if (vc[i].part < NPART) parts[vc[i].part]++;
    }
    rowf(6, COL_ACC, "Vozes: ", nb(n, 0), " / ", nb(lgs_voice_limit(), 0));
    row_t[7][0] = 0; row_c[7] = COL_ACC;
    scat(row_t[7], "EP1 "); scat(row_t[7], nb(parts[0], 0));
    scat(row_t[7], " EP2 "); scat(row_t[7], nb(parts[1], 0));
    scat(row_t[7], " PAD "); scat(row_t[7], nb(parts[2], 0));
    rowf(8, COL_DIM, "Ativas ", nb(gated, 0), "  Release ", nb(n - gated, 0));
    rowf(9, COL_ACC, "Pedal: ", pedal_down ? "PRESSIONADO" : "SOLTO", 0, 0);
#ifndef OBV_HOST
    if (fm1_mc_on) rowf(10, COL_ACC, "CPU2 pronto | blocos ", nb(mc_jobs, 0), 0, 0);
    else rowf(10, COL_ORG, "CPU2 indisponivel ", nb(fm1_mc_lost, 0), 0, 0);
#else
    rowf(10, COL_DIM, "Tempo audio, nao CPU total", 0, 0, 0);
#endif
    rowf(11, COL_DIM, check_latched ? "Pad 16: voltar / zerar" : "Solte KNOB BANK para sair", 0, 0, 0);
}

static void screen_page(void)
{
    uint32_t pg = page_id(), k;
    const char *title = pg == PGX_DRIVE ? "DRIVE (global)" : PAGE[pg].title;
    char *o;
    rowf(0, COL_WHITE, mode == M_PATCH ? "[PATCH] " : "[PERFORM] ", title, 0, 0);
    if (page_is_fx(pg) && mode == M_PERF && lgs_three_layers) {
        static const uint8_t send_index[4] = {0u, 1u, 3u, 2u};
        if (fx_focus >= 0 && fx_focus < 3) {
            uint32_t layer = (uint32_t)fx_focus;
            static const char *const send_names[4] = {"CHORUS", "DELAY", "REVERB", "DRIVE"};
            rowf(0, COL_WHITE, "[PERFORM] EFEITOS", 0, 0, 0);
            rowf(1, COL_DIM, layer == 0u ? "EP1 | individual" : layer == 1u ? "EP2 | individual" : "PAD | individual", 0, 0, 0);
            for (k = 0; k < 4u; k++) {
                o = row_t[3u + k]; o[0] = 0; row_c[3u + k] = COL_ACC;
                scat(o, "K"); scat(o, nb(k + 1u, 0)); scat(o, " "); scat(o, send_names[k]); scat(o, " ");
                scat(o, nb(cur.line[layer].s.snd[send_index[k]], 0));
            }
            if (layer == 2u) rowf(7, COL_ACC, "K5 CUTOFF ", nb(cur.line[2].cutoff, 0), 0, 0);
        } else {
            rowf(1, COL_DIM, "GERAL | efeito compartilhado", 0, 0, 0);
            for (k = 0; k < 3u; k++) {
                int p = page_param(pg, k);
                if (p < 0) continue;
                o = row_t[3u + k]; o[0] = 0; row_c[3u + k] = COL_ACC;
                scat(o, "K"); scat(o, nb(k + 1u, 0)); scat(o, " ");
                scat(o, p == 100 ? "TYPE" : p == 101 ? "AMOUNT" : p == 102 ? "TONE" : PDEF[p].name);
                scat(o, " "); page_value_text(o + slen(o), p, page_get(p));
            }
            if (pg == PG_DELAY) rowf(6, COL_ACC, "K4 BPM ", nb(ctl_tempo, 0), 0, 0);
            rowf(8, COL_ACC, "K5 EP1+EP2 ", nb(((uint32_t)cur.line[0].s.snd[send_index[page_i]] + cur.line[1].s.snd[send_index[page_i]]) / 2u, 0), 0, 0);
        }
        if (fx_focus < 0) {
            rowf(7, COL_ACC, "K6 EFEITO ", ctl_fx_disabled >> page_i & 1u ? "OFF" : "ON", 0, 0);
            rowf(10, COL_DIM, page_i == 3u ? "SAIR: PAD 16" : "PROX: PAD 16", 0, 0, 0);
        }
        rowf(11, COL_DIM, "SAIR: FX", 0, 0, 0);
        return;
    }
    if (page_is_fx(pg)) rowf(1, COL_DIM, "effect unit shared by all parts", 0, 0, 0);
    for (k = 0; k < 4u; k++) {
        int p = page_param(pg, k);
        o = row_t[3u + k];
        o[0] = 0;
        row_c[3u + k] = COL_ACC;
        if (p < 0) continue;
        scat(o, "K"); scat(o, nb(k + 1u, 0)); scat(o, " ");
        scat(o, p == 100 ? "TYPE" : p == 101 ? "AMOUNT" : p == 102 ? "TONE" : PDEF[p].name);
        scat(o, "  ");
        page_value_text(o + slen(o), p, page_get(p));
    }
    rowf(8, COL_DIM, "Press the button again: next page", 0, 0, 0);
    if (msg[0]) rowf(9, msg_c, msg, 0, 0, 0);
    rowf(11, COL_DIM, engine_label(sound_engine(ctx_s())), 0, 0, 0);
}

#define MIDI_BLUE RGB(20, 128, 255)
static uint32_t midi_graph_sig[3];
static uint8_t midi_graph_active;

/* SMK-37 stock V016 ADC thresholds, from fm1-to-smk37 docs/01-hardware.md section 6.6. */
static uint32_t midi_battery_bars(void)
{
    static const uint16_t limits[3] = {530u, 560u, 602u};
    static uint32_t sampled_at;
    static uint8_t level = 4u;
    uint32_t raw = fm1_in.batt;
    if (!raw) return 4u;
    if (level == 4u) { level = (uint8_t)((raw >= limits[0]) + (raw >= limits[1]) + (raw >= limits[2])); sampled_at = fm1_ms; }
    else if (fm1_ms - sampled_at >= 500u) {
        while (level < 3u && raw >= limits[level] + 3u) level++;
        while (level > 0u && raw + 3u < limits[level - 1u]) level--;
        sampled_at = fm1_ms;
    }
    return level;
}

static void battery_icon(int32_t x, int32_t y, uint32_t batt)
{
    cv_rect(x, y, 25, 2, COL_WHITE); cv_rect(x, y + 13, 25, 2, COL_WHITE);
    cv_rect(x, y, 2, 15, COL_WHITE); cv_rect(x + 23, y, 2, 15, COL_WHITE); cv_rect(x + 25, y + 5, 2, 5, COL_WHITE);
    if (batt == 4u) cv_text(x + 7, y - 1, &FONT_S, "?", COL_DIM);
    else for (uint32_t i = 0; i < 3u; i++) cv_rect(x + 4 + (int)i * 6, y + 4, 4, 7, i < batt ? (batt == 1u ? COL_ORG : COL_GRN) : COL_DIM);
}

static void midi_center(int y, const char *s, uint16_t color)
{ cv_text((240 - text_w(&FONT_S, s)) / 2, y, &FONT_S, s, color); }

static void midi_graph_draw(void)
{
    static const char *const VEL_NAME[LGS_VEL_N] = {"BALANCED", "SOFT", "LINEAR", "BOOST"};
    lgs_controller_t *c = &lgs_midi_bridge.controller;
    const lgs_midi_assignment_t *a = 0;
    uint32_t notes = 0, view = midi_view, value = midi_view_value, sig[3], batt = midi_battery_bars();
    uint32_t held = view == MIDI_VIEW_PAD && c->pads[midi_view_index];
    char line[40];
    if (view == MIDI_VIEW_KEYS) for (uint32_t i = 0; i < 37u; i++) if (c->keys[i]) held = 1u;
    if (view != MIDI_VIEW_HOME && !held && fm1_ms - midi_view_time >= 1600u) view = midi_view = MIDI_VIEW_HOME;
    if (view == MIDI_VIEW_PAD) { a = &c->profile.pads[midi_view_index]; value = held ? fm1_in.pad_press[midi_view_index] : 0u; }
    if (view == MIDI_VIEW_KNOB) a = &c->profile.knobs[c->knob_bank * 7u + midi_view_index];
    if (view == MIDI_VIEW_FADER) a = &c->profile.faders[c->fader_bank * 4u + midi_view_index];
    if (view == MIDI_VIEW_MOD) a = &c->profile.mod;
    for (uint32_t i = 0; i < 37u; i++) if (c->keys[i]) notes |= 1u << ((lgs_ctl_key_base(c) + i) % 12u);
    sig[0] = 1u + (usb.config && !usb.suspended) + batt * 4u;
    sig[1] = (((view * 16777619u ^ notes) * 16777619u ^ midi_view_index) * 16777619u ^ value);
    sig[2] = (((sig[1] * 16777619u ^ (uint32_t)(oct_shift + 2)) * 16777619u ^ c->profile.key_channel) * 16777619u ^ c->octave_double);
    if (view == MIDI_VIEW_HOME) {
        sig[1] = ((sig[1] * 16777619u ^ (uint32_t)smk_master) * 16777619u ^ midi_vel_key) * 16777619u ^ midi_vel_pad;
    }
    if (view == MIDI_VIEW_FADER) for (uint32_t i = 0; i < 4u; i++) sig[1] = sig[1] * 16777619u ^ fm1_in.fader[i];
    if (a) sig[2] = ((sig[2] * 16777619u ^ a->number) * 16777619u ^ a->channel) * 16777619u ^ a->behavior;
    if (view == MIDI_VIEW_PITCH) sig[2] = sig[2] * 16777619u ^ c->profile.pitch_channel;
    for (uint32_t band = 0; band < 3u; band++) {
        uint32_t y = band == 0u ? 0u : band == 1u ? 60u : 180u;
        uint32_t h = band == 1u ? 120u : 60u;
        if (!scr_full && midi_graph_sig[band] == sig[band]) continue;
        cv_begin(240, h, C_BLACK); cv_oy = -(int32_t)y;
        if (band == 0u) {
            cv_text(10, 3, &FONT_S, "MIDI CONTROLLER", MIDI_BLUE);
            battery_icon(204, 5, batt);
            cv_rect(10, 23, 220, 2, MIDI_BLUE);
            cv_rect(16, 35, 8, 8, usb.config && !usb.suspended ? COL_GRN : COL_ORG);
            cv_text(32, 31, &FONT_S, usb.config && !usb.suspended ? "USB CONNECTED" : "USB WAITING", COL_WHITE);
        } else if (band == 1u && view == MIDI_VIEW_HOME) {
            line[0] = 0; scat(line, "AUDIO VOL  ");
            scat(line, nb(((uint32_t)smk_master * 100u + 511u) / 1023u, 0)); scat(line, "%");
            cv_text(20, 76, &FONT_S, line, COL_WHITE);
            cv_rect(20, 99, 200, 3, COL_DIM);
            cv_rect(20, 99, smk_master * 200 / 1023, 3, MIDI_BLUE);
            line[0] = 0; scat(line, "KEY VEL  "); scat(line, VEL_NAME[midi_vel_key]); cv_text(20, 117, &FONT_S, line, COL_WHITE);
            line[0] = 0; scat(line, "PAD VEL  "); scat(line, VEL_NAME[midi_vel_pad]); cv_text(20, 146, &FONT_S, line, COL_WHITE);
        } else if (band == 1u && view == MIDI_VIEW_KEYS) {
            static const uint8_t white[7] = {0, 2, 4, 5, 7, 9, 11};
            static const uint8_t black[5] = {1, 3, 6, 8, 10};
            static const uint8_t boundary[5] = {1, 2, 4, 5, 6};
            cv_rect(14, 70, 212, 100, COL_WHITE);
            for (uint32_t i = 0; i < 7u; i++) {
                int x = 16 + (int)i * 30;
                cv_rect(x, 72, 28, 96, notes & (1u << white[i]) ? MIDI_BLUE : COL_WHITE);
                if (i) cv_rect(x - 2, 72, 2, 96, C_BLACK);
            }
            for (uint32_t i = 0; i < 5u; i++) {
                int x = 16 + (int)boundary[i] * 30 - 8;
                cv_rect(x, 72, 15, 58, notes & (1u << black[i]) ? MIDI_BLUE : C_BLACK);
            }
        } else if (band == 1u && view == MIDI_VIEW_KNOB) {
            static const int8_t px[9] = {-50,-46,-34,-18,0,18,34,46,50};
            static const int8_t py[9] = {20,0,-17,-27,-31,-27,-17,0,20};
            static const int8_t cx[13] = {0,15,26,30,26,15,0,-15,-26,-30,-26,-15,0};
            static const int8_t cy[13] = {-26,-23,-13,0,13,23,26,23,13,0,-13,-23,-26};
            line[0] = 0; scat(line, "KNOB "); scat(line, nb(midi_view_index + 1u, 0)); midi_center(62, line, MIDI_BLUE);
            for (uint32_t i = 0; i < 9u; i++) cv_rect(117 + px[i], 118 + py[i], 7, 7, value * 8u / 127u >= i ? MIDI_BLUE : COL_DIM);
            for (uint32_t i = 0; i < 12u; i++) cv_line(120 + cx[i], 134 + cy[i], 120 + cx[i + 1u], 134 + cy[i + 1u], COL_WHITE);
            cv_line(120, 134, 120 + px[value * 8u / 127u] / 2, 134 + py[value * 8u / 127u] / 2, COL_WHITE);
        } else if (band == 1u && view == MIDI_VIEW_FADER) {
            midi_center(61, "FADERS", MIDI_BLUE);
            for (uint32_t i = 0; i < 4u; i++) {
                int x = 32 + (int)i * 53;
                cv_rect(x, 86, 8, 59, COL_DIM);
                cv_rect(x - 7, 137 - (int32_t)fm1_in.fader[i] * 51 / 127, 22, 8, i == midi_view_index ? MIDI_BLUE : COL_WHITE);
                line[0] = 0; scat(line, "F"); scat(line, nb(i + 1u, 0)); cv_text(x - 6, 151, &FONT_S, line, i == midi_view_index ? MIDI_BLUE : COL_WHITE);
            }
        } else if (band == 1u && (view == MIDI_VIEW_PITCH || view == MIDI_VIEW_MOD)) {
            midi_center(68, view == MIDI_VIEW_PITCH ? "PITCH BEND" : "MOD WHEEL", MIDI_BLUE);
            cv_rect(20, 116, 200, 8, COL_DIM);
            if (view == MIDI_VIEW_PITCH) {
                int32_t x = 20 + (int32_t)value * 196 / 16383;
                cv_rect(119, 110, 2, 20, COL_WHITE); cv_rect(x, 108, 5, 24, MIDI_BLUE);
                line[0] = 0; if (value >= 8192u) scat(line, "+"); scat(line, snb((int32_t)value - 8192));
            } else {
                cv_rect(20, 116, (int32_t)value * 200 / 127, 8, MIDI_BLUE);
                line[0] = 0; scat(line, nb(value, 0));
            }
            midi_center(145, line, COL_WHITE);
        } else if (band == 1u && view == MIDI_VIEW_PAD) {
            cv_rect(29, 76, 88, 88, MIDI_BLUE);
            line[0] = 0; scat(line, "PAD "); scat(line, nb(midi_view_index + 1u, 0)); cv_text(43, 110, &FONT_S, line, COL_WHITE);
            cv_text(133, 91, &FONT_S, "PRESS", COL_DIM);
            cv_text(133, 116, &FONT_S, nb(value, 0), COL_WHITE);
        }
        else {
            if (view == MIDI_VIEW_HOME || view == MIDI_VIEW_KEYS) {
                line[0] = 0; scat(line, "CH "); scat(line, nb(c->profile.key_channel, 0));
                cv_text(25, 199, &FONT_S, line, COL_WHITE);
                line[0] = 0; scat(line, "OCT "); if (oct_shift >= 0) scat(line, "+"); scat(line, snb(oct_shift));
                cv_text(135, 199, &FONT_S, line, COL_WHITE);
                if (c->octave_double) midi_center(220, c->octave_double == 1u ? "DOUBLE OCT -1" : c->octave_double == 2u ? "DOUBLE OCT +1" : "BASS OCT -1", MIDI_BLUE);
            } else if (view == MIDI_VIEW_PITCH) {
                line[0] = 0; scat(line, "CH "); scat(line, nb(c->profile.pitch_channel, 0)); midi_center(194, line, COL_WHITE);
            } else if (a) {
                line[0] = 0;
                scat(line, a->behavior == LGS_MP_NOTE ? "NOTE " : a->behavior == LGS_MP_DISABLED ? "OFF " : "CC ");
                if (a->behavior != LGS_MP_DISABLED) scat(line, nb(a->number, 0));
                scat(line, "  CH "); scat(line, nb(a->channel, 0));
                midi_center(188, line, COL_WHITE);
                if (view != MIDI_VIEW_PAD) { line[0] = 0; scat(line, "VALUE "); scat(line, nb(value, 0)); midi_center(211, line, MIDI_BLUE); }
            }
            cv_rect(10, 232, 220, 2, MIDI_BLUE);
        }
        cv_oy = 0; cv_blit(0, y); midi_graph_sig[band] = sig[band];
    }
    scr_full = 0;
}

/* Compact MIDI global screen: same two-column visual language as layer edit. */
static uint8_t midi_config_graph_active;
static void midi_config_graph_draw(void)
{
    static uint32_t old_sig[4];
    static const char *const vel[] = {"BALANCED", "SOFT", "LINEAR", "BOOST"};
    static const char *const oct[] = {"OFF", "DOWN", "UP", "BASS DOWN"};
    static const char *const labels[] = {"TECLAS", "PADS", "PITCH BEND", "OITAVA", "AUDIO", "RODAS"};
    static const char *const keys[] = {"K1", "K2", "K3", "K4", "K5", "K8"};
    char bend_value[20] = {0};
    scat(bend_value, nb(midi_global_edit.bend_range, 0)); scat(bend_value, " SEMITONS");
    uint32_t sig = midi_vel_key | (uint32_t)midi_vel_pad << 3 | (uint32_t)midi_global_edit.bend_range << 6 |
                   (uint32_t)midi_octave_double_edit << 10 | (uint32_t)midi_calibrating << 12 |
                   (uint32_t)midi_cal_failed << 13 | (uint32_t)midi_config_saving << 14 |
                   (uint32_t)midi_config_error << 15 | (uint32_t)midi_global_edit.calibrated << 16 | (uint32_t)midi_audio_mono_edit << 17;
    for (uint32_t band = 0; band < 4u; band++) {
        uint32_t y = band * 60u;
        if (!scr_full && old_sig[band] == sig) continue;
        cv_begin(240, 60, C_BLACK); cv_oy = -(int32_t)y;
        cv_text(10, 3, &FONT_S, "MIDI GLOBAL", MIDI_BLUE);
        cv_rect(10, 23, 220, 2, MIDI_BLUE);
        for (uint32_t k = 0; k < 6u; k++) {
            int32_t x = 5 + (int32_t)(k % 2u) * 117;
            int32_t yy = 29 + (int32_t)(k / 2u) * 53;
            const char *value = k == 0u ? vel[midi_vel_key] : k == 1u ? vel[midi_vel_pad] : k == 2u ? bend_value : k == 3u ? oct[midi_octave_double_edit] : k == 4u ? (midi_audio_mono_edit ? "MONO" : "STEREO") : "CALIBRAR";
            cv_rect(x, yy, 112, 49, RGB(8, 40, 85));
            cv_rect(x + 1, yy + 1, 110, 47, C_BLACK);
            cv_text(x + 5, yy + 3, &FONT_S, keys[k], MIDI_BLUE);
            cv_text(x + (112 - text_w(&FONT_S, labels[k])) / 2, yy + 15, &FONT_S, labels[k], COL_WHITE);
            cv_text(x + (112 - text_w(&FONT_S, value)) / 2, yy + 31, &FONT_S, value, COL_WHITE);
        }
        const char *status = midi_config_saving ? "SALVANDO..." : midi_config_error ? "NAO FOI SALVO" : midi_calibrating ? "MOVA AS RODAS - K8" : midi_cal_failed ? "FALHOU - REPITA K8" : midi_global_edit.calibrated ? "CALIBRADO" : "AUTO CALIBRACAO";
        cv_text((240 - text_w(&FONT_S, status)) / 2, 194, &FONT_S, status, midi_cal_failed || midi_config_error ? COL_ORG : COL_DIM);
        cv_rect(10, 216, 220, 2, MIDI_BLUE);
        cv_text(4, 222, &FONT_S, "GLO: CANCELAR", COL_WHITE);
        const char *save = "PARA: SALVAR";
        cv_text(236 - text_w(&FONT_S, save), 222, &FONT_S, save, COL_WHITE);
        cv_oy = 0; cv_blit(0, y); old_sig[band] = sig;
    }
    scr_full = 0u;
}

static int32_t midi_diag_db(uint32_t v)
{
    int32_t delta;
    if (!v) return -99;
    if (v >= 32768u) return 0;
    delta = (15 << 16) - log2_q16(v);
    return -(int32_t)((delta * 602 + (100 << 15)) / (100 << 16));
}

static const char *midi_diag_level(uint32_t v)
{
    return v ? snb(midi_diag_db(v)) : "--";
}

static void midi_diag_rows(void)
{
    uint32_t up, ur, mp, mr, op, orms, uh, mh, oh, ul, ml, ol, under = 0u, over = 0u, stream = 1u, no_data = 0u;
    uint32_t min_fill = UINT32_MAX, shortage = 0u;
    fm1_irq_off();
    up=lgs_diag_usb.peak; ur=lgs_diag_usb.rms; uh=lgs_diag_usb.hold; ul=lgs_diag_usb.limit;
    mp=lgs_diag_mix.peak; mr=lgs_diag_mix.rms; mh=lgs_diag_mix.hold; ml=lgs_diag_mix.limit;
    op=lgs_diag_out.peak; orms=lgs_diag_out.rms; oh=lgs_diag_out.hold; ol=lgs_diag_out.limit;
#if !defined(OBV_HOST) && FELUCCA_UAC_OUT
    under=uac_playback.underruns-midi_diag_under_base;
    over=uac_playback.overruns-midi_diag_over_base;
    stream=uac_playback.active;
    min_fill=uac_playback.diag_min_fill;
    shortage=uac_playback.diag_last_shortage;
    if (uac_playback.packets != midi_diag_packets_seen) {
        midi_diag_packets_seen = uac_playback.packets;
        midi_diag_packets_ms = fm1_ms;
    } else if ((uint32_t)(fm1_ms - midi_diag_packets_ms) >= 500u) no_data = 1u;
#endif
    fm1_irq_on();
    if (!stream || no_data) { up=ur=mp=mr=0u; }
    if (ul > 99999u) ul=99999u;
    if (ml > 99999u) ml=99999u;
    if (ol > 99999u) ol=99999u;
    if (under > 9999u) under=9999u;
    if (over > 9999u) over=9999u;
    rowf(0, COL_WHITE, lgs_midi_gain.limiting ? "DIAG AUDIO MIDI LIMIT" : "DIAG AUDIO MIDI", 0, 0, 0);
    rowf(1, COL_DIM, !stream ? "USB SEM FLUXO" : no_data ? "USB SEM DADOS" : "USB ENTRADA  dBFS", 0, 0, 0);
    rowf(2, COL_ACC, "P ", midi_diag_level(up), "  RMS ", midi_diag_level(ur));
    rowf(3, COL_DIM, smk_midi_audio_mono ? "MIX MONO" : "MIX STEREO", 0, 0, 0);
    rowf(4, COL_ACC, "P ", midi_diag_level(mp), "  RMS ", midi_diag_level(mr));
    rowf(5, COL_DIM, "SAIDA APOS VOLUME", 0, 0, 0);
    rowf(6, COL_ACC, "P ", midi_diag_level(op), "  RMS ", midi_diag_level(orms));
    rowf(7, COL_DIM, "MAX USB ", midi_diag_level(uh), " MIX ", midi_diag_level(mh));
    rowf(8, COL_DIM, "MAX SAIDA ", midi_diag_level(oh), " dBFS", 0);
    rowf(9, (ul || ml || ol) ? COL_ORG : COL_DIM, "LIM U/M/S ", nb(ul,0), "/", nb(ml,0));
    scat(row_t[9], "/"); scat(row_t[9], nb(ol,0));
    rowf(10, (under || over) ? COL_ORG : COL_DIM, "USB FALTA ", nb(under,0), " EXCESSO ", nb(over,0));
    rowf(11, COL_DIM, "BUF MIN ", min_fill == UINT32_MAX ? "--" : nb(min_fill,0), " FALT ", nb(shortage,0));
}

static void screen_controller(void)
{
    static const char *const VEL_NAME[LGS_VEL_N] = {"BALANCED", "SOFT", "LINEAR", "BOOST"};
    if (lgs_midi_audio_diag_active) { midi_diag_rows(); return; }
    if (midi_vel_config) {
        rowf(0, COL_WHITE, "MIDI GLOBAL", 0, 0, 0);
        rowf(2, COL_ACC, "K1 KEYS: ", VEL_NAME[midi_vel_key], 0, 0);
        rowf(3, COL_ACC, "K2 PADS: ", VEL_NAME[midi_vel_pad], 0, 0);
        rowf(4, COL_ACC, "K3 BEND: ", nb(midi_global_edit.bend_range, 0), " SEMITONES", 0);
        rowf(5, COL_ACC, "K4 OCTAVE: ", midi_octave_double_edit == 1u ? "DOWN" : midi_octave_double_edit == 2u ? "UP" : midi_octave_double_edit == 3u ? "BASS DOWN" : "OFF", 0, 0);
        rowf(6, COL_WHITE, midi_calibrating ? "MOVE BOTH WHEELS" : "K8: CALIBRATE WHEELS", 0, 0, 0);
        rowf(7, COL_DIM, midi_audio_mono_edit ? "K5 AUDIO: MONO" : "K5 AUDIO: STEREO", 0, 0, 0);
        rowf(8, midi_cal_failed || midi_config_error ? COL_ORG : COL_DIM,
             midi_config_error ? "SAVE FAILED - RETRY PARA" : midi_cal_failed ? "CAL FAILED - RETRY K8" : midi_global_edit.calibrated ? "CALIBRATED" : "AUTO CALIBRATION", 0, 0, 0);
        rowf(10, COL_ACC, midi_config_saving ? "SAVING - STOP USB AUDIO" : "PARA: SAVE AND CLOSE", 0, 0, 0);
        rowf(11, COL_DIM, midi_config_saving ? "WAIT FOR SAVE" : "GLOBE: CANCEL", 0, 0, 0);
        return;
    }
    rowf(0, COL_WHITE, "MIDI CONTROLLER", 0, 0, 0);
    rowf(2, usb.config && !usb.suspended ? COL_GRN : COL_ORG,
         "USB MIDI ", usb.config && !usb.suspended ? "CONNECTED" : "WAITING", 0, 0);
    rowf(3, COL_ACC, "Keys ch ", nb(lgs_midi_bridge.controller.profile.key_channel, 0), "  Oct ", snb(oct_shift));
    rowf(4, COL_DIM, "Notes ", nb(lgs_ctl_key_base(&lgs_midi_bridge.controller), 0), " - ", nb(lgs_ctl_key_base(&lgs_midi_bridge.controller) + 36u, 0));
    rowf(5, COL_DIM, "GLO: MIDI global", 0, 0, 0);
    rowf(7, COL_DIM, "Pads / knobs / faders: MIDI", 0, 0, 0);
    rowf(8, COL_DIM, "Audio return enabled", 0, 0, 0);
    if (lgs_midi_bridge.controller.last_cc_known) {
        row_c[9] = COL_DIM; row_t[9][0] = 0;
        scat(row_t[9], "Last CC "); scat(row_t[9], nb(lgs_midi_bridge.controller.last_cc, 0));
        scat(row_t[9], " ch "); scat(row_t[9], nb(lgs_midi_bridge.controller.last_cc_channel, 0));
        scat(row_t[9], " val "); scat(row_t[9], nb(lgs_midi_bridge.controller.last_cc_value, 0));
    } else rowf(9, COL_DIM, "No CC sent yet", 0, 0, 0);
    rowf(10, COL_DIM, "Knob bank ", nb(lgs_midi_bridge.controller.knob_bank + 1u, 0), "  Fader bank ", nb(lgs_midi_bridge.controller.fader_bank + 1u, 0));
    rowf(11, COL_ACC, "Hold PATCH 1s: SYNTH", 0, 0, 0);
}

static uint8_t catalog_graph_active;
static void catalog_graph_draw(void)
{
    static uint32_t old_sig[3];
    uint32_t sig[3], n = catalog_count(), base = (catalog_idx / 16u) * 16u;
    uint32_t first = catalog_idx >= base + 4u ? catalog_idx - 4u : base;
    char line[48];
    sig[0] = catalog_cat * 257u + catalog_layer * 131u + cur.line[catalog_layer].vol * 3u + cur.line[catalog_layer].enabled;
    sig[1] = catalog_idx + catalog_cat * 257u + n * 65537u;
    for (uint32_t i = 0; i < LGS_NFAV; i++) sig[1] = sig[1] * 16777619u ^ db.fav[i];
    sig[2] = sig[1];
    for (uint32_t i = 0; msg[i]; i++) sig[2] = sig[2] * 16777619u ^ (uint8_t)msg[i];
    for (uint32_t i = 0; bar[i]; i++) sig[2] = sig[2] * 16777619u ^ (uint8_t)bar[i];
    for (uint32_t band = 0; band < 3u; band++) {
        uint32_t y = band == 0u ? 0u : band == 1u ? 60u : 180u;
        uint32_t h = band == 1u ? 120u : 60u;
        if (!scr_full && old_sig[band] == sig[band]) continue;
        cv_begin(240, h, C_BLACK); cv_oy = -(int32_t)y;
        if (band == 0u) {
            const char *category = catalog_cat == LGS_USER_CATEGORY ? "DX7 USER" : LGS_CAT_NAME[catalog_cat];
            cv_text(9, 5, &FONT_S, "CATALOGO", COL_WHITE);
            cv_rect(89, 6, 1, 14, MIDI_BLUE);
            cv_text(96, 5, &FONT_S, catalog_layer == 0u ? "EP1" : catalog_layer == 1u ? "EP2" : "PAD", COL_WHITE);
            line[0] = 0; scat(line, "VOL "); scat(line, nb(cur.line[catalog_layer].vol, 0));
            if (!cur.line[catalog_layer].enabled || (lgs_layer_disabled >> catalog_layer & 1u)) scat(line, " OFF");
            cv_text(231 - text_w(&FONT_S, line), 5, &FONT_S, line, COL_WHITE);
            /* Dark blue keeps the white category label legible on the small LCD. */
            cv_rect(0, 27, 240, 29, RGB(8, 40, 85));
            cv_text(8, 32, &FONT_S, "<", COL_WHITE);
            cv_text((240 - text_w(&FONT_S, category)) / 2, 32, &FONT_S, category, COL_WHITE);
            cv_text(224, 32, &FONT_S, ">", COL_WHITE);
        } else if (band == 1u) {
            line[0] = 0; scat(line, "PADS "); scat(line, nb(n ? base + 1u : 0u, 0)); scat(line, "-"); scat(line, nb(base + 16u < n ? base + 16u : n, 0));
            cv_text(10, 59, &FONT_S, line, COL_DIM);
            for (uint32_t row = 0; row < 5u; row++) {
                uint32_t i = first + row, id = catalog_id(i);
                int32_t yy = 77 + (int32_t)row * 20;
                const char *name;
                if (i >= n || i >= base + 16u) break;
                if (i == catalog_idx) cv_rect(4, yy, 232, 19, RGB(13, 73, 145));
                else cv_rect(4, yy + 19, 232, 1, RGB(8, 40, 85));
                line[0] = 0; scat(line, nb(i + 1u, 3));
                cv_text(10, yy + 2, &FONT_S, line, COL_WHITE);
                cv_rect(42, yy + 3, 1, 13, MIDI_BLUE);
                line[0] = 0;
                name = id ? pname(id) : "-";
                { uint32_t len = 0; while (line[len]) len++; for (uint32_t j = 0; name[j] && j < 18u && len < 45u; j++) line[len++] = name[j]; line[len] = 0; }
                cv_text(50, yy + 2, &FONT_S, line, COL_WHITE);
                if (catalog_favorite(id)) {
                    cv_line(218, yy + 3, 218, yy + 17, COL_ORG);
                    cv_line(211, yy + 8, 225, yy + 8, COL_ORG);
                    cv_line(213, yy + 4, 223, yy + 15, COL_ORG);
                    cv_line(223, yy + 4, 213, yy + 15, COL_ORG);
                }
            }
        } else {
            cv_rect(8, 185, 224, 1, MIDI_BLUE);
            cv_text(10, 188, &FONT_S, msg[0] ? msg : bar[0] ? bar : "K1 LISTA   K2 +16", msg[0] ? msg_c : COL_WHITE);
            cv_text(10, 205, &FONT_S, "REC *   KNOB BANK OK", COL_WHITE);
            cv_text(10, 222, &FONT_S, "FADER BANK: VOLTAR", COL_DIM);
        }
        cv_oy = 0; cv_blit(0, y); old_sig[band] = sig[band];
    }
    scr_full = 0u;
}

static uint8_t performance_graph_active;
static void performance_meter_draw(int32_t x, int32_t y, uint32_t level)
{
    for (uint32_t i = 0; i < 4u; i++) {
        int32_t h = 4 + (int32_t)i * 3;
        cv_rect(x + (int32_t)i * 7, y + 13 - h, 4, h, i < level ? MIDI_BLUE : RGB(8, 40, 85));
    }
}

static void performance_graph_draw(void)
{
    static uint32_t old_sig[4];
    static uint8_t old_meter[3];
    uint32_t sig[4], batt = midi_battery_bars(); char line[48];
    sig[0] = ps_slot + scene_pad_bank * 32u + (uint32_t)(cur_slot + 1) * 131u + perf_filled(&db.perf[ps_slot]) * 257u;
    sig[0] = sig[0] * 16777619u ^ batt;
    for (uint32_t i = 0; msg[i]; i++) sig[0] = sig[0] * 16777619u ^ (uint8_t)msg[i];
    for (uint32_t i = 0; bar[i]; i++) sig[0] = sig[0] * 16777619u ^ (uint8_t)bar[i];
    for (uint32_t p = 0; p < 3u; p++) {
        const lgline_t *l = &cur.line[p];
        sig[p + 1u] = l->s.patch * 65537u + l->vol * 257u + l->enabled * 31u + (active_line == p);
        const char *name = performance_name(p);
        for (uint32_t j = 0; name[j]; j++) sig[p + 1u] = sig[p + 1u] * 16777619u ^ (uint8_t)name[j];
    }
    for (uint32_t band = 0; band < 4u; band++) {
        uint32_t y = band * 60u;
        if (!scr_full && old_sig[band] == sig[band]) {
            if (band && old_meter[band - 1u] != line_meter[band - 1u]) {
                uint32_t p = band - 1u;
                cv_begin(26, 13, C_BLACK); cv_oy = 0;
                performance_meter_draw(0, 0, cur.line[p].enabled ? line_meter[p] : 0u);
                cv_blit(203, y + 32u); old_meter[p] = line_meter[p];
            }
            continue;
        }
        cv_begin(240, 60, C_BLACK); cv_oy = -(int32_t)y;
        if (!band) {
            cv_text(5, 4, &FONT_S, "PERFORMANCE", COL_WHITE);
            line[0] = 0; scat(line, "CENA "); scat(line, nb(ps_slot + 1u, 0)); scat(line, "/16");
            cv_text(198 - text_w(&FONT_S, line), 4, &FONT_S, line, COL_WHITE);
            battery_icon(204, 5, batt);
            cv_rect(4, 23, 232, 2, MIDI_BLUE);
            cv_rect(4, 29, 232, 25, RGB(8, 40, 85));
            if (msg[0]) cv_text(10, 33, &FONT_S, msg, msg_c);
            else if (bar[0]) cv_text(10, 33, &FONT_S, bar, COL_WHITE);
            else {
                cv_text(10, 33, &FONT_S, scene_pad_bank ? "PAD BANK 2" : "PAD BANK 1", COL_WHITE);
                if (!perf_filled(&db.perf[ps_slot])) cv_text(145, 33, &FONT_S, "VAZIA", COL_ORG);
            }
        } else {
            uint32_t p = band - 1u; const lgline_t *l = &cur.line[p];
            const char *name = performance_name(p);
            int32_t yy = (int32_t)y;
            cv_rect(4, yy + 6, 40, 22, active_line == p ? RGB(13, 73, 145) : RGB(8, 40, 85));
            cv_text(8, yy + 9, &FONT_S, p == 0u ? "EP1" : p == 1u ? "EP2" : "PAD", COL_WHITE);
            cv_rect(47, yy + 5, 2, 45, MIDI_BLUE);
            line[0] = 0;
            for (uint32_t j = 0; name[j] && j < 14u; j++) { line[j] = name[j]; line[j + 1u] = 0; if (text_w(&FONT_S, line) > 105) { line[j] = 0; break; } }
            cv_text(54, yy + 8, &FONT_S, line, l->enabled ? COL_WHITE : COL_DIM);
            cv_text(164, yy + 8, &FONT_S, l->enabled ? "ON" : "OFF", l->enabled ? MIDI_BLUE : COL_DIM);
            line[0] = 0; scat(line, nb(l->vol, 0));
            cv_text(235 - text_w(&FONT_S, line), yy + 8, &FONT_S, line, COL_WHITE);
            cv_rect(54, yy + 38, 135, 7, RGB(8, 40, 85));
            cv_rect(54, yy + 38, (int32_t)(135u * l->vol / 127u), 7, MIDI_BLUE);
            performance_meter_draw(203, yy + 32, l->enabled ? line_meter[p] : 0u);
            old_meter[p] = line_meter[p];
            if (band < 3u) cv_rect(4, yy + 59, 232, 1, RGB(8, 40, 85));
        }
        cv_oy = 0; cv_blit(0, y); old_sig[band] = sig[band];
    }
    scr_full = 0u;
}

static uint8_t edit_graph_active;
static void edit_graph_draw(void)
{
    static uint32_t old_sig[4];
    static const char *const labels[6] = {"OCT", "FINE", "PAN", "SUSTAIN", "BEND", "MOD"};
    static const char *const mod_names[MOD_N] = {"DEFAULT", "OFF", "FILTER", "BRIGHT", "SWELL", "REVERB"};
    const lgline_t *l = &cur.line[edit_line];
    const char *name = l->s.patch ? pname(l->s.patch) : "---";
    uint32_t sig = edit_line + l->s.patch * 17u + l->flags * 257u + (uint32_t)(l->cents + 100) * 65537u + (uint32_t)(l->pan + 64) * 131u;
    for (uint32_t j = 0; name[j]; j++) sig = sig * 16777619u ^ (uint8_t)name[j];
    for (uint32_t j = 0; msg[j]; j++) sig = sig * 16777619u ^ (uint8_t)msg[j];
    for (uint32_t j = 0; bar[j]; j++) sig = sig * 16777619u ^ (uint8_t)bar[j];
    for (uint32_t band = 0; band < 4u; band++) {
        uint32_t y = band * 60u;
        if (!scr_full && old_sig[band] == sig) continue;
        cv_begin(240, 60, C_BLACK); cv_oy = -(int32_t)y;
        if (band == 0u) {
            cv_rect(0, 0, 240, 25, RGB(8, 40, 85));
            const char *header = edit_line == 0u ? "EDIT | EP1" : edit_line == 1u ? "EDIT | EP2" : "EDIT | PAD";
            cv_text((240 - text_w(&FONT_S, header)) / 2, 4, &FONT_S, header, COL_WHITE);
            char title[24] = {0};
            for (uint32_t j = 0; name[j] && j < 20u; j++) title[j] = name[j];
            cv_text((240 - text_w(&FONT_S, title)) / 2, 31, &FONT_S, title, MIDI_BLUE);
        }
        for (uint32_t k = 0; k < 6u; k++) {
            int32_t x = 5 + (int32_t)(k % 2u) * 117;
            int32_t yy = 58 + (int32_t)(k / 2u) * 50;
            const char *value;
            char key[4] = {'K', (char)('1' + k), 0, 0};
            if (k == 0u) value = snb(line_oct(l));
            else if (k == 1u) value = snb(l->cents);
            else if (k == 2u) value = l->pan == 0 ? "C" : snb(l->pan);
            else if (k == 3u) value = l->flags & LF_SUSTAIN ? "ON" : "OFF";
            else if (k == 4u) value = l->flags & LF_BEND ? "ON" : "OFF";
            else value = mod_names[(l->flags >> LF_MOD_SHIFT & 7u) % MOD_N];
            cv_rect(x, yy, 112, 45, RGB(8, 40, 85));
            cv_rect(x + 2, yy + 2, 108, 41, C_BLACK);
            cv_text(x + 4, yy + 3, &FONT_S, key, MIDI_BLUE);
            cv_text(x + 29, yy + 3, &FONT_S, labels[k], COL_WHITE);
            cv_text(x + (112 - text_w(&FONT_S, value)) / 2, yy + 24, &FONT_S, value, COL_WHITE);
        }
        cv_rect(0, 220, 240, 20, RGB(8, 40, 85));
        const char *footer = msg[0] ? msg : bar[0] ? bar : "SAIR: PARA";
        int32_t fw = text_w(&FONT_S, footer);
        cv_text(fw < 240 ? (240 - fw) / 2 : 0, 222, &FONT_S, footer, msg[0] ? msg_c : COL_WHITE);
        cv_oy = 0; cv_blit(0, y); old_sig[band] = sig;
    }
    scr_full = 0u;
}

static uint8_t param_graph_active;
static void lfo_shape_preview(int32_t x, int32_t y, uint32_t shape)
{
    static const int8_t random_y[7] = {8, 2, 12, 5, 11, 1, 7};
    int32_t x0 = x + 24, y0 = y + 26;
    uint32_t i;
    if (shape == L_TRI) {
        cv_line(x0, y0 + 14, x0 + 16, y0, MIDI_BLUE);
        cv_line(x0 + 16, y0, x0 + 48, y0 + 14, MIDI_BLUE);
        cv_line(x0 + 48, y0 + 14, x0 + 64, y0 + 7, MIDI_BLUE);
    } else if (shape == L_SAW || shape == L_RAMP) {
        for (i = 0; i < 2u; i++) {
            int32_t a = x0 + (int32_t)i * 32;
            cv_line(a, y0 + (shape == L_SAW ? 0 : 14), a + 31, y0 + (shape == L_SAW ? 14 : 0), MIDI_BLUE);
            if (!i) cv_line(a + 31, y0, a + 31, y0 + 14, MIDI_BLUE);
        }
    } else if (shape == L_SQR) {
        for (i = 0; i < 4u; i++) {
            int32_t a = x0 + (int32_t)i * 16, yy = y0 + (i & 1u ? 14 : 0);
            cv_line(a, yy, a + 16, yy, MIDI_BLUE);
            if (i < 3u) cv_line(a + 16, y0, a + 16, y0 + 14, MIDI_BLUE);
        }
    } else {
        for (i = 0; i < 6u; i++) {
            int32_t a = x0 + (int32_t)i * 10;
            if (shape == L_SH) {
                cv_line(a, y0 + random_y[i], a + 10, y0 + random_y[i], MIDI_BLUE);
                cv_line(a + 10, y0 + random_y[i], a + 10, y0 + random_y[i + 1u], MIDI_BLUE);
            } else cv_line(a, y0 + random_y[i], a + 10, y0 + random_y[i + 1u], MIDI_BLUE);
        }
    }
}

static void osc_shape_preview(int32_t x, int32_t y, uint32_t wave, uint32_t pw)
{
    int32_t x0 = x + 24, y0 = y + 26;
    if (wave == W_OFF) cv_line(x0, y0 + 7, x0 + 64, y0 + 7, MIDI_BLUE);
    else if (wave == W_PLS || wave == W_BOTH) {
        int32_t w = 2 + (int32_t)(pw * 28u / 127u);
        for (uint32_t i = 0; i < 2u; i++) {
            int32_t a = x0 + (int32_t)i * 32;
            cv_line(a, y0, a + w, y0, MIDI_BLUE);
            cv_line(a + w, y0, a + w, y0 + 14, MIDI_BLUE);
            cv_line(a + w, y0 + 14, a + 32, y0 + 14, MIDI_BLUE);
            if (!i) cv_line(a + 32, y0, a + 32, y0 + 14, MIDI_BLUE);
            if (wave == W_BOTH) cv_line(a, y0 + 3, a + 31, y0 + 11, COL_WHITE);
        }
    } else {
        for (uint32_t i = 0; i < 2u; i++) {
            int32_t a = x0 + (int32_t)i * 32;
            cv_line(a, y0 + 14, a + 31, y0, MIDI_BLUE);
            if (!i) cv_line(a + 31, y0, a + 31, y0 + 14, MIDI_BLUE);
            if (wave == W_SUPER) cv_line(a, y0 + 11, a + 31, y0 + 3, COL_WHITE);
        }
    }
}

static void param_graph_draw(void)
{
    static uint32_t old_sig[4];
    static const char *const labels[12][4] = {
        {"MODO", "DIV", "OITAVAS", "GATE"},
        {"FORMA", "VELOC", "ATRASO", "FASE"},
        {"PITCH", "PWM", "FILTRO", "AMP"},
        {"FORMA", "PULSO", "NIVEL", "RUIDO"},
        {"FORMA", "PULSO", "NIVEL", "SEMITOM"},
        {"SYNC", "X-MOD", "ENV>O2", "FINE"},
        {"RESSON", "ENV", "TECLADO", "TIPO"},
        {"DRIVE", "VEL>FLT", "VEL>AMP", "MORPH"},
        {"ATTACK", "DECAY", "SUSTAIN", "RELEASE"},
        {"ATTACK", "DECAY", "SUSTAIN", "RELEASE"},
        {"MODO", "VOZES", "DETUNE", "GLIDE"},
        {"VINTAGE", "SPREAD", "BEND", "VOLUME"}
    };
    uint32_t pg = page_id(), which = pg == PG_ARP ? 0u : pg == PG_LFO ? 1u : pg == PG_LFODEST ? 2u : pg == PG_OSC1 ? 3u : pg == PG_OSC2 ? 4u : pg == PG_OSCMOD ? 5u : pg == PG_FILTER ? 6u : pg == PG_FILTER2 ? 7u : pg == PG_AENV ? 8u : pg == PG_FENV ? 9u : pg == PG_VOICE ? 10u : 11u;
    const sound_t *s = ctx_s();
    const char *name = s->patch ? pname(s->patch) : "---";
    uint32_t part = ctx_part(), sig = part + s->patch * 17u + which * 257u;
    for (uint32_t k = 0; k < 4u; k++) sig = sig * 16777619u ^ page_get(page_param(pg, k));
    for (uint32_t j = 0; name[j]; j++) sig = sig * 16777619u ^ (uint8_t)name[j];
    for (uint32_t j = 0; msg[j]; j++) sig = sig * 16777619u ^ (uint8_t)msg[j];
    for (uint32_t j = 0; bar[j]; j++) sig = sig * 16777619u ^ (uint8_t)bar[j];
    for (uint32_t band = 0; band < 4u; band++) {
        uint32_t y = band * 60u;
        if (!scr_full && old_sig[band] == sig) continue;
        cv_begin(240, 60, C_BLACK); cv_oy = -(int32_t)y;
        if (!band) {
            char header[24] = {0};
            char title[21] = {0};
            scat(header, which == 0u ? "ARP | " : which == 1u ? "LFO | " : which == 2u ? "LFO DEST | " : which == 3u ? "OSC 1 | " : which == 4u ? "OSC 2 | " : which == 5u ? "OSC MOD | " : which == 6u ? "FILTER | " : which == 7u ? "FILTER + | " : which == 8u ? "AMP ENV | " : which == 9u ? "FILTER ENV | " : which == 10u ? "POLYPHONY | " : "OUTPUT | ");
            scat(header, part == 0u ? "EP1" : part == 1u ? "EP2" : "PAD");
            cv_rect(0, 0, 240, 25, RGB(8, 40, 85));
            cv_text((240 - text_w(&FONT_S, header)) / 2, 4, &FONT_S, header, COL_WHITE);
            for (uint32_t j = 0; name[j] && j < 20u; j++) title[j] = name[j];
            cv_text((240 - text_w(&FONT_S, title)) / 2, 31, &FONT_S, title, MIDI_BLUE);
        }
        for (uint32_t k = 0; k < 4u; k++) {
            int32_t x = 5 + (int32_t)(k % 2u) * 117;
            int32_t yy = 58 + (int32_t)(k / 2u) * 76;
            char key[3] = {'K', (char)('1' + k), 0}, value[24];
            page_value_text(value, page_param(pg, k), page_get(page_param(pg, k)));
            if (pg == PG_FILTER && k == 3u) { value[0] = 0; scat(value, FTYPE_NAME[page_get(P_FTYPE) % NFTYPE]); }
            if (pg == PG_VOICE && k == 0u) { value[0] = 0; scat(value, MODE_NAME[page_get(P_MODE) % 4u]); }
            cv_rect(x, yy, 112, 69, RGB(8, 40, 85));
            cv_rect(x + 2, yy + 2, 108, 65, C_BLACK);
            cv_text(x + 4, yy + 5, &FONT_S, key, MIDI_BLUE);
            cv_text(x + 29, yy + 5, &FONT_S, labels[which][k], COL_WHITE);
            if (pg == PG_LFO && k == 0u) {
                static const char *const shape_names[6] = {"TRI", "SERRA", "RAMPA", "QUAD", "S/H", "ALEAT"};
                uint32_t shape = page_get(P_LFO_SHAPE);
                const char *shape_name = shape_names[shape < 6u ? shape : 5u];
                lfo_shape_preview(x, yy, shape);
                cv_text(x + (112 - text_w(&FONT_S, shape_name)) / 2, yy + 48, &FONT_S, shape_name, COL_WHITE);
            } else if ((pg == PG_OSC1 || pg == PG_OSC2) && k == 0u) {
                static const char *const wave_names[NWAVE] = {"OFF", "SERRA", "PULSO", "SERRA+P", "SUPER"};
                uint32_t wave = page_get(pg == PG_OSC1 ? P_O1_WAVE : P_O2_WAVE);
                uint32_t pw = page_get(pg == PG_OSC1 ? P_O1_PW : P_O2_PW);
                if (wave >= NWAVE || (pg == PG_OSC2 && wave == W_SUPER)) wave = W_SAW;
                osc_shape_preview(x, yy, wave, pw);
                cv_text(x + (112 - text_w(&FONT_S, wave_names[wave])) / 2, yy + 48, &FONT_S, wave_names[wave], COL_WHITE);
            } else cv_text(x + (112 - text_w(&FONT_S, value)) / 2, yy + 37, &FONT_S, value, COL_WHITE);
        }
        cv_rect(0, 220, 240, 20, RGB(8, 40, 85));
        const char *footer = msg[0] ? msg : bar[0] ? bar : which == 0u ? "SAIR: ARP" : which == 1u ? "PROX: NOTE REPEAT" : which == 2u ? "SAIR: NOTE REPEAT" : which == 7u ? "SAIR: SCALE" : which == 8u ? (page_allowed(PG_FENV) ? "PROX: CHORD" : "SAIR: CHORD") : which == 9u ? "SAIR: CHORD" : which == 10u ? "PROX: GLOBE" : which == 11u ? "SAIR: GLOBE" : "PROX: SCALE";
        int32_t fw = text_w(&FONT_S, footer);
        cv_text(fw < 240 ? (240 - fw) / 2 : 0, 222, &FONT_S, footer, msg[0] ? msg_c : COL_WHITE);
        cv_oy = 0; cv_blit(0, y); old_sig[band] = sig;
    }
    scr_full = 0u;
}

static uint8_t save_graph_active;
static uint8_t fx_graph_active;
static void fx_graph_draw(void)
{
    static uint32_t old_sig[4];
    static const uint8_t snd_index[4] = {0u, 1u, 3u, 2u};
    static const char *const titles[4] = {"CHORUS", "DELAY", "REVERB", "DRIVE"};
    static const char *const labels[4][4] = {
        {"RATE", "DEPTH", "", ""}, {"DIV", "FEEDBACK", "TONE", "BPM"},
        {"SIZE", "DAMP", "PRE-DLY", ""}, {"TIPO", "DRIVE", "TONE", ""}
    };
    uint32_t pg = page_id(), individual = fx_focus >= 0 && fx_focus < 3, index = page_i;
    uint32_t sig = index + (uint32_t)(fx_focus + 1) * 17u + (uint32_t)ctl_fx_disabled * 257u;
    if (individual) {
        for (uint32_t k = 0; k < 4u; k++) sig = sig * 16777619u ^ cur.line[(uint32_t)fx_focus].s.snd[snd_index[k]];
        if (fx_focus == 2) sig = sig * 16777619u ^ cur.line[2].cutoff;
    } else for (uint32_t k = 0; k < 4u; k++) {
        int p = page_param(pg, k);
        if (p >= 0) sig = sig * 16777619u ^ page_get(p);
    }
    if (!individual && pg == PG_DELAY) sig = sig * 16777619u ^ ctl_tempo;
    if (!individual) for (uint32_t p = 0; p < 2u; p++) sig = sig * 16777619u ^ cur.line[p].s.snd[snd_index[index]];
    for (uint32_t j = 0; msg[j]; j++) sig = sig * 16777619u ^ (uint8_t)msg[j];
    for (uint32_t j = 0; bar[j]; j++) sig = sig * 16777619u ^ (uint8_t)bar[j];
    for (uint32_t band = 0; band < 4u; band++) {
        uint32_t y = band * 60u;
        if (!scr_full && old_sig[band] == sig) continue;
        cv_begin(240, 60, C_BLACK); cv_oy = -(int32_t)y;
        if (!band) {
            char header[32] = {0};
            scat(header, individual ? "EFEITOS" : titles[index]); scat(header, " | ");
            scat(header, !individual ? "GERAL" : fx_focus == 0 ? "EP1" : fx_focus == 1 ? "EP2" : "PAD");
            cv_rect(0, 0, 240, 25, RGB(8, 40, 85));
            cv_text((240 - text_w(&FONT_S, header)) / 2, 4, &FONT_S, header, COL_WHITE);
            const char *subtitle = individual ? "ENVIO DA CAMADA" : "EFEITO COMPARTILHADO";
            cv_text((240 - text_w(&FONT_S, subtitle)) / 2, 31, &FONT_S, subtitle, MIDI_BLUE);
        }
        for (uint32_t k = 0; k < (individual ? 5u : 6u); k++) {
            int32_t x = 5 + (int32_t)(k % 2u) * 117, yy = 58 + (int32_t)(k / 2u) * 50;
            int p = individual || k >= 4u ? -1 : page_param(pg, k);
            char key[3] = {'K', (char)('1' + k), 0}, value[24] = {0};
            const char *label = individual ? (k < 4u ? titles[k] : "CUTOFF") : k == 5u ? "EFEITO" : k == 4u ? "EP1+EP2" : labels[index][k];
            if (individual) {
                if (k == 4u && fx_focus != 2) continue;
                scat(value, nb(k < 4u ? cur.line[(uint32_t)fx_focus].s.snd[snd_index[k]] : cur.line[2].cutoff, 0));
            } else {
                if (pg == PG_DELAY && k == 3u) scat(value, nb(ctl_tempo, 0));
                else if (k == 5u) scat(value, ctl_fx_disabled >> index & 1u ? "OFF" : "ON");
                else if (k == 4u) {
                    uint32_t mix = ((uint32_t)cur.line[0].s.snd[snd_index[index]] + cur.line[1].s.snd[snd_index[index]]) / 2u;
                    label = "EP1+EP2"; scat(value, nb(mix, 0));
                } else if (p < 0) continue;
                else if (p == P_DLY_TIME) scat(value, DDIV_NAME[page_get(p) % NDDIV]);
                else page_value_text(value, p, page_get(p));
            }
            cv_rect(x, yy, 112, 45, RGB(8, 40, 85)); cv_rect(x + 2, yy + 2, 108, 41, C_BLACK);
            cv_text(x + 4, yy + 3, &FONT_S, key, MIDI_BLUE);
            cv_text(x + 29, yy + 3, &FONT_S, label, COL_WHITE);
            cv_text(x + (112 - text_w(&FONT_S, value)) / 2, yy + 24, &FONT_S, value, COL_WHITE);
        }
        { const char *hint = "SEGURE SEQ PLAY: ZERAR"; cv_text((240 - text_w(&FONT_S, hint)) / 2, 205, &FONT_S, hint, COL_DIM); }
        cv_rect(0, 220, 240, 20, RGB(8, 40, 85));
        if (!msg[0] && !bar[0] && !individual) {
            const char *exit_text = "SAIR: FX";
            cv_text(4, 222, &FONT_S, index == 3u ? "SAIR: PAD 16" : "PROX: PAD 16", COL_WHITE);
            cv_text(236 - text_w(&FONT_S, exit_text), 222, &FONT_S, exit_text, COL_WHITE);
        } else {
            const char *footer = msg[0] ? msg : bar[0] ? bar : "SAIR: FX";
            int32_t fw = text_w(&FONT_S, footer);
            cv_text(fw < 240 ? (240 - fw) / 2 : 0, 222, &FONT_S, footer, msg[0] ? msg_c : COL_WHITE);
        }
        cv_oy = 0; cv_blit(0, y); old_sig[band] = sig;
    }
    scr_full = 0u;
}

static void save_graph_draw(void)
{
    static uint32_t old_sig[4];
    const perf_t *preset = &db.perf[sc_slot];
    uint32_t occupied = perf_filled(preset);
    uint32_t sig = sc_slot + occupied * 257u;
    char line[48];
    for (uint32_t p = 0; p < 3u; p++) {
        const lgline_t *l = &preset->line[p];
        const char *name = l->s.patch ? pname(l->s.patch) : "---";
        sig = (sig * 16777619u ^ l->s.patch) * 16777619u ^ l->enabled;
        for (uint32_t i = 0; name[i]; i++) sig = sig * 16777619u ^ (uint8_t)name[i];
    }
    for (uint32_t i = 0; msg[i]; i++) sig = sig * 16777619u ^ (uint8_t)msg[i];
    for (uint32_t band = 0; band < 4u; band++) {
        uint32_t y = band * 60u;
        if (!scr_full && old_sig[band] == sig) continue;
        cv_begin(240, 60, C_BLACK); cv_oy = -(int32_t)y;
        if (band == 0u) {
            const char *header = "SALVAR PERFORMANCE";
            cv_text((240 - text_w(&FONT_S, header)) / 2, 4, &FONT_S, header, COL_WHITE);
            cv_rect(4, 23, 232, 2, MIDI_BLUE);
            cv_rect(4, 30, 232, 25, RGB(8, 40, 85));
            cv_text(10, 34, &FONT_S, "K1 DESTINO", COL_WHITE);
            line[0] = 0; scat(line, nb(sc_slot + 1u, 2)); scat(line, " / 16");
            cv_text(230 - text_w(&FONT_S, line), 34, &FONT_S, line, COL_WHITE);
        } else if (band == 1u) {
            cv_rect(7, 68, 3, 16, occupied ? COL_ORG : MIDI_BLUE);
            cv_text(17, 68, &FONT_S, occupied ? "OCUPADO" : "VAZIO", occupied ? COL_ORG : MIDI_BLUE);
        } else if (band == 2u) {
            if (msg[0]) cv_text(7, 158, &FONT_S, msg, msg_c);
        } else {
            cv_rect(4, 181, 232, 2, MIDI_BLUE);
            cv_rect(4, 187, 232, 49, RGB(8, 40, 85));
            cv_text(10, 190, &FONT_S, "CHORD: SALVAR", COL_WHITE);
            cv_text(10, 211, &FONT_S, "BT: CANCELAR", COL_WHITE);
        }
        if (occupied && (band == 1u || band == 2u)) for (uint32_t p = 0; p < 3u; p++) {
            const lgline_t *l = &preset->line[p];
            const char *name = l->s.patch ? pname(l->s.patch) : "---";
            int32_t yy = 89 + (int32_t)p * 20;
            cv_text(7, yy, &FONT_S, p == 0u ? "EP1" : p == 1u ? "EP2" : "PAD", MIDI_BLUE);
            line[0] = 0;
            for (uint32_t i = 0; name[i] && i < sizeof line - 1u; i++) {
                line[i] = name[i]; line[i + 1u] = 0;
                if (text_w(&FONT_S, line) > 145) { line[i] = 0; break; }
            }
            cv_text(42, yy, &FONT_S, line, l->s.patch ? COL_WHITE : COL_DIM);
            if (l->s.patch) cv_text(205, yy, &FONT_S, l->enabled ? "ON" : "OFF", l->enabled ? MIDI_BLUE : COL_DIM);
        }
        cv_oy = 0; cv_blit(0, y); old_sig[band] = sig;
    }
    scr_full = 0u;
}

static void screen_draw(void)
{
    uint8_t graph = smk_controller_active && !midi_vel_config && !lgs_midi_audio_diag_active && !splash_until;
    uint8_t configgraph = smk_controller_active && midi_vel_config && !splash_until;
    uint8_t catgraph = !smk_controller_active && ov == OV_CATALOG && !splash_until;
    uint8_t editgraph = !smk_controller_active && mode == M_EDIT && ov == OV_NONE && !splash_until;
    uint8_t savegraph = !smk_controller_active && mode != M_PATCH && ov == OV_SC && !splash_until;
    uint8_t perfgraph = !smk_controller_active && mode == M_PERF && ov == OV_NONE && page_btn < 0 && !splash_until;
    uint8_t paramgraph = !smk_controller_active && mode == M_PERF && ov == OV_NONE && page_btn >= 0 && (page_id() == PG_ARP || page_id() == PG_LFO || page_id() == PG_LFODEST || page_id() == PG_OSC1 || page_id() == PG_OSC2 || page_id() == PG_OSCMOD || page_id() == PG_FILTER || page_id() == PG_FILTER2 || page_id() == PG_AENV || page_id() == PG_FENV || page_id() == PG_VOICE || page_id() == PG_OUTPUT) && !splash_until;
    uint8_t fxgraph = !smk_controller_active && mode == M_PERF && lgs_three_layers && ov == OV_NONE && page_btn >= 0 && page_is_fx(page_id()) && !splash_until;
    if (graph != midi_graph_active) { scr_full = 1u; midi_graph_active = graph; }
    if (configgraph != midi_config_graph_active) { scr_full = 1u; midi_config_graph_active = configgraph; }
    if (catgraph != catalog_graph_active) { scr_full = 1u; catalog_graph_active = catgraph; }
    if (editgraph != edit_graph_active) { scr_full = 1u; edit_graph_active = editgraph; }
    if (savegraph != save_graph_active) { scr_full = 1u; save_graph_active = savegraph; }
    if (perfgraph != performance_graph_active) { scr_full = 1u; performance_graph_active = perfgraph; }
    if (paramgraph != param_graph_active) { scr_full = 1u; param_graph_active = paramgraph; }
    if (fxgraph != fx_graph_active) { scr_full = 1u; fx_graph_active = fxgraph; }
    scr_clear();
    if (graph) { screen_controller(); midi_graph_draw(); return; }
    if (configgraph) { screen_controller(); midi_config_graph_draw(); return; }
    if (catgraph) { catalog_graph_draw(); return; }
    if (perfgraph) { screen_perf(); performance_graph_draw(); return; }
    if (editgraph) { screen_edit(); edit_graph_draw(); return; }
    if (paramgraph) { screen_page(); param_graph_draw(); return; }
    if (fxgraph) { screen_page(); fx_graph_draw(); return; }
    if (savegraph) { screen_sc(); save_graph_draw(); return; }
    if (smk_controller_active) screen_controller();
    else if (ov == OV_CHECK) screen_check();
    else if (ov == OV_SC) screen_sc();
    else if (ov == OV_FAVSAVE) screen_favsave();
    else {
        if (page_btn >= 0 && mode != M_EDIT) screen_page();
        else if (mode == M_PATCH) screen_patch();
        else if (mode == M_PERF) screen_perf();
        else screen_edit();
        if (mode != M_EDIT && page_btn < 0) rows_footer();
        else if (msg[0]) rowf(11, msg_c, msg, 0, 0, 0);
        else if (bar[0]) rowf(11, COL_ACC, bar, 0, 0, 0);
    }
    scr_flush();
}

/* ---- LEDs --------------------------------------------------------------------------------------- */
static const uint8_t CAT_RGB[LGS_NCAT + 1][3] = {
    {0, 0, 0}, {255, 200, 40}, {255, 255, 255}, {255, 120, 60}, {200, 80, 255}, {60, 200, 120}, {80, 220, 220}, {255, 230, 140},
    {255, 90, 40}, {255, 150, 80}, {60, 120, 255}, {120, 90, 255}, {255, 60, 160}, {160, 255, 80}, {255, 100, 100}, {150, 150, 150}};

static void pad_rgb(uint32_t p, uint32_t r, uint32_t g, uint32_t b, uint32_t pct)
{
    padled_set(p, (uint8_t)(r * pct / 100u), (uint8_t)(g * pct / 100u), (uint8_t)(b * pct / 100u));
}

static uint32_t blink_pct(void) { return (fm1_ms >> 8) & 1u ? 100u : 10u; }      /* the selected pad: about 2 Hz */

static void leds_update(void)
{
    uint32_t p;
    for (p = 0; p < 16u; p++) {
        if (smk_controller_active) {
            const lgs_controller_t *c = &lgs_midi_bridge.controller;
            if (c->profile.pads[p].behavior == LGS_MP_CC_TOGGLE && c->pad_toggle[p])
                pad_rgb(p, 255u, 255u, 255u, 100u);
            else pad_rgb(p, (uint32_t)midi_active_colors[p][0] * 255u / 127u,
                    (uint32_t)midi_active_colors[p][1] * 255u / 127u,
                    (uint32_t)midi_active_colors[p][2] * 255u / 127u,
                    c->pads[p] ? 100u : 30u);
        } else if (ov == OV_CATALOG) {
            uint32_t i = (catalog_idx / 16u) * 16u + p;
            if (!catalog_id(i)) pad_rgb(p, 0, 0, 0, 0);
            else if (i == catalog_idx) pad_rgb(p, 255, 255, 255, blink_pct());
            else pad_rgb(p, 40, 120, 255, 40);
        } else if (ov == OV_SC) {
            if (mode == M_PATCH && p == 0u) pad_rgb(p, 40, 90, 255, 90);
            else if (mode == M_PATCH && p == 1u) pad_rgb(p, 255, 40, 30, 90);
            else pad_rgb(p, 0, 0, 0, 0);
        } else if (ov == OV_FAVSAVE) {
            if (p == fs_pad) pad_rgb(p, 255, 255, 255, (fm1_ms >> 8) & 1u ? 100u : 20u); else pad_rgb(p, 0, 0, 0, 0);
        } else if (mode == M_PATCH && drum_pads) {
            uint32_t hit = drum_stamp[0][p & 7u] && eng_t + 1u - drum_stamp[0][p & 7u] < FS / 10u;
            if (hit) pad_rgb(p, 255, 255, 255, 100); else pad_rgb(p, 166, 66, 255, 70);
        } else if (mode == M_PATCH) {
            uint32_t idx = kb_bank * 16u + p;
            if (!db.fav[idx]) pad_rgb(p, 0, 0, 0, 0);                  /* nothing assigned: dark */
            else if (pat_cat == 1u && pat_idx == idx) pad_rgb(p, 255, 255, 255, blink_pct());   /* selected: white, blinking */
            else { const uint8_t *c = CAT_RGB[patch_cat_of(db.fav[idx])]; pad_rgb(p, c[0], c[1], c[2], 40); }
        } else if (mode == M_PERF) {
            if (p < 8u) {
                uint32_t idx = (uint32_t)scene_pad_bank * 8u + p;
                if (!perf_filled(&db.perf[idx])) pad_rgb(p, 0, 0, 0, 0);
                else if (cur_slot == (int32_t)idx) pad_rgb(p, 80, 255, 120, 100u);
                else pad_rgb(p, 60, 140, 255, 40);
            } else if (!scene_pad_bank && p < 11u) {
                uint32_t line = p - 8u;
                if (cur.line[line].enabled) pad_rgb(p, 80, 255, 120, active_line == line ? 100u : 65u);
                else pad_rgb(p, 255, 100, 50, active_line == line ? 55u : 25u);
            } else if (!scene_pad_bank && p == 11u) {
                pad_rgb(p, 255, 30, 30, global_mute_active ? blink_pct() : 22u);
            } else if (!scene_pad_bank) {
                uint32_t focus = p - 12u;
                uint32_t selected = page_btn >= 0 && page_is_fx(page_id()) && (focus == 3u ? fx_focus < 0 : fx_focus == (int8_t)focus);
                pad_rgb(p, 170, 80, 255, selected ? 100u : 32u);
            } else if (p == 15u) pad_rgb(p, 80, 200, 255, 40u);
            else pad_rgb(p, 0, 0, 0, 0);
        } else pad_rgb(p, 0, 0, 0, 0);
    }
    padled_flush();
    fm1_led_key(BTN_KNOB_BANK, smk_controller_active ? lgs_midi_bridge.controller.knob_bank : (mode == M_PATCH || ov == OV_CATALOG));
    fm1_led_key(BTN_FADER_BANK, smk_controller_active ? lgs_midi_bridge.controller.fader_bank : (mode == M_PERF && ov != OV_CATALOG));
    fm1_led_key(BTN_OCT_DOWN, oct_shift < 0);
    fm1_led_key(BTN_OCT_UP, oct_shift > 0);
    fm1_led_key(BTN_EDIT, smk_controller_active ? (midi_vel_config && !midi_config_saving) : mode == M_EDIT);
    fm1_led_key(BTN_SEQ, 0);
    fm1_led_key(BTN_REC, smk_controller_active && lgs_midi_audio_diag_active);
    for (p = 0; p < sizeof PGBTN / sizeof PGBTN[0]; p++)
        fm1_led_key(PGBTN[p].btn, smk_controller_active ? (PGBTN[p].btn == BTN_GLO && midi_vel_config) :
                    ov == OV_SC && mode != M_PATCH ? PGBTN[p].btn == BTN_ENV : page_btn == (int8_t)p);
    fm1_led_key(BTN_SAVE, !smk_controller_active && ov == OV_SC);
    fm1_led_key(BTN_LEFT, !smk_controller_active && (ov == OV_CATALOG));
    fm1_led_key(BTN_RIGHT, !smk_controller_active && (ov == OV_CATALOG));
}

#include "lgs_midi.h"

/* ---- pedal, wheels, per-line sustain / bend / mod ----------------------------------------------- */
static struct { uint32_t since, ready, rest_high, cand; } ped;

static void pedal_poll(void)                    /* the pedal's rest polarity is the level seen at power-on (smk_sustain.h) */
{
    uint32_t raw = fm1_in.pedal, high, old = pedal_down;
    if (fm1_in.frames < 16u) return;
    if (!ped.ready) {
        high = raw >= 512u;
        if (!ped.since || high != ped.rest_high) { ped.rest_high = high; ped.since = fm1_ms + 1u; }
        if (fm1_ms + 1u - ped.since >= 100u) ped.ready = 1;
        return;
    }
    high = ped.rest_high ? raw < 256u : raw > 768u;
    if (pedal_down) high = ped.rest_high ? raw < 768u : raw > 256u;
    if (high != ped.cand) { ped.cand = high; ped.since = fm1_ms; }
    if (fm1_ms - ped.since >= 12u) pedal_down = high;
    if (old != pedal_down && smk_controller_active && lgs_midi_bridge_ready)
        lgs_ctl_pedal(&lgs_midi_bridge.controller, pedal_down);
}

static void wheels_poll(void)                   /* as obv_smk.h smk_wheels, without the MIDI output */
{
    enum { DEAD = 12, MOD_LO = 485, MOD_HI = 615 };
    static int32_t mlo, mhi;
    int32_t m = fm1_in.wheel[1], mw, b;
    if (fm1_in.frames < 300u) return;
    if (smk_controller_active && lgs_midi_bridge_ready) {
        lgs_controller_t *c = &lgs_midi_bridge.controller;
        if (midi_calibrating) {
            static uint32_t cal_ui_at;
            uint32_t p = fm1_in.wheel[0], mod = fm1_in.wheel[1];
            if (p < midi_cal_capture.pitch_low) midi_cal_capture.pitch_low = (uint16_t)p;
            if (p > midi_cal_capture.pitch_high) midi_cal_capture.pitch_high = (uint16_t)p;
            if (mod < midi_cal_capture.mod_low) midi_cal_capture.mod_low = (uint16_t)mod;
            if (mod > midi_cal_capture.mod_high) midi_cal_capture.mod_high = (uint16_t)mod;
            if (fm1_ms - cal_ui_at >= 200u) { cal_ui_at = fm1_ms; ui_dirty = 1u; }
            return;
        }
        for (uint32_t w = 0; w < 2u; w++) {
            uint32_t was_known = c->wheel_known & (1u << w), before = c->write;
            if (!w) {
                int32_t bend = smk_pw_bend(&smk_pitch_calibration, fm1_in.wheel[0], fm1_ms);
                lgs_ctl_pitch14(c, (uint32_t)clampi(8192 + bend * 8192 / (SMK_PW_ST * 4096), 0, 16383), 256u);
            } else {
                uint32_t raw = fm1_in.wheel[w];
                if (db.midi_global.calibrated) {
                    uint32_t low = db.midi_global.mod_low, high = db.midi_global.mod_high;
                    raw = (uint32_t)clampi((int32_t)raw, (int32_t)low, (int32_t)high);
                    raw = 485u + (raw - low) * 135u / (high - low);
                }
                lgs_ctl_wheel(c, w, raw);
            }
            if (was_known && before != c->write)
                midi_show_control(w ? MIDI_VIEW_MOD : MIDI_VIEW_PITCH, w, c->wheel_sent[w]);
        }
        return;
    }
    if (!mhi) { mlo = m < MOD_LO ? m : MOD_LO; mhi = m > MOD_HI ? m : MOD_HI; }
    if (m < mlo) mlo = m;
    if (m > mhi) mhi = m;
    mw = mhi - m <= DEAD ? 0 : (mhi - m - DEAD) * 127 / (mhi - mlo - DEAD > 1 ? mhi - mlo - DEAD : 1);
    mod_w = (uint8_t)clampi(mw > midi_mod ? mw : midi_mod, 0, 127);
    ctl_vib = mod_w;
    b = smk_pw_bend(&smk_pitch_calibration, fm1_in.wheel[0], fm1_ms) * 8192 / (SMK_PW_ST * 4096);
    ctl_wheel_bend = clampi(b, -8192, 8191);
}

static void flags_apply(void)                   /* the lines' sustain / bend / mod settings -> engine routing */
{
    uint32_t p, sus = 0, bend_off = 0, vib_off = 0, key = mod_w;
    for (p = 0; p < LGS_NLINE; p++) {
        uint32_t f = mode == M_PATCH ? (uint32_t)(LF_SUSTAIN | LF_BEND) : cur.line[p].flags;
        uint32_t act = f >> LF_MOD_SHIFT & 7u;
        if (f & LF_SUSTAIN) sus |= 1u << p;
        if (!(f & LF_BEND)) bend_off |= 1u << p;
        if (act != MOD_DEFAULT) vib_off |= 1u << p;
        mod_act[p] = (uint8_t)act;
        key |= act << (8u + 3u * p);
    }
    ctl_bend_off = bend_off;
    ctl_vib_off = vib_off;
    ctl_sustain = 0;
    ctl_hold = (pedal_down || midi_sus) ? sus : 0u;
    if (key != mod_key) {                       /* the wheel or an action changed: levels and cutoff offsets follow */
        mod_key = key;
        for (p = 0; p < LGS_NLINE; p++) {
            if (mode == M_PATCH) { if (p == 0u) part_levels(0, &pat, 99); }
            else if (ov == OV_CATALOG && catalog_preview_active && p == catalog_layer) part_levels(p, &catalog_sound, cur.line[p].vol);
            else if (cur.line[p].s.patch) part_levels(p, &cur.line[p].s, cur.line[p].vol);
        }
    }
}

/* ---- the frame ---------------------------------------------------------------------------------- */
static uint32_t keys_prev;
static uint8_t ui_ready, keys_busy;

/* The keybed is read by a timer interrupt; this turns its edges into notes. It runs at the top of every frame and also while the
 * LCD transfers a strip (app_idle): a full redraw keeps the main loop in lcd_sync for tens of milliseconds, and a note played
 * meanwhile used to wait for it. */
static void lgs_keys_service(void)
{
    uint32_t keys, down, up, k;
    int32_t e;
    if (!ui_ready || keys_busy) return;
    keys_busy = 1;
    keys = fm1_in.notes; down = keys & ~keys_prev; up = keys_prev & ~keys;
    for (k = 0; k < 27u; k++) {
        if (down >> k & 1u) {
            if (smk_controller_active && lgs_midi_bridge_ready) lgs_ctl_key(&lgs_midi_bridge.controller, k + SMK_KEY_F3, KEY_VEL(k));
            else kb_note(1, KEY0 + k, KEY_VEL(k));
        }
        if (up >> k & 1u) {
            if (smk_controller_active && lgs_midi_bridge_ready) lgs_ctl_key(&lgs_midi_bridge.controller, k + SMK_KEY_F3, 0);
            else kb_note(0, KEY0 + k, 0);
        }
    }
    keys_prev = keys;
    if (smk_controller_active && (down || up)) { if (down) midi_show_control(MIDI_VIEW_KEYS, 0u, 0u); else if (midi_view == MIDI_VIEW_KEYS) midi_view_time = fm1_ms; ui_dirty = 1u; }
    while ((e = smk_extkey_take()) >= 0) {                      /* the keys beyond the 27 note keys */
        uint32_t kk = ((uint32_t)e >> 8) % FM1_NKEY, vel = (uint32_t)e & 0xFFu;
        if (smk_controller_active && lgs_midi_bridge_ready) {
            if (kk < FM1_NKEY) lgs_ctl_key(&lgs_midi_bridge.controller, kk, vel);
            if (vel) midi_show_control(MIDI_VIEW_KEYS, 0u, 0u);
            else if (midi_view == MIDI_VIEW_KEYS) midi_view_time = fm1_ms;
            ui_dirty = 1u;
        } else if (kk < FM1_NKEY) kb_note(vel ? 1u : 0u, 48u + kk, vel);
    }
    keys_busy = 0;
}

static void lgs_ui_init(void)
{
    uint32_t i;
    cat_init();
    obv_engines[OBV_FM2] = obv_engines[OBV_ORG] = obv_engines[OBV_FM6] = obv_engines[OBV_VOC] = &lgs_clipper_ops;
    lgs_fx_init();
    (void)lgs_user_bank_init();             /* read-only A/B validation before the main DB sanitizes user-voice references */
    if (!lgs_store_load()) db_defaults();
    if (db.midi_global.calibrated) {
        smk_pitch_calibration.pc = db.midi_global.pitch_center;
        smk_pitch_calibration.plo = db.midi_global.pitch_low;
        smk_pitch_calibration.phi = db.midi_global.pitch_high;
        smk_pitch_calibration.drift_ms = fm1_ms;
    }
    midi_profile_active_slot = db.midi_profile_selected;
    memcpy(midi_active_colors, db.pad_colors[midi_profile_active_slot], sizeof midi_active_colors);
    lgs_ctl_profile_set(&lgs_midi_bridge.controller, &db.midi_profiles[midi_profile_active_slot]);
    lgs_ctl_octave_double_set(&lgs_midi_bridge.controller, (db.theme >> 21) & 3u);
    smk_midi_audio_mono = (uint8_t)((db.theme >> 23) & 1u);
    oct_shift = 0;
    midi_vel_key = lgs_midi_bridge.controller.profile.key_curve;
    midi_vel_pad = lgs_midi_bridge.controller.profile.pad_curve;
    lgs_velocity_curves_set(midi_vel_key, midi_vel_pad);
    splash_until = splash_ms ? fm1_ms + splash_ms : 0u;
    if (splash_ms && !splash_until) splash_until = 1u;
    for (i = 0; i < 4u; i++) fd_last[i] = fm1_in.fader[i];
    smk_pad_events = 1;
#ifndef OBV_HOST
    stack_paint();
#endif
    pat_cat = 1;
    pat_idx = 0;
    pat_select();
    part_apply(0, &pat, 99);
    fd_reset();
    ui_ready = 1;
    if (db.theme & LGS_BOOT_SYNTH_BIT) enter_perf();
    else controller_mode_set(1u, 0u);
}

static void lgs_frame(void)
{
    int32_t e;
    if (smk_controller_active && lgs_midi_bridge_ready)
        lgs_ctl_bass_time(&lgs_midi_bridge.controller, fm1_ms);
    lgs_keys_service();
    lgs_scene_apply_service();
    while ((e = smk_pad_take()) >= 0) {
        uint32_t p = ((uint32_t)e >> 8) & 15u;
        pad_vel = (uint32_t)e & 255u;
        if (splash_until && pad_vel) { splash_until = 0; ui_dirty = 1; }
        if (pad_vel) pad_press(p); else pad_release(p);
    }
    if (smk_controller_active && lgs_midi_bridge_ready) {
        static uint32_t pressure_at;
        if (fm1_ms - pressure_at >= 20u) {
            uint8_t pressure[16];
            for (uint32_t p = 0; p < 16u; p++) pressure[p] = fm1_in.pad_press[p];
            lgs_ctl_pad_pressures(&lgs_midi_bridge.controller, pressure);
            pressure_at = fm1_ms;
        }
    }
    pads_hold_poll();
    buttons_poll();
    knobs_poll();
    faders_poll();
    midi_poll();
    if (!smk_controller_active && (mode == M_PERF || mode == M_EDIT) && lgs_three_layers && ov != OV_CATALOG) {
        uint8_t configured = 16u;
        for (uint32_t p = 0; p < LGS_NLINE; p++) {
            configured |= cur.line[p].s.snd[0] ? 1u : 0u;
            configured |= cur.line[p].s.snd[1] ? 2u : 0u;
            configured |= cur.line[p].s.snd[3] ? 4u : 0u;
            configured |= cur.line[p].s.snd[2] ? 8u : 0u;
        }
        ctl_fx_send_override = configured;
    } else ctl_fx_send_override = 0u;
#if !defined(OBV_HOST) && !defined(OBV_WASM)
    {
        static uint8_t raw[155], converted[128], input_packed, waiting, checked;
        if (!waiting && usb_dx7_pending) {
            waiting = (uint8_t)usb_dx7_take(raw, &input_packed);
            checked = 0u;
        }
        if (waiting && !checked) {
            int valid = 0;
            if (input_packed) {
                uint8_t unpacked[156];
                fm6_unpack(raw, unpacked);
                valid = lgs_dx7_pack(unpacked, converted) && !memcmp(converted, raw, sizeof converted);
            } else valid = lgs_dx7_pack(raw, converted);
            if (!valid) {
                waiting = 0u;
                say("DX7 voice invalid", COL_RED, 3000u);
            } else {
                checked = 1u;
                say("DX7 waiting", COL_ORG, 3000u);
            }
        }
        if (waiting && checked && flash_ok && engine_quiet() && !fm1_in.notes && !fm1_in.keys && usb_audio_save_begin()) {
            int slot;
            fm1_wdt_feed();
            slot = lgs_user_bank_store_voice(converted);
            usb_audio_save_end();
            waiting = 0u;
            if (slot >= 0) say("DX7 voice saved", COL_GRN, 3000u);
            else if (slot == -2) say("FM6 library full", COL_RED, 3000u);
            else say("DX7 save failed", COL_RED, 3000u);
        }
    }
#endif
    pedal_poll();
    wheels_poll();
    flags_apply();
    ov_timers();
    meters_poll();
    if (save_pending) {
        int rc = lgs_store_commit();
        if (midi_config_saving) {
            if (!rc && (uint32_t)(fm1_ms - midi_save_started) >= 2000u) rc = -1;
        }
        if (rc) {
            save_pending = 0;
            if (midi_config_saving) {
                midi_config_saving = 0u;
                if (rc > 0) { lgs_ctl_octave_double_set(&lgs_midi_bridge.controller, midi_octave_double_edit); midi_vel_config = 0u; midi_calibrating = 0u; }
                else {
                    db.theme = midi_theme_before; db.midi_profile_selected = midi_slot_before;
                    db.midi_global = midi_global_before; db.midi_profiles[midi_profile_active_slot] = midi_profile_before;
                    lgs_midi_bridge.controller.profile = midi_controller_before;
                    smk_pitch_calibration = midi_pitch_before;
                    lgs_velocity_curves_set(midi_controller_before.key_curve, midi_controller_before.pad_curve);
                    midi_rpn_pending = 1u; midi_config_error = 1u;
                }
                ui_dirty = 1u;
            }
            if (rc > 0) say(save_ok, COL_GRN, 2000);
            else say("Save failed", COL_RED, 3000);
        }
    }
    {
        static int32_t master_was = -1;                      /* the master volume knob: a bar while it moves, nothing otherwise */
        if (master_was < 0) master_was = smk_master;
        if (smk_master != master_was) {
            master_was = smk_master;
            bar_set("VOLUME", (uint32_t)(smk_master * 100 / 1023), 100, "%");
        }
    }
    if (lgs_midi_bridge_poll() && smk_controller_active) {
        if (lgs_midi_bridge.controller.connected) midi_rpn_pending = 1u;
        ui_dirty = 1;
    }
    if (smk_controller_active && midi_rpn_pending) {
        lgs_controller_t *c = &lgs_midi_bridge.controller;
        if (c->connected && !c->blocked && c->write - c->read <= LGS_CTL_QUEUE - 6u) {
            uint32_t status = 0xb0u | (c->profile.pitch_channel - 1u);
            lgs_ctl_emit(c, status, 101u, 0u); lgs_ctl_emit(c, status, 100u, 0u);
            lgs_ctl_emit(c, status, 6u, db.midi_global.bend_range); lgs_ctl_emit(c, status, 38u, 0u);
            lgs_ctl_emit(c, status, 101u, 127u); lgs_ctl_emit(c, status, 100u, 127u);
            midi_rpn_pending = 0u;
        }
    }
    if (smk_controller_active && !midi_vel_config && !splash_until) {
        static uint32_t midi_redraw_at;
        if (fm1_ms - midi_redraw_at >= 80u) { midi_redraw_at = fm1_ms; ui_dirty = 1u; }
    }
    if (!smk_controller_active && mode == M_PERF && ov == OV_NONE && page_btn < 0 && !splash_until) {
        static uint32_t battery_poll_at;
        static uint8_t battery_last = 255u;
        if (battery_last == 255u || fm1_ms - battery_poll_at >= 500u) {
            uint8_t batt = (uint8_t)midi_battery_bars();
            if (battery_last != batt) { battery_last = batt; ui_dirty = 1u; }
            battery_poll_at = fm1_ms;
        }
    }
    if (ui_dirty) { ui_dirty = 0; screen_draw(); }
    leds_update();
}
