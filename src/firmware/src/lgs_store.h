/* SPDX-License-Identifier: GPL-3.0-only */
/* User data persistence (T1.9). A stored image is accepted only when magic, version, size and CRC match; its content is
 * then sanitized so that a stale or damaged image can never put the engine in an undefined state.
 * Simulator: the page keeps the image in localStorage and hands it over before the first frame (sim.c).
 * Device: two copies (A/B, lgs_ab.h) in the user-data windows 0x99000 and 0x9B000 through platform.c's sector_save, which
 * goes through the guarded flash primitives; written only when nothing sounds (flash erase masks the interrupts). */
#include "lgs_ab.h"

static void sound_sanitize(sound_t *s)
{
    uint32_t i;
    uint32_t user_slot;
    if (lgs_user_patch_slot(s->patch, &user_slot)) {
        /* Keep missing DX7 references so the preset can be reported as stale without losing data. */
        for (i = 0; i < 4u; i++) if (s->tw[i] > 127u) s->tw[i] = 127u;
        for (i = 0; i < 4u; i++) if (s->snd[i] > 127u) s->snd[i] = 127u;
        return;
    }
    if (s->patch && !pat_by_id(s->patch)) { memset(s, 0, sizeof *s); return; }
    for (i = 0; i < 4u; i++) {
        if (s->tw[i] > 127u) s->tw[i] = 127;
        if (s->snd[i] > 127u) s->snd[i] = 127;
    }
}

static uint16_t id_remap(uint32_t gen, uint32_t id) { return id && id < LGS_IDMAP_N[gen] ? LGS_IDMAP[gen][id] : 0u; }

static void sound_remap(sound_t *s, uint32_t gen)
{
    if (lgs_user_patch_slot(s->patch, 0)) return;
    uint16_t n = id_remap(gen, s->patch);
    if (n) {
        const lgs_patch_t *p = pat_by_id(n);
        s->patch = n;
        if (p && !memcmp(p->name, "FM Mock ", 8u)) {
            sound_t replacement;
            sound_defaults(&replacement, n);
            memcpy(s->tw, replacement.tw, sizeof s->tw);
        }
    } else memset(s, 0, sizeof *s);              /* a removed patch leaves its slot empty */
}

/* An image written before the last renumbering (generation 0: up to 0.1.12, 1: up to 0.1.13): every patch id goes through its
 * generation's table in LGS_IDMAP, once. */
static void db_migrate(void)
{
    uint32_t i, l, p, g = db.theme >> 8 & 0xFFu;
    if (g >= LGS_IDMAP_GENS) return;
    for (i = 0; i < LGS_NFAV; i++) { sound_t s = {0}; s.patch = db.fav[i]; sound_remap(&s, g); db.fav[i] = s.patch; }
    for (p = 0; p < LGS_NPERF; p++)
        for (l = 0; l < LGS_NLINE; l++) sound_remap(&db.perf[p].line[l].s, g);
    db.theme = (db.theme & 0xFFFF00FFu) | LGS_ID_GEN << 8; /* preserve boot preference in the reserved high bits */
    db_dirty = 1;
}

static void db_sanitize(void)
{
    uint32_t i, l;
    lgs_midi_global_t *g = &db.midi_global;
    if (g->bend_range < 1u || g->bend_range > 12u) g->bend_range = 2u;
    if (g->calibrated != 1u || g->pitch_low >= g->pitch_center || g->pitch_center >= g->pitch_high ||
        g->pitch_high > 1023u || g->mod_low >= g->mod_high || g->mod_high > 1023u ||
        g->pitch_center - g->pitch_low < 20u || g->pitch_high - g->pitch_center < 20u || g->mod_high - g->mod_low < 40u)
        g->calibrated = 0u;
    if (db.midi_profile_selected >= LGS_MIDI_PROFILE_COUNT) db.midi_profile_selected = 0u;
    for (i = 0; i < LGS_MIDI_PROFILE_COUNT; i++)
        if (!lgs_midi_profile_valid(&db.midi_profiles[i])) lgs_midi_profile_default(&db.midi_profiles[i]);
    for (i = 0; i < sizeof db.pad_colors; i++)
        if (((uint8_t *)db.pad_colors)[i] > 127u) ((uint8_t *)db.pad_colors)[i] = 127u;
    for (i = 0; i < LGS_NFAV; i++) if (db.fav[i] && !lgs_user_patch_slot(db.fav[i], 0) && !pat_by_id(db.fav[i])) db.fav[i] = 0u;
    for (i = 0; i < LGS_NPERF; i++)
        for (l = 0; l < LGS_NLINE; l++) {
            lgline_t *x = &db.perf[i].line[l];
            sound_sanitize(&x->s);
            if (x->origin > LGS_NFAV) x->origin = 0;
            if (x->hi > 10u) x->hi = 10;
            if (x->lo > 10u) x->lo = 10;
            if (x->hi < x->lo) x->hi = x->lo;
            if (x->vol > 127u) x->vol = 127;
            if (x->enabled > 1u) x->enabled = 0u;
            if (x->pan < -64 || x->pan > 63) x->pan = 0;
            if (x->cents < -100 || x->cents > 100) x->cents = 0;
            if (x->cutoff > 127u) x->cutoff = 127u;
            if ((x->flags >> LF_MOD_SHIFT & 7u) >= MOD_N) x->flags &= ~(7u << LF_MOD_SHIFT);
            if (line_oct(x) < -2 || line_oct(x) > 2) line_oct_set(x, 0);
            if (!lgs_user_patch_slot(x->s.patch, 0)) db.preset_extra[i].voice_revision[l] = 0u;
        }
    for (i = 0; i < LGS_NPERF; i++) {
        for (l = 0; l < LGS_NFX; l++) if (db.preset_extra[i].fx[l] > PDEF[P_CHO_RATE + l].max) db.preset_extra[i].fx[l] = PDEF[P_CHO_RATE + l].max;
        if (db.preset_extra[i].master > 1023u) db.preset_extra[i].master = 724u;
        db.preset_extra[i].reserved &= 15u;
        if (db.preset_extra[i].bpm < 40u || db.preset_extra[i].bpm > 240u) db.preset_extra[i].bpm = 120u;
        if (db.preset_extra[i].drive_type > 3u) db.preset_extra[i].drive_type = 0u;
        if (db.preset_extra[i].drive_amount > 127u) db.preset_extra[i].drive_amount = 60u;
        if (db.preset_extra[i].drive_tone > 127u) db.preset_extra[i].drive_tone = 90u;
    }
}

static void db_import_legacy(const lgs_db_v8_t *old, uint32_t version)
{
    memset(&db, 0, sizeof db);
    db.magic = old->magic; db.ver = LGS_DB_VER; db.gen = old->gen; db.theme = old->theme;
    memcpy(db.perf, old->perf, sizeof db.perf);
    db.midi_profile_selected = old->midi_profile_selected;
    memcpy(db.midi_profiles, old->midi_profiles, sizeof db.midi_profiles);
    if (version >= 6u) db.midi_global = old->midi_global; else db.midi_global.bend_range = 2u;
    if (version >= 7u) memcpy(db.pad_colors, old->pad_colors, sizeof db.pad_colors); else lgs_pad_colors_default();
    if (version >= 8u) memcpy(db.fav, old->patch_bank, sizeof db.fav);
    else for (uint32_t i = 0; i < 64u; i++) db.fav[i] = old->fav[i].patch;
    if (version >= 8u) for (uint32_t i = 0; i < 64u; i++) {
        uint16_t id = old->fav[i].patch; uint32_t j;
        if (!id) continue;
        for (j = 0; j < LGS_NFAV && db.fav[j] != id; j++) {}
        if (j == LGS_NFAV) for (j = 0; j < LGS_NFAV; j++) if (!db.fav[j]) { db.fav[j] = id; break; }
    }
    for (uint32_t i = 0; i < LGS_NPERF; i++) preset_extra_defaults(&db.preset_extra[i], &db.perf[i]);
}

static void db_import_v9(const lgs_db_v9_t *old)
{
    memset(&db, 0, sizeof db);
    db.magic = old->magic; db.ver = LGS_DB_VER; db.gen = old->gen; db.theme = old->theme;
    memcpy(db.fav, old->fav, sizeof db.fav); memcpy(db.perf, old->perf, sizeof db.perf);
    db.midi_profile_selected = old->midi_profile_selected;
    memcpy(db.midi_profiles, old->midi_profiles, sizeof db.midi_profiles);
    db.midi_global = old->midi_global; memcpy(db.pad_colors, old->pad_colors, sizeof db.pad_colors);
    for (uint32_t i = 0; i < LGS_NPERF; i++) preset_extra_defaults(&db.preset_extra[i], &db.perf[i]);
}

static void db_import_v10(const lgs_db_v10_t *old)
{
    memset(&db, 0, sizeof db);
    db.magic = old->magic; db.ver = LGS_DB_VER; db.gen = old->gen; db.theme = old->theme;
    memcpy(db.fav, old->fav, sizeof db.fav); memcpy(db.perf, old->perf, sizeof db.perf);
    db.midi_profile_selected = old->midi_profile_selected;
    memcpy(db.midi_profiles, old->midi_profiles, sizeof db.midi_profiles);
    db.midi_global = old->midi_global; memcpy(db.pad_colors, old->pad_colors, sizeof db.pad_colors);
    for (uint32_t i = 0; i < LGS_NPERF; i++) {
        memcpy(&db.preset_extra[i], &old->preset_extra[i], sizeof old->preset_extra[i]);
        db.preset_extra[i].bpm = 120u;
        db.preset_extra[i].drive_type = 0u; db.preset_extra[i].drive_amount = 60u; db.preset_extra[i].drive_tone = 90u;
    }
}

#define LGS_STORE_SCRATCH_BYTES (sizeof(db) > sizeof(lgs_db_v8_t) ? sizeof(db) : sizeof(lgs_db_v8_t))

#ifdef OBV_WASM
static const ab_io_t store_io = {0, 0, {0, 0}, 0, LGS_DB_MAGIC, LGS_DB_VER};
static uint8_t store_stage[LGS_STORE_SCRATCH_BYTES] __attribute__((aligned(4)));
static uint32_t store_stage_len;
static uint8_t lgs_store_valid;
static int32_t sim_store_result = 1;
static int lgs_store_load(void)
{
    lgs_store_valid = 0;
    if (store_stage_len == sizeof db && ab_image_ok(&store_io, store_stage, sizeof db)) memcpy(&db, store_stage, sizeof db);
    else if (store_stage_len == sizeof(lgs_db_v10_t)) {
        ab_io_t old = store_io; old.ver = 10u;
        if (!ab_image_ok(&old, store_stage, store_stage_len)) return 0;
        db_import_v10((const lgs_db_v10_t *)store_stage);
    }
    else if (store_stage_len == sizeof(lgs_db_v9_t)) {
        ab_io_t old = store_io; old.ver = 9u;
        if (!ab_image_ok(&old, store_stage, store_stage_len)) return 0;
        db_import_v9((const lgs_db_v9_t *)store_stage);
    }
    else {
        ab_io_t old = store_io; uint32_t version = 0u;
        if (store_stage_len == sizeof(lgs_db_v8_t)) version = 8u;
        else if (store_stage_len == sizeof(lgs_db_v7_t)) version = 7u;
        else if (store_stage_len == sizeof(lgs_db_v6_t)) version = 6u;
        else if (store_stage_len == sizeof(lgs_db_v5_t)) version = 5u;
        if (!version) return 0;
        old.ver = version;
        if (!ab_image_ok(&old, store_stage, store_stage_len)) return 0;
        memset(store_stage + store_stage_len, 0, sizeof store_stage - store_stage_len);
        db_import_legacy((const lgs_db_v8_t *)store_stage, version);
    }
    db_migrate();
    db_sanitize();
    lgs_store_valid = 1;
    return 1;
}
static void db_seal(void) { ab_seal(&store_io, &db, sizeof db, db.gen); }
static int lgs_store_commit(void) { return sim_store_result; }          /* the page stores the image (sim_db_export) */
#elif defined(OBV_HOST)
static uint8_t lgs_store_valid;
static int lgs_store_load(void) { return 0; }
static int lgs_store_commit(void) { return 1; }
#else
#define STORE_COPY_A 0x00099000u                          /* inside the user-data bank's allow-listed window (safety-audit.md) */
#define STORE_COPY_B 0x0009B000u
static const ab_io_t store_io = {sector_load, sector_save, {STORE_COPY_A, STORE_COPY_B}, 0x1000u, LGS_DB_MAGIC, LGS_DB_VER};
static ab_state_t store_st = {0, -1};
static uint8_t store_scratch[LGS_STORE_SCRATCH_BYTES] __attribute__((aligned(4)));
static uint8_t lgs_store_valid;

static int lgs_store_load(void)
{
    lgs_store_valid = 0;
    if (!flash_ok) return 0;
    if (!ab_load(&store_io, &store_st, (uint8_t *)&db, store_scratch, sizeof db)) {
        static union { lgs_db_v10_t v10; lgs_db_v9_t v9; lgs_db_v8_t v8; } legacy;
        ab_io_t old = store_io; uint32_t version; int found = 0, migrated = 0;
        old.ver = 10u;
        if (ab_load(&old, &store_st, (uint8_t *)&legacy.v10, store_scratch, sizeof legacy.v10)) { db_import_v10(&legacy.v10); found = migrated = 1; }
        if (!found) { old.ver = 9u; if (ab_load(&old, &store_st, (uint8_t *)&legacy.v9, store_scratch, sizeof legacy.v9)) { db_import_v9(&legacy.v9); found = migrated = 1; } }
        for (version = 8u; !found && version >= 5u; version--) {
            uint32_t size = version == 8u ? sizeof(lgs_db_v8_t) : version == 7u ? sizeof(lgs_db_v7_t) : version == 6u ? sizeof(lgs_db_v6_t) : sizeof(lgs_db_v5_t);
            memset(&legacy, 0, sizeof legacy); old.ver = version;
            if (ab_load(&old, &store_st, (uint8_t *)&legacy.v8, store_scratch, size)) { found = 1; break; }
        }
        if (!found) return 0;
        if (!migrated) db_import_legacy(&legacy.v8, version);
    }
    db_migrate();
    db_sanitize();
    lgs_store_valid = 1;
    return 1;
}

static int lgs_store_commit(void)                       /* 1 done, 0 not now (something sounds), -1 failed */
{
    int rc;
    if (!flash_ok) return -1;
    if (!engine_quiet() || fm1_in.notes || fm1_in.keys) return 0;
    for (uint32_t p = 0; p < 16u; p++) if (fm1_in.pad_st[p]) return 0;
    if (!usb_audio_save_begin()) return 0;
    fm1_wdt_feed();
    rc = ab_commit(&store_io, &store_st, (uint8_t *)&db, sizeof db);
    usb_audio_save_end();
    if (!rc) lgs_store_valid = 1u;
    return rc ? -1 : 1;
}
#endif
