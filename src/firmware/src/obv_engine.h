#if BOARD_SMK37
#include "smk_control.h"
#endif
/* SPDX-License-Identifier: GPL-3.0-only */
/* The engine: 8 voices for four sounds (one per track) in the audio ISR, as the originals' eight voice cards. The main
 * loop sends note events through a ring and writes the live patches and the controllers; the ISR owns the voices, the
 * held-note lists, the arpeggiators and the sustain. */
#ifndef RING_PUBLISH                            /* (one core: the ISR runs whole between two main-loop instructions) */
#define RING_PUBLISH() __asm__ volatile("" ::: "memory")
#endif
#ifndef RING_TAKE
#define RING_TAKE() __asm__ volatile("" ::: "memory")
#endif
#ifndef LGS_VOICE_COUNT
#define LGS_VOICE_COUNT 8u
#endif
#define NV LGS_VOICE_COUNT
#include "obv_keyboard_config.h"
#define NPART 4u                               /* the four tracks' sounds */
#define NCARD 8u                                /* the originals' voice cards: the tables below, the LEDs */
#define NHELD 16u
#define ENV_ONE (1 << 24)
#define LEVEL_FLOOR 2048                        /* -78 dB: a release below this frees the voice */

enum { E_IDLE, E_ATT, E_DEC, E_SUS, E_REL };
typedef struct { uint32_t stage; int32_t level; } env_t;   /* level Q24 */

typedef struct {                                /* a Clipper engine's per-voice state (lgs_engine_adapter.h) */
    uint32_t ph[3];
    int32_t s[8];
    int32_t a0;                                 /* amplitude at the start of the 32-sample window */
    int32_t eb[16];                             /* the window's second half, played one block later */
    uint8_t ok;
} lgs_ev_t;

typedef struct {
    osc_t o1, o2;
    int32_t guard_l,guard_r;
    uint32_t guard_in;
    uint32_t noise;
    env_t fe, ae;
    svf_state_t f1, f2;
    svf_coef_t c1, c2;
    uint32_t inc1, inc2, pw1, pw2;              /* this block's oscillator settings */
    int32_t amp0, amp1;                         /* Q15 at the block's start and end */
    int32_t pitch16, target16;                  /* Q16 semitones: the glide */
    int32_t det8;                               /* unison / dual offset, Q8 */
    int32_t gl, gr;                             /* pan gains Q12 */
    int32_t drift;                              /* the vintage random walk */
    uint32_t lfo_blk;                           /* blocks since the note on (LFO delay / fade) */
    int32_t lfo_fade;                           /* Q15 */
    uint32_t seq;                               /* allocation order */
    uint32_t release_frames;
    uint8_t note, vel, gate;                    /* gate: the key (or the arp) holds it */
    uint8_t key_combined;                     /* exclusive live keyboard gain, never sequenced */
    uint8_t seq_owned;                         /* pitch ownership; never stored in a pattern */
    uint8_t part;                               /* the track whose sound it is, 0..3 */
    uint8_t grp;                                /* a card of its sound's MONO / UNISON group */
    lgs_ev_t ev;
} voice_t;

#include "obv_multiengine.h"

/* four sounds, one per track (A's also sets the effects). The main loop writes, the ISR reads. */
static patch_t live_p[NPART];
#define live (live_p[0])                        /* track A's sound: the effects' settings are its */
/* the mixer (main loop writes): per track a level 0..127, a pan -64..64, a send into the effects 0..127; muted: bit t */
static volatile uint8_t ctl_mix_trim[NPART] = {64, 64, 64, 64};   /* per-patch level match: 64 = 0 dB, 255 = +12 dB */
static volatile uint8_t ctl_mix_lvl[NPART] = {100, 100, 100, 100};
static volatile uint8_t ctl_mix_cho[NPART] = {127, 127, 127, 127}, ctl_mix_dly[NPART] = {127, 127, 127, 127}, ctl_mix_rev[NPART] = {127, 127, 127, 127};   /* (VIBE) the three sends */
static volatile int8_t ctl_mix_pan[NPART];
static volatile uint8_t ctl_pad_cutoff = 127u;
static volatile uint8_t ctl_mix_drv[NPART];   /* (VIBE) the 4th send: DRIVE */
static volatile uint32_t ctl_mix_off;           /* bit t: track t silent (muted, or another one soloed) */
/* the next pattern's mixer, drive and master, prepared by the main loop with the pattern (pat_q), taken by the ISR on
 * the downbeat it swaps the pattern in: the mix changes with the first note, not a frame later */
typedef struct { uint8_t lvl[NPART], cho[NPART], dly[NPART], rev[NPART], drv[NPART]; int8_t pan[NPART]; uint32_t off;
                 uint8_t dv_type, dv_amt, dv_tone, dv_mix, m_vol, m_dj, m_drive, m_comp; } mxq_t;
static mxq_t mx_q;
static volatile uint32_t ctl_mx_swap;
static voice_t vc[NV];
static uint32_t vseq, rr;                       /* allocation counter, round-robin pointer */

/* main loop -> ISR: note events */
typedef struct { uint8_t type, note, vel, part, combined, external; } nev_t;   /* type 1 on, 0 off; part: the track's sound */
#define NQ 64u
static nev_t nq[NQ];
static volatile uint32_t nq_w, nq_r;
static void note_event_p(uint32_t part, uint32_t on, uint32_t note, uint32_t vel)
{
    if (nq_w - nq_r >= NQ) return;              /* a flood: drop (the ISR drains 64 per block) */
    nq[nq_w % NQ].combined = 0;
#if BOARD_SMK37
    nq[nq_w % NQ].external = (uint8_t)midi_input_active;
#endif
    nq[nq_w % NQ].part = (uint8_t)part;
    nq[nq_w % NQ].type = (uint8_t)on;
    nq[nq_w % NQ].note = (uint8_t)note;
    nq[nq_w % NQ].vel = (uint8_t)vel;
    RING_PUBLISH();
    nq_w++;
}
/* Returns 0 without touching the queue when unavailable/full/invalid. */
static int obv_engine_request(uint32_t part, uint32_t id)
{
    if (part >= NPART || !obv_engine_available(id) || nq_w - nq_r >= NQ) return 0;
    nq[nq_w % NQ] = (nev_t){2, (uint8_t)id, 0, (uint8_t)part};
    RING_PUBLISH();
    nq_w++;
    return 1;
}
/* Release overflow is drained after the FIFO: a saturated input cannot strand
 * a combined keyboard note. Note-ons are accepted atomically by the router. */
static volatile uint32_t keyboard_off[NPART][4];
static int keyboard_event(uint32_t p,uint32_t on,uint32_t n,uint32_t vel,uint32_t combined){
 if(nq_w-nq_r>=NQ){if(!on)keyboard_off[p][n>>5]|=1u<<(n&31u);return 0;}
 nq[nq_w%NQ]=(nev_t){(uint8_t)on,(uint8_t)n,(uint8_t)vel,(uint8_t)p,(uint8_t)combined,
#if BOARD_SMK37
 (uint8_t)midi_input_active
#else
 0
#endif
 };RING_PUBLISH();nq_w++;return 1;
}
static uint8_t keyboard_source;
static volatile uint8_t keyboard_gain[NPART]={100,100,100,100};
static void keyboard_gain_config(const keyboard_cfg_t*k){
 if(keyboard_valid(k))for(unsigned i=0;i<2;i++)keyboard_gain[k->part[i]]=k->level[i];
}
static volatile uint8_t keyboard_gain_alt[NPART]={100,100,100,100};
static void keyboard_gain_alt_config(const keyboard_cfg_t*k){
 if(keyboard_valid(k))for(unsigned i=0;i<2;i++)keyboard_gain_alt[k->part[i]]=k->level[i];
}
static uint32_t keyboard_voice_gain(const voice_t*v){return v->key_combined==2?keyboard_gain_alt[v->part]:keyboard_gain[v->part];}
static void note_event(uint32_t on, uint32_t note, uint32_t vel) { note_event_p(0, on, note, vel); }

/* the controllers (main loop writes) */
static volatile int32_t ctl_bend;               /* -8192..8191 */
static volatile uint32_t ctl_sustain, ctl_hold, ctl_cc7 = 127;   /* ctl_hold: bit p = sound p's HOLD */
#if BOARD_SMK37
static volatile uint32_t ctl_wheel_part;
static volatile int32_t ctl_wheel_bend;
static volatile int32_t ctl_vib;                /* the SMK-37's mod wheel 0..127: a vibrato from the LFO, up to +-1/2 semitone */
/* LiveGomezSynth per-part controller routing: bit p set = part p ignores the pitch bend / the mod wheel's vibrato;
 * ctl_mod_cut[p] is added to the part's cutoff (mod action FILTER / BRIGHT). All zero = every part follows the wheels. */
static volatile uint32_t ctl_bend_off, ctl_vib_off;
static volatile int8_t ctl_mod_cut[4];
#endif
static volatile int32_t ctl_seq_transpose; /* latched, all ANALOG sequences only */
static volatile uint32_t eng_t; /* rendered audio frames */
static uint8_t seq_note_source; /* ISR-scoped origin, including deferred engine-switch events */
static volatile int32_t ctl_tune8;              /* global tune, Q8 semitones */
static volatile uint32_t ctl_tempo = 120, ctl_ext_quarter;   /* MIDI clock: frames per quarter, 0 = none */
static volatile uint32_t ctl_arp_restart, ctl_panic;
static volatile uint32_t lgs_part_release_request;
static volatile uint32_t lgs_scene_release_request;
static volatile uint32_t lgs_scene_release_boundary;

/* ISR -> main loop */
static volatile int32_t ui_vlevel[NV];          /* each voice's amp envelope, Q15 */
static volatile uint8_t ui_vnote[NV];
static volatile uint32_t ui_render_us, ui_arp_step;
#if OBV_VOICE_HW
static volatile uint32_t ui_render_peak_us,ui_render_overruns,ui_render_budget_us;
#endif
#define SCOPE_N 240u
static int16_t scope[SCOPE_N];
static volatile uint32_t scope_state, scope_stride = 4;   /* 0 idle, 1 armed, 2 running, 3 done */

/* ---- the held notes (ISR): in order of pressing, physically down or held by the pedal / latch */
static struct { uint8_t note, vel, phys, combined; } held[NPART][NHELD];   /* per sound: its keys */
static uint32_t nheld[NPART];
static uint32_t rnd_state = 0x9E3779B9u;

/* ---- the four sounds as the ISR sees them: the patch, its LFO (global per sound, as the originals'), the numbers
 * derived from the patch once per block */
typedef struct {
    const patch_t *p;
    uint32_t lfo_ph, lfo_rnd_a, lfo_rnd_b;
    int32_t lfo_val;                            /* this block, Q15 */
    int32_t last_pitch16;                       /* where a glide starts from */
#if BOARD_SMK37
    int32_t bend_sm;
#endif
    int32_t fenv_amt, keytrk, velflt, lfo_pd, lfo_fd, lfo_pwd, lfo_ad, wheel_q, bend8, env_o2, det_fine8;
    int32_t lvl1, lvl2, lvln, drive_q12, reso_k, vint, sus_f, sus_a, gain_q12, morph_q;
    int32_t cut_sm, reso_sm;                    /* CUTOFF and RESO slewed (Q8), ~25 ms: a CC sweep in semitone steps glides */
    uint32_t pw1_base, pw2_base, w1, w2, ftype, sync_on, xmod_q, glide_k;
} part_t;
static part_t pt[NPART] = {{&live_p[0], 0, 0, 0, 0, 60 << 16}, {&live_p[1], 0, 0, 0, 0, 60 << 16},
                            {&live_p[2], 0, 0, 0, 0, 60 << 16}, {&live_p[3], 0, 0, 0, 0, 60 << 16}};

static void held_remove(uint32_t p, uint32_t note)
{
    uint32_t i, j;
    for (i = j = 0; i < nheld[p]; i++)
        if (held[p][i].note != note) held[p][j++] = held[p][i];
    nheld[p] = j;
}

/* The tag travels with programs, favourites, scenes and pattern sounds. */

static void obv_engine_check_patch(uint32_t p){
    obv_patch_sanitize(&live_p[p]);uint32_t id=obv_patch_engine(&live_p[p]);
    if(id!=obv_patch_seen[p]&&obv_engine_available(id)){obv_patch_seen[p]=(uint8_t)id;obv_engine_accept(p,id);}
}
static void obv_pending_add(uint32_t p,uint32_t note,uint32_t vel)
{
    uint32_t i,phys=0;
    for(i=0;i<nheld[p];i++)if(!seq_note_source&&held[p][i].note==note&&held[p][i].phys)phys=1;
    for(i=0;i<obv_pending_n[p];i++)if(obv_pending[p][i].note==note&&obv_pending[p][i].sequenced==seq_note_source)break;
    if(i==NHELD)i=0;
    else if(i==obv_pending_n[p])obv_pending_n[p]++;
    obv_pending[p][i]=(obv_pending_t){(uint8_t)note,(uint8_t)vel,(uint8_t)phys,seq_note_source,keyboard_source,
#if BOARD_SMK37
 (uint8_t)mout_suppress
#else
 0
#endif
 };
}

/* ---- vintage: each voice card has its own small offsets, scaled by the knob */
static const int16_t VINT_TUNE8[NCARD] = {-20, 12, 7, -15, 18, -9, 3, -17};     /* +-8 cents */
static const int16_t VINT_CUT8[NCARD] = {-300, 250, 120, -380, 60, 330, -180, 220};   /* +-1.5 semitones */
static const int8_t VINT_ENV[NCARD] = {10, -6, 14, -12, 3, -16, 8, -4};         /* /128: +-12 % on the times */
static const int8_t PAN_CARD[NCARD] = {-40, 40, -24, 24, -56, 56, -10, 10};     /* the originals' pan pots */

static void voice_pan(voice_t *v, int32_t pan)   /* -64..64 */
{
    uint32_t pos = (uint32_t)(clampi(pan, -64, 64) + 64);
    v->gl = PAN_Q12[128u - pos];
    v->gr = PAN_Q12[pos];
}

/* EM2: hard ceiling counts rendered SUPER cards, including release/DUAL/UNISON. */
#define SUPER_LIMIT 5u
#define STEAL_FADE 64u
static int32_t guard_tail[NPART][2];
static unsigned guard_left[NPART];
static unsigned super_part(unsigned p){return obv_patch_engine(pt[p].p)==OBV_ANALOG && pt[p].p->v[P_O1_WAVE]==W_SUPER;}
static unsigned super_voice(unsigned v){return (vc[v].gate||vc[v].ae.stage!=E_IDLE)&&super_part(vc[v].part);}
static unsigned super_count(void){unsigned n=0;for(unsigned v=0;v<NV;v++)n+=super_voice(v);return n;}
static unsigned super_victim(void){unsigned pick=NV;for(unsigned v=0;v<NV;v++)if(super_voice(v)){
 if(pick==NV || (!vc[v].gate&&vc[pick].gate) || (vc[v].gate==vc[pick].gate && ((!vc[v].gate&&vc[v].ae.level<vc[pick].ae.level) || ((vc[v].gate||vc[v].ae.level==vc[pick].ae.level)&&vc[v].seq<vc[pick].seq))))pick=v;
 }return pick;}
static void super_retire(unsigned n){voice_t*v=&vc[n];unsigned p=v->part%NPART;
 guard_tail[p][0]=(int32_t)(((int64_t)guard_tail[p][0]*guard_left[p])/STEAL_FADE)+v->guard_l;
 guard_tail[p][1]=(int32_t)(((int64_t)guard_tail[p][1]*guard_left[p])/STEAL_FADE)+v->guard_r;
 guard_left[p]=STEAL_FADE;v->guard_l=v->guard_r=0;v->guard_in=STEAL_FADE;
 v->gate=0;v->ae.stage=v->fe.stage=E_IDLE;v->ae.level=v->fe.level=0;v->amp0=v->amp1=0;v->grp=0;
}
static void voice_start(voice_t *v, uint32_t part, uint32_t note, uint32_t vel, int32_t det8, int32_t pan)
{
    const uint8_t *pv = pt[part].p->v;
    if(super_part(part)&&super_count()>=SUPER_LIMIT&&super_voice((unsigned)(v-vc)))super_retire((unsigned)(v-vc));
    v->seq_owned = seq_note_source;v->key_combined=seq_note_source?0:keyboard_source;
    v->part = (uint8_t)part;
    v->note = (uint8_t)note;
    v->vel = (uint8_t)vel;
    v->gate = 1;
    v->seq = ++vseq;
    v->release_frames = 0u;
    v->det8 = det8;
    v->target16 = (int32_t)note << 16;
    v->pitch16 = pv[P_GLIDE] ? pt[part].last_pitch16 : v->target16;
    v->fe.stage = E_ATT;
    v->ae.stage = E_ATT;
    v->lfo_blk = 0;
    v->lfo_fade = pv[P_LFO_DELAY] ? 0 : 32767;
    voice_pan(v, pan);
    obv_voice_engine[v - vc] = obv_engine_track[part].active;
    if (obv_engines[obv_voice_engine[v - vc]]->start)
        obv_engines[obv_voice_engine[v - vc]]->start(v);
}

static int part_grouped(uint32_t part)
{
    uint32_t m = pt[part].p->v[P_MODE];
    return m == M_MONO || m == M_UNISON;
}

/* The cards are shared by the four sounds. POLY / DUAL: round robin over the cards; steal the oldest released,
 * then the oldest. A card that sounds in another sound's MONO / UNISON group is kept (a held bass or lead is never
 * cut by a chord); only if nothing else is left. When enabled, protect held primary-layer voices in the same way. */
static uint8_t lgs_priority_main, lgs_pad_bass_priority, lgs_short_release;
static volatile uint8_t lgs_diagnostic_voices;
#define LGS_PAD_VOICE_LIMIT 3u
static uint32_t lgs_voice_limit(void)
{
    return NV < 10u ? NV : 10u;
}
static int lgs_pad_limit_enabled(uint32_t part) { return part == 2u && lgs_pad_bass_priority; }
static int lgs_layer_balance_enabled(uint32_t part)
{
    return part < 3u && lgs_pad_bass_priority;
}
static void lgs_layer_targets(uint32_t target[3])
{
    uint32_t enabled = (~ctl_mix_off) & 7u, ep = enabled & 3u;
    target[0] = target[1] = target[2] = 0u;
    uint32_t limit = lgs_voice_limit();
    if (enabled & 4u) target[2] = limit < LGS_PAD_VOICE_LIMIT ? limit : LGS_PAD_VOICE_LIMIT;
    uint32_t remaining = limit - target[2];
    if (ep == 3u) { target[0] = (remaining + 1u) / 2u; target[1] = remaining / 2u; }
    else if (ep & 1u) target[0] = remaining;
    else if (ep & 2u) target[1] = remaining;
}
static uint32_t voice_alloc(uint32_t part)
{
    uint32_t i, v, limit = lgs_voice_limit(), bass = NV, pick = 0xFFFFFFFFu, best = 0xFFFFFFFFu;
    if (lgs_pad_limit_enabled(part)) {
        uint32_t count = 0u, low = NV, victim = NV;
        for (v = 0; v < limit; v++) if (vc[v].part == part && (vc[v].gate || vc[v].ae.stage != E_IDLE)) {
            count++;
            if (vc[v].gate && (low == NV || vc[v].note < vc[low].note)) low = v;
        }
        if (count >= LGS_PAD_VOICE_LIMIT) {
            for (v = 0; v < limit; v++) if (vc[v].part == part && (vc[v].gate || vc[v].ae.stage != E_IDLE) && v != low) {
                if (victim == NV || (!vc[v].gate && vc[victim].gate) || (vc[v].gate == vc[victim].gate && vc[v].seq < vc[victim].seq)) victim = v;
            }
            if (victim != NV) {
                if (super_part(part) && super_count() >= SUPER_LIMIT) super_retire(super_voice(victim) ? victim : super_victim());
                rr = victim + 1u;
                return victim;
            }
        }
    }
    if(super_part(part)&&super_count()>=SUPER_LIMIT){unsigned v=super_victim();super_retire(v);if(v<limit)return v;}
    if (lgs_pad_bass_priority) for (v = 0; v < limit; v++)
        if (vc[v].part == 2u && vc[v].gate && (bass == NV || vc[v].note < vc[bass].note)) bass = v;
#define KEPT(v) ((v) == bass || (vc[v].grp && vc[v].gate && vc[v].part != part) || (!lgs_layer_balance_enabled(part) && lgs_priority_main && part != 0u && vc[v].part == 0u && vc[v].gate))
    for (i = 0; i < limit; i++) {
        v = (rr + i) % limit;
        if (vc[v].ae.stage == E_IDLE && !KEPT(v)) { rr = v + 1u; return v; }
    }
    for (v = 0; v < limit; v++)
        if (!KEPT(v) && !vc[v].gate && vc[v].seq < best) { best = vc[v].seq; pick = v; }
    if (best == 0xFFFFFFFFu && lgs_layer_balance_enabled(part)) {
        uint32_t count[3] = {0}, target[3], max_excess = 0u;
        lgs_layer_targets(target);
        for (v = 0; v < limit; v++) if ((vc[v].gate || vc[v].ae.stage != E_IDLE) && vc[v].part < 3u) count[vc[v].part]++;
        for (v = 0; v < limit; v++) if (!KEPT(v) && vc[v].part < 3u && vc[v].part != part) {
            uint32_t owner = vc[v].part, excess = count[owner] > target[owner] ? count[owner] - target[owner] : 0u;
            if (excess && (excess > max_excess || (excess == max_excess && vc[v].seq < best))) {
                max_excess = excess; best = vc[v].seq; pick = v;
            }
        }
        if (pick == 0xFFFFFFFFu && count[part] >= target[part])
            for (v = 0; v < limit; v++) if (!KEPT(v) && vc[v].part == part && vc[v].seq < best) { best = vc[v].seq; pick = v; }
    }
    if (best == 0xFFFFFFFFu)
        for (v = 0; v < limit; v++)
            if (!KEPT(v) && vc[v].seq < best) { best = vc[v].seq; pick = v; }
    if (pick == 0xFFFFFFFFu)                    /* (every card held by another group: the oldest anyway) */
        for (v = 0; v < limit; v++)
            if (vc[v].seq < best) { best = vc[v].seq; pick = v; }
#undef KEPT
    rr = pick + 1u;
    return pick;
}

/* a MONO / UNISON group: n cards for one note. Its own cards first, then idle ones, then released, then the oldest
 * POLY ones; another group's sounding cards last. Returns them in g[] (its order: the detune / pan spread) */
static void group_pick(uint32_t part, uint32_t n, uint8_t *g)
{
    uint32_t i, v, taken = 0;
    uint32_t pad_count = 0u, pad_added = 0u;
    uint32_t count[3] = {0}, target[3] = {0}, bass = NV;
    int balance = lgs_layer_balance_enabled(part);
    if (balance) {
        lgs_layer_targets(target);
        for (v = 0; v < lgs_voice_limit(); v++) if (vc[v].gate || vc[v].ae.stage != E_IDLE) {
            if (vc[v].part < 3u) count[vc[v].part]++;
            if (vc[v].part == 2u && vc[v].gate && (bass == NV || vc[v].note < vc[bass].note)) bass = v;
        }
    }
    if (lgs_pad_limit_enabled(part)) for (v = 0; v < lgs_voice_limit(); v++)
        if (vc[v].part == part && (vc[v].gate || vc[v].ae.stage != E_IDLE)) pad_count++;
    for (i = 0; i < n; i++) {
        uint32_t best = 0xFFFFFFFFu, pick = 0, score, bs = 0xFFFFFFFFu;
        for (v = 0; v < lgs_voice_limit(); v++) {
            if (taken >> v & 1u) continue;
            if (lgs_pad_limit_enabled(part) && pad_count + pad_added >= LGS_PAD_VOICE_LIMIT &&
                !(vc[v].part == part && (vc[v].gate || vc[v].ae.stage != E_IDLE))) continue;
            if (vc[v].part == part && vc[v].grp) score = 0;
            else if (vc[v].ae.stage == E_IDLE && !vc[v].gate) score = 1;
            else if (!vc[v].gate) score = 2;
            else if (balance && v == bass) score = 8;
            else if (balance && vc[v].grp && vc[v].part != part) score = 7;
            else if (balance && vc[v].part < 3u && vc[v].part != part && count[vc[v].part] > target[vc[v].part]) score = 3;
            else if (balance && vc[v].part == part && count[part] >= target[part]) score = 4;
            else if (!vc[v].grp) score = balance ? 5u : 3u;
            else score = balance ? 7u : 4u;
            if (score < bs || (score == bs && vc[v].seq < best)) { bs = score; best = vc[v].seq; pick = v; }
        }
        taken |= 1u << pick;
        g[i] = (uint8_t)pick;
        if (lgs_pad_limit_enabled(part) && !(vc[pick].part == part && (vc[pick].gate || vc[pick].ae.stage != E_IDLE))) pad_added++;
        if (balance && (!(vc[pick].gate || vc[pick].ae.stage != E_IDLE) || vc[pick].part != part)) {
            if ((vc[pick].gate || vc[pick].ae.stage != E_IDLE) && vc[pick].part < 3u) count[vc[pick].part]--;
            count[part]++;
        }
    }
}

static uint32_t uni_count(uint32_t part)
{
    uint32_t m = pt[part].p->v[P_MODE];
    uint32_t limit = lgs_pad_limit_enabled(part) && lgs_voice_limit() > LGS_PAD_VOICE_LIMIT ? LGS_PAD_VOICE_LIMIT : lgs_voice_limit();
    return m == M_MONO ? 1u : m == M_UNISON ? (uint32_t)clampi(pt[part].p->v[P_UNI_N], 1, (int32_t)limit) : 0u;
}
static uint8_t grp_v[NPART][NV];                /* each sound's group: its cards, in spread order */
static uint32_t grp_n[NPART];

static void voice_trigger(uint32_t part, uint32_t note, uint32_t vel)
{
    obv_engine_check_patch(part);
    const obv_engine_track_t *es = &obv_engine_track[part];
    if (es->phase == OBV_ENGINE_OUT) { obv_pending_add(part,note,vel); return; }
#if BOARD_SMK37
    unsigned kind=seq_note_source?MOUT_SEQ:pt[part].p->v[P_ARP_MODE]!=A_OFF?MOUT_ARP:MOUT_KEY;
    mout_on(part,note,vel,kind,seq_note_source&&es->active!=OBV_DRUMS?ctl_seq_transpose:0);
    if(seq_note_source&&es->active==OBV_DRUMS){
        static const uint8_t notes[8]={36,38,39,42,46,45,37,56};
        for(unsigned d=0;d<8;d++)if(notes[d]==note){mout_drum_note[part][d]=(uint8_t)note;mout_drum_due[part][d]=eng_t+FS/50u+1u;}
    }
#endif
    if (obv_engines[es->active]->hit) {
        obv_engines[es->active]->hit(part, note, vel);
        return;
    }

    const uint8_t *pv = pt[part].p->v;
    uint32_t mode = pv[P_MODE], n, i, legato = 0;
    int32_t det = (pv[P_UNI_DET] * pv[P_UNI_DET]) >> 6, spread = pv[P_SPREAD];
    if (mode == M_POLY) {
        uint32_t v = voice_alloc(part);
        voice_start(&vc[v], part, note, vel, 0, (PAN_CARD[v % NCARD] * spread) >> 7);
        vc[v].grp = 0;
    } else if (mode == M_DUAL) {
        uint32_t a = voice_alloc(part), b;
        voice_start(&vc[a], part, note, vel, -det / 2, (-48 * spread) >> 7);
        vc[a].grp = 0;
        b = voice_alloc(part);
        voice_start(&vc[b], part, note, vel, det / 2, (48 * spread) >> 7);
        vc[b].grp = 0;
    } else {
        n = uni_count(part);
        if(super_part(part)&&n>SUPER_LIMIT)n=SUPER_LIMIT;
        if (grp_n[part] == n) {                 /* a key still down in the group (all its cards still its own): legato */
            uint32_t own = 1;
            for (i = 0; i < n; i++) {
                const voice_t *w = &vc[grp_v[part][i]];
                if (w->part != part || !w->grp) own = 0;
                else if (w->gate) legato = 1;
            }
            legato &= own;
        }
        if (!legato) {
            for (i = 0; i < grp_n[part]; i++)   /* (the cards it had and gives up fall silent) */
                if (vc[grp_v[part][i]].part == part && vc[grp_v[part][i]].grp) vc[grp_v[part][i]].gate = 0;
            group_pick(part, n, grp_v[part]);
            grp_n[part] = n;
        }
        for (i = 0; i < n; i++) {
            voice_t *v = &vc[grp_v[part][i]];
            int32_t d = n > 1 ? (det * (int32_t)(2u * i) / (int32_t)(n - 1u)) - det : 0;
            int32_t pan = n > 1 ? ((int32_t)(128u * i) / (int32_t)(n - 1u) - 64) * spread >> 7 : 0;
            if (legato) {
                v->seq_owned = seq_note_source;v->key_combined=seq_note_source?0:keyboard_source;
                v->note = (uint8_t)note;
                v->target16 = (int32_t)note << 16;
                if (!pv[P_GLIDE]) v->pitch16 = v->target16;
                v->det8 = d;
                v->gate = 1;
                voice_pan(v, pan);
            } else
                voice_start(v, part, note, vel, d, pan);
            v->grp = 1;
        }
    }
    pt[part].last_pitch16 = (int32_t)note << 16;
    if (pv[P_LFO_PHASE] == LP_SYNC && !legato) {
        for (i = 0; i < NV; i++)
            if (vc[i].gate && vc[i].part == part && vc[i].note != note) break;
        if (i == NV) pt[part].lfo_ph = 0;       /* the first key of a chord restarts the LFO */
    }
}

/* the key (or the arp, the sequencer) let go of a note. In MONO / UNISON a key still held takes over (legato) */
static void voice_release(uint32_t part, uint32_t note, uint32_t from_arp)
{
#if BOARD_SMK37
    mout_off(part,note,seq_note_source?MOUT_SEQ:from_arp?MOUT_ARP:MOUT_KEY);
#endif
    if (!obv_flushing[part] && obv_engine_track[part].phase == OBV_ENGINE_OUT && obv_engine_track[part].target != OBV_DRUMS)
        for(uint32_t j=0;j<obv_pending_n[part];j++)if(obv_pending[part][j].note==note&&obv_pending[part][j].sequenced==seq_note_source)obv_pending[part][j].vel=0;

    if(obv_engine_track[part].active==OBV_DRUMS)return; /* one-shot tails ignore note-off */
    const uint8_t *pv = pt[part].p->v;
    uint32_t v, mode = pv[P_MODE];
    if ((mode == M_MONO || mode == M_UNISON) && !from_arp && nheld[part] && pv[P_ARP_MODE] == A_OFF) {
        uint32_t n = grp_n[part], i;
        voice_t *v0 = &vc[grp_v[part][0]];
        if (n && v0->gate && v0->part == part && v0->grp && v0->note == note && v0->seq_owned==seq_note_source) {
            for (i = 0; i < n; i++) {
                voice_t *w = &vc[grp_v[part][i]];
                if (w->part != part || !w->grp) continue;   /* (a card another sound took meanwhile) */
                w->seq_owned = 0;w->key_combined=held[part][nheld[part]-1u].combined;
                w->note = held[part][nheld[part] - 1u].note;
                w->target16 = (int32_t)w->note << 16;
                if (!pv[P_GLIDE]) w->pitch16 = w->target16;
            }
            pt[part].last_pitch16 = v0->target16;
        }
        /* A mode edit can leave POLY/DUAL voices outside the mono group.
         * Always release the old pitch below; retargeted legato voices now
         * carry the still-held pitch and therefore survive this cleanup. */
    }
    for (v = 0; v < NV; v++)
        if (vc[v].gate && vc[v].note == note && vc[v].part == part && vc[v].seq_owned==seq_note_source) vc[v].gate = 0;
}

static void voices_release_all(void)
{
    uint32_t v;
    for (v = 0; v < NV; v++) vc[v].gate = 0;
}
static void voices_release_part(uint32_t part)
{
    uint32_t v;
    for (v = 0; v < NV; v++)
        if (vc[v].part == part) vc[v].gate = 0;
}

static int seq_phase(uint32_t *ph);             /* the sequencer (its file): running, and where in the beat (frames) */
static int seq_starting(void);                  /* the transport starts (or starts over) in this block */
static void seq_tick(void);                     /* the step sequencer (obv_seq.h): per block, after the arp */

/* the click (main: ctl_click on / off) and a one-bar count-in before a recording (main: ctl_count) */
static volatile uint32_t ctl_click, ctl_count, ui_seq_count;
static int32_t click_amp;
static uint32_t click_ph, click_inc;
static void click_start(uint32_t accent)        /* beat 1 higher and louder */
{
    click_amp = accent ? 9000 : 6000;
    click_ph = 0;
    click_inc = accent ? 233739600u : 155826400u;   /* 2400 / 1600 Hz in 2^32 / 44100 steps */
}

/* ---- the arpeggiators (per block, 0.36 ms steps): one per sound, each on its own keys and its own ARP settings */
typedef struct { uint32_t cnt, period, gate_at, pos, dir, sounding, note, was_on; } arp_t;
static arp_t arp[NPART];

/* ISR -> main loop: the notes the arps play (REC records them, not the keys that feed them), each with the key's
 * velocity and where its track was when it played (step * 256 + how far into it): REC puts it exactly there, however
 * late the main loop takes it */
#define AQ 64u
typedef struct { uint8_t on, note, part, vel; uint32_t q8; } arpev_t;
static arpev_t arp_q[AQ];
static volatile uint32_t arp_qw, arp_qr;
static uint32_t seq_q8_now(uint32_t t);         /* (obv_seq.h) where track t is in this block, 0xFFFFFFFF: not running */
static void arp_post(uint32_t p, uint32_t on, uint32_t note, uint32_t vel)
{
    arpev_t *e;
    if (arp_qw - arp_qr >= AQ) return;
    e = &arp_q[arp_qw % AQ];
    e->on = (uint8_t)on; e->note = (uint8_t)note; e->part = (uint8_t)p; e->vel = (uint8_t)vel;
    e->q8 = seq_q8_now(p);
    RING_PUBLISH();
    arp_qw++;
}



/* a quarter in frames. The internal tempo rounded to 48 frames (~1 ms): the beat (counted in blocks of CTL) and every
 * step length (q / 1, 2, 3, 4, 6, 8, 12) come out whole, so the arp, the tracks and the bar stay locked forever (else
 * at 121 BPM the tracks slid off the beat). The tempo is off by at most 0.1 % for it. */
static uint32_t quarter_len(void)
{
    if (smk_controller_active && ctl_ext_quarter) return ctl_ext_quarter;
    return (60u * FS / (uint32_t)clampi((int32_t)ctl_tempo, 40, 240) + 24u) / 48u * 48u;
}

static void arp_stop_note(uint32_t p)
{
    arp_t *a = &arp[p];
    if (a->sounding) { voice_release(p, a->note, 1); a->sounding = 0; arp_post(p, 0, a->note, 0); }
}

static void arp_step(uint32_t p)
{
    const uint8_t *pv = pt[p].p->v;
    arp_t *a = &arp[p];
    uint8_t sorted[NHELD];
    uint32_t i, j, n = nheld[p], oct = clampi(pv[P_ARP_OCT], 1, 4), len, k, mode = pv[P_ARP_MODE], idx;
    for (i = 0; i < n; i++) sorted[i] = held[p][i].note;
    if (mode != A_PLAY)
        for (i = 1; i < n; i++) {               /* insertion sort: 16 at most */
            uint8_t t = sorted[i];
            for (j = i; j && sorted[j - 1u] > t; j--) sorted[j] = sorted[j - 1u];
            sorted[j] = t;
        }
    len = n * oct;
    if (mode == A_RND)
        k = xorshift(&rnd_state) % len;
    else if (mode == A_UPDN && len > 2u) {
        if (a->pos >= 2u * len - 2u) a->pos = 0;
        k = a->pos < len ? a->pos : 2u * len - 2u - a->pos;
        a->pos++;
    } else {
        if (a->pos >= len) a->pos = 0;
        k = mode == A_DOWN ? len - 1u - a->pos : a->pos;
        a->pos++;
    }
    idx = k % n;
    a->note = (uint32_t)clampi((int32_t)sorted[idx] + 12 * (int32_t)(k / n), 0, 127);
    for (i = 0; i < n; i++)                     /* the velocity of that key */
        if (held[p][i].note == sorted[idx]) break;
    uint8_t ks=keyboard_source;keyboard_source=i<n?held[p][i].combined:0;
    voice_trigger(p, a->note, i < n ? held[p][i].vel : 100u);keyboard_source=ks;
    arp_post(p, 1, a->note, i < n ? held[p][i].vel : 100u);
    a->sounding = 1;
    ui_arp_step++;
}

static void arp_tick(uint32_t p)
{
    const uint8_t *pv = pt[p].p->v;
    arp_t *a = &arp[p];
    uint32_t mode = pv[P_ARP_MODE], div = DIV_PER_QUARTER[pv[P_ARP_DIV] % NDIV], q;
    if (mode == A_OFF) {
        if (a->was_on) { arp_stop_note(p); a->was_on = 0; }
        return;
    }
    if (!a->was_on) {
#if BOARD_SMK37
        for(unsigned n=0;n<128;n++)mout_off(p,n,MOUT_KEY);
#endif
        voices_release_part(p); a->was_on = 1; a->pos = 0; a->cnt = 0xFFFFFFFFu; }
    if (!nheld[p]) { arp_stop_note(p); a->pos = 0; a->cnt = 0xFFFFFFFFu; return; }
    q = quarter_len();
    a->period = q / div;
    if (a->period < CTL) a->period = CTL;
    a->gate_at = (a->period * (pv[P_ARP_GATE] + 1u)) >> 7;
    {                                           /* the transport running: on its grid (the first key: at once if just
                                                 * after a line, else on the next one), as a DAW's arp */
        uint32_t ph;
        if (seq_starting()) {                   /* the transport starts in this block: the downbeat */
            if (a->sounding && a->cnt != 0xFFFFFFFFu && a->cnt < a->period / 4u) { a->cnt = 0; return; }   /* (its note
                                                 * just came, e.g. the one that started REC: it is the downbeat's) */
            a->cnt = 0; arp_stop_note(p); arp_step(p); return;
        }
        if (seq_phase(&ph)) {
            if (ph / a->period >= div) return;  /* (the last sliver of a beat: its line is the next beat's start) */
            ph %= a->period;
            if (ph < CTL || (a->cnt == 0xFFFFFFFFu && ph < a->period / 4u)) { a->cnt = ph; arp_stop_note(p); arp_step(p); return; }
            if (a->cnt == 0xFFFFFFFFu) return;  /* (waiting for the line) */
            a->cnt = ph;
            if (a->sounding && a->cnt >= a->gate_at && pv[P_ARP_GATE] < 127u) arp_stop_note(p);
            return;
        }
    }
    if (a->cnt == 0xFFFFFFFFu || a->cnt + CTL >= a->period) {
        a->cnt = a->cnt == 0xFFFFFFFFu ? 0 : a->cnt + CTL - a->period;
        arp_stop_note(p);
        arp_step(p);
    } else {
        a->cnt += CTL;
        if (a->sounding && a->cnt >= a->gate_at && pv[P_ARP_GATE] < 127u) arp_stop_note(p);
    }
}

/* ---- note events (ISR), per sound: its held keys, its arp, its HOLD; the pedal holds them all */
static uint32_t sus_was;                        /* bit p: sound p was held */
static inline uint32_t part_sus(uint32_t p) { return ctl_sustain || (ctl_hold >> p & 1u); }
static void ev_note_on(uint32_t p, uint32_t note, uint32_t vel)
{
    uint32_t i, arp_on = pt[p].p->v[P_ARP_MODE] != A_OFF, sus = part_sus(p);
    if (arp_on && sus) {                        /* latch: a new chord after all keys were up starts over */
        for (i = 0; i < nheld[p]; i++)
            if (held[p][i].phys) break;
        if (i == nheld[p]) { nheld[p] = 0; arp[p].pos = 0; arp[p].cnt = 0xFFFFFFFFu; }
    }
    held_remove(p, note);
    if (nheld[p] == NHELD) {
        uint32_t victim = NHELD, sounding[NHELD] = {0};
        for (i = 0; i < NHELD; i++) for (uint32_t v = 0; v < NV; v++)
            if (vc[v].gate && vc[v].part == p && vc[v].note == held[p][i].note) { sounding[i] = 1u; break; }
        for (i = 0; i < NHELD; i++) if (!held[p][i].phys && !sounding[i]) { victim = i; break; }
        if (victim == NHELD) for (i = 0; i < NHELD; i++) if (!sounding[i]) { victim = i; break; }
        if (victim == NHELD) for (i = 0; i < NHELD; i++) if (!held[p][i].phys) { victim = i; break; }
        if (victim == NHELD) victim = 0u;
        if (sounding[victim] && !arp_on) voice_release(p, held[p][victim].note, 0u);
        for (i = victim + 1u; i < NHELD; i++) held[p][i - 1u] = held[p][i];
        nheld[p]--;
    }
    held[p][nheld[p]].note = (uint8_t)note;
    held[p][nheld[p]].vel = (uint8_t)vel;
    held[p][nheld[p]].phys = 1;held[p][nheld[p]].combined=keyboard_source;
    nheld[p]++;
    if (arp_on) {
        if (nheld[p] == 1u) { arp[p].pos = 0; arp[p].cnt = 0xFFFFFFFFu; }   /* the first key: a step right away */
        return;
    }
    voice_trigger(p, note, vel);
}

static void ev_note_off(uint32_t p, uint32_t note)
{
    uint32_t i;
    for (i = 0; i < nheld[p]; i++)
        if (held[p][i].note == note) held[p][i].phys = 0;
    if (obv_engine_track[p].active!=OBV_DRUMS && part_sus(p)) return; /* melodic sustain only */
    held_remove(p, note);
    if (pt[p].p->v[P_ARP_MODE] != A_OFF) return;
    voice_release(p, note, 0);
}

static void ev_sustain_up(uint32_t p)           /* the pedal / its HOLD let go: what no key holds is released */
{
    uint32_t i, j;
    {
        uint8_t gone[NHELD], ng = 0;
        for (i = j = 0; i < nheld[p]; i++)
            if (held[p][i].phys) held[p][j++] = held[p][i];
            else gone[ng++] = held[p][i].note;
        nheld[p] = j;
        if (pt[p].p->v[P_ARP_MODE] != A_OFF) return;
        for (i = 0; i < ng; i++) voice_release(p, gone[i], 0);
    }
}

static void parts_off(uint32_t p)               /* a panic: its keys, its arp, its notes */
{
#if BOARD_SMK37
    mout_part_off(p);
#endif
    nheld[p] = 0;
    arp_stop_note(p);
    arp[p].was_on = 0;
    voices_release_part(p);
}

static void engine_events(void)
{
    uint32_t sus = 0, p;
#if BOARD_SMK37
    for(unsigned t=0;t<4;t++)for(unsigned d=0;d<8;d++)if(mout_drum_due[t][d]&&(int32_t)(eng_t+1u-mout_drum_due[t][d])>=0){mout_off(t,mout_drum_note[t][d],MOUT_SEQ);mout_drum_due[t][d]=0;}
    static int32_t previous_transpose;
    if(previous_transpose!=ctl_seq_transpose){
        previous_transpose=ctl_seq_transpose;
        for(unsigned t=0;t<4;t++)if(obv_patch_engine(&live_p[t])!=OBV_DRUMS)
            for(unsigned n=0;n<128;n++)if(mout_owner[MOUT_SEQ][t][n]){
                unsigned vel=mout_seq_vel[t][n];mout_on(t,n,vel,MOUT_SEQ,ctl_seq_transpose);
            }
    }
#endif
    for (p = 0; p < NPART; p++) sus |= part_sus(p) << p;
    if (ctl_panic) {
        uint32_t hard = ctl_panic > 1u;
        ctl_panic = 0;
        if (hard) { nq_r = nq_w; memset(vc, 0, sizeof vc); memset(guard_left,0,sizeof guard_left); memset(guard_tail,0,sizeof guard_tail); }
        for (p = 0; p < NPART; p++) {
            obv_pending_n[p]=0;
            parts_off(p);
            if (obv_engines[obv_engine_track[p].active]->reset)
                obv_engines[obv_engine_track[p].active]->reset(p);
        }
        voices_release_all();
    }
    uint32_t scene_release = lgs_scene_release_request, scene_boundary = lgs_scene_release_boundary;
    lgs_scene_release_request = 0;
    for (p = 0; p < NPART; p++)                 /* each sound on its own: A's HOLD off never touches B */
        if ((sus_was & ~sus) >> p & 1u) ev_sustain_up(p);
    sus_was = sus;
    while (nq_r != nq_w) {
        nev_t e;
        if (scene_release && (int32_t)(nq_r - scene_boundary) >= 0) {
            for (p = 0; p < 3u && p < NPART; p++) parts_off(p);
            scene_release = 0;
        }
        RING_TAKE();
        e = nq[nq_r % NQ];
        p = e.part % NPART;
        nq_r++;
        if (e.type == 2) { obv_engine_accept(p, e.note); continue; }
#if BOARD_SMK37
        mout_suppress=e.external;
#endif
        keyboard_source=e.combined;
        if(e.combined&&e.type&&obv_patch_engine(&live_p[p])!=OBV_ANALOG){keyboard_source=0;
#if BOARD_SMK37
 mout_suppress=0;
#endif
 continue;}
        if (e.type) ev_note_on(p, e.note, e.vel);
        else ev_note_off(p, e.note);
        keyboard_source=0;
#if BOARD_SMK37
        mout_suppress=0;
#endif
    }
    if (scene_release)
        for (p = 0; p < 3u && p < NPART; p++) parts_off(p);
    { uint32_t release_request = lgs_part_release_request;
      lgs_part_release_request = 0;
      for (p = 0; p < NPART; p++) if (release_request >> p & 1u) parts_off(p); }
    for(p=0;p<NPART;p++)for(unsigned w=0;w<4;w++){
        uint32_t bits=keyboard_off[p][w];keyboard_off[p][w]=0;
        for(unsigned b=0;bits&&b<32;b++)if(bits>>b&1u)ev_note_off(p,w*32u+b);
    }
}

/* ---- envelopes: analog RC curves per block (CTL frames), level Q24 */
static inline void env_tick(env_t *e, uint32_t a, uint32_t d, int32_t sus, uint32_t r, int32_t gate, int32_t vint)
{
    int32_t k, target;
    if (gate && e->stage >= E_REL) e->stage = E_ATT;
    if (!gate && e->stage && e->stage < E_REL) e->stage = E_REL;
    switch (e->stage) {
    case E_ATT:
        k = (int32_t)ENV_K_ATT[a];
        k += (int32_t)(((int64_t)k * vint) >> 7);
        target = ENV_ONE + (ENV_ONE * 3 >> 3);  /* aims at 1.3, stops at 1.0 */
        e->level += (int32_t)(((int64_t)(target - e->level) * k) >> 24);
        if (e->level >= ENV_ONE) { e->level = ENV_ONE; e->stage = E_DEC; }
        break;
    case E_DEC:
        k = (int32_t)ENV_K_DEC[d];
        k += (int32_t)(((int64_t)k * vint) >> 7);
        e->level += (int32_t)(((int64_t)(sus - e->level) * k) >> 24) - 16;
        if (e->level <= sus + 64) { e->level = sus; e->stage = E_SUS; }
        break;
    case E_SUS:
        e->level = sus;                         /* the knob moves it */
        break;
    case E_REL:
        k = (int32_t)ENV_K_DEC[r];
        k += (int32_t)(((int64_t)k * vint) >> 7);
        e->level += (int32_t)(((int64_t)(0 - e->level) * k) >> 24) - 32;
        if (e->level < LEVEL_FLOOR) { e->level = 0; e->stage = E_IDLE; }
        break;
    default:
        e->level = 0;
    }
}

/* ---- the LFO (global; per voice a phase offset in SPREAD and a delay / fade) */
static int32_t lfo_shape(const part_t *g, uint32_t ph, uint32_t shape)
{
    int32_t p;
    switch (shape) {
    case L_TRI:
        p = (int32_t)((ph + 0x40000000u) >> 15);
        return p < 65536 ? p - 32768 : 98303 - p;
    case L_SAW: return 32767 - (int32_t)(ph >> 16);
    case L_RAMP: return (int32_t)(ph >> 16) - 32768;
    case L_SQR: return ph < 0x80000000u ? 32767 : -32767;
    case L_SH: return (int32_t)(g->lfo_rnd_b >> 16) - 32768;
    default: {                                  /* smooth random: a line from one random value to the next */
        int32_t a = (int32_t)(g->lfo_rnd_a >> 16) - 32768, b = (int32_t)(g->lfo_rnd_b >> 16) - 32768;
        return a + (int32_t)(((int64_t)(b - a) * (ph >> 8)) >> 24);
    }
    }
}

static void lfo_tick(part_t *g)
{
    uint32_t inc = LFO_INC[g->p->v[P_LFO_RATE]], old = g->lfo_ph;
    g->lfo_ph += inc;
    if (g->lfo_ph < old) { g->lfo_rnd_a = g->lfo_rnd_b; g->lfo_rnd_b = xorshift(&rnd_state); }
    g->lfo_val = lfo_shape(g, g->lfo_ph, g->p->v[P_LFO_SHAPE]);
}

/* ---- one control block for a voice: pitch, cutoff, envelopes, amp */
static int32_t vol_q12;                         /* the output stage: CC 7 (each sound's VOLUME is in its voices) */

static void block_globals(part_t *g)            /* a sound's derived numbers, once per block */
{
    const uint8_t *pv = g->p->v;
    int32_t d;
    g->fenv_amt = (int32_t)pv[P_FENV_AMT] - 64;
    g->keytrk = pv[P_KEYTRK];
    g->velflt = pv[P_VEL_FLT];
    d = pv[P_LFO_PITCH]; g->lfo_pd = (d * d) >> 7;
    d = pv[P_LFO_FLT]; g->lfo_fd = (d * d) >> 7;
    d = pv[P_LFO_PWM]; g->lfo_pwd = (d * d) >> 7;
    g->lfo_ad = pv[P_LFO_AMP];
    g->wheel_q = pv[P_MOD_DEPTH];               /* the knob and the mod wheel (CC 1) are the same value */
#if BOARD_SMK37
    int32_t bend = (ctl_bend_off >> (uint32_t)(g - pt) & 1u) ? 0 : clampi(ctl_bend + ctl_wheel_bend, -8192, 8191);
    g->bend8 = smk_bend_slew(&g->bend_sm, (bend * pv[P_BEND] * 256) >> 13);
#else
    g->bend8 = (ctl_bend * pv[P_BEND] * 256) >> 13;
#endif
    g->env_o2 = (int32_t)pv[P_ENV_O2] - 64;
    g->det_fine8 = ((int32_t)pv[P_O2_FINE] - 64) * 2;
    d = pv[P_O1_LVL]; g->lvl1 = (d * d) >> 7;
    d = pv[P_O2_LVL]; g->lvl2 = (d * d) >> 7;
    d = pv[P_NOISE]; g->lvln = (d * d) >> 7;
    d = pv[P_DRIVE]; g->drive_q12 = d ? 4096 + (d * d * 7 * 4096 / 16129) : 0;
    g->cut_sm += ((clampi((int32_t)pv[P_CUTOFF] + ctl_mod_cut[(uint32_t)(g - pt) & 3u], 0, 127) << 8) - g->cut_sm) >> 6;   /* tau = 64 blocks = 23 ms */
    g->reso_sm += ((pv[P_RESO] << 8) - g->reso_sm) >> 6;
    g->reso_k = 8192 - g->reso_sm * 8400 / (127 * 256);
    g->vint = pv[P_VINTAGE];
    g->sus_f = pv[P_FS] * (ENV_ONE / 127);
    g->sus_a = pv[P_AS] * (ENV_ONE / 127);
    d = pv[P_VOLUME];
    g->gain_q12 = (d * d) >> 2;                 /* (x CC 7 at the output: as VOLUME x CC 7 squared was) */
    g->pw1_base = ((uint32_t)pv[P_O1_PW] << 25) + (1u << 24);
    g->pw2_base = ((uint32_t)pv[P_O2_PW] << 25) + (1u << 24);
    g->w1 = pv[P_O1_WAVE];
    g->w2 = pv[P_O2_WAVE]==W_SUPER?W_SAW:pv[P_O2_WAVE]; /* old OSC2 SUPER is read as SAW; stored bytes stay intact */
    g->ftype = pv[P_FTYPE];
    g->morph_q = pv[P_FMORPH];                  /* SEM: 0 LP, 64 notch, 127 HP */
    g->sync_on = pv[P_SYNC];
    d = pv[P_XMOD]; g->xmod_q = (uint32_t)((d * d) >> 7);
    g->glide_k = GLIDE_K[pv[P_GLIDE]];
}

static inline uint32_t pw_mod(uint32_t base, int32_t mod)
{
    int64_t p = (int64_t)base + ((int64_t)mod << 8);
    if (p < (1 << 26)) p = 1 << 26;
    if (p > (int64_t)0xFFFFFFFFu - (1 << 26)) p = (int64_t)0xFFFFFFFFu - (1 << 26);
    return (uint32_t)p;
}

static void voice_block(voice_t *v, uint32_t card)
{
    const part_t *g = &pt[v->part];
    const uint8_t *pv = g->p->v;
    int32_t lfo, fenv, velg, trem, vint = g->vint, vt = (vint * VINT_ENV[card % NCARD]) >> 7, a;
    int32_t seq_tr = v->seq_owned ? ctl_seq_transpose : 0;
    int32_t played_note = seq_tr ? clampi((int32_t)v->note+seq_tr,0,127) : v->note;
    uint32_t ph, glide_k = g->glide_k;
    /* glide */
    if (v->pitch16 != v->target16) {
        if (!glide_k) v->pitch16 = v->target16;
        else {
            int32_t diff = v->target16 - v->pitch16;
            v->pitch16 += (int32_t)(((int64_t)diff * glide_k) >> 16);
            if (diff > -64 && diff < 64) v->pitch16 = v->target16;
        }
    }
    /* envelopes */
    env_tick(&v->fe, pv[P_FA], pv[P_FD], g->sus_f, pv[P_FR], v->gate, vt);
    env_tick(&v->ae, pv[P_AA], pv[P_AD], g->sus_a, pv[P_AR], v->gate, vt);
    fenv = v->fe.level >> 9;                    /* Q15 */
    /* the LFO as this voice sees it */
    ph = g->lfo_ph;
    if (pv[P_LFO_PHASE] == LP_SPREAD) ph += card << 29;
    lfo = pv[P_LFO_PHASE] == LP_SPREAD ? lfo_shape(g, ph, pv[P_LFO_SHAPE]) : g->lfo_val;
    if (v->lfo_fade < 32767) {
        uint32_t dl = LFO_DELAY_BLK[pv[P_LFO_DELAY]];
        if (v->lfo_blk >= dl) { v->lfo_fade += 32767 / (int32_t)(dl / 2u + 1u) + 1; if (v->lfo_fade > 32767) v->lfo_fade = 32767; }
        v->lfo_blk++;
    }
    lfo = (lfo * v->lfo_fade) >> 15;
    /* FM6 receives pitch and tuning through its own operator state. */
    if (obv_voice_engine[card] != OBV_FM6) {
    int32_t p8, p1, p2, cut, tmp, lfo_to;
    /* vintage: a slow random walk on the pitch */
    v->drift += (int32_t)(xorshift(&v->noise) & 31u) - 16;
    v->drift -= v->drift >> 11;
    /* pitch, Q8 semitones */
    int32_t played_pitch = (v->pitch16 >> 8);
    if(seq_tr)played_pitch=clampi(played_pitch+seq_tr*256,0,127*256);
    p8 = played_pitch + g->bend8 + ctl_tune8 + v->det8 + ((VINT_TUNE8[card % NCARD] * vint) >> 7) + ((v->drift * vint) >> 10);
    p8 += (lfo * g->wheel_q * 4) >> 15;         /* the wheel's vibrato */
#if BOARD_SMK37
    if (!(ctl_vib_off >> (uint32_t)(g - pt) & 1u)) p8 += (lfo * ctl_vib) >> 15;                /* the SMK-37's mod wheel: pitch only, gentle */
#endif
    lfo_to = (lfo * g->lfo_pd * 24) >> 15;
    p1 = p8 + (pv[P_LFO_PITCH_TO] != TO_O2 ? lfo_to : 0);
    p2 = p8 + (pv[P_LFO_PITCH_TO] != TO_O1 ? lfo_to : 0) + ((int32_t)pv[P_O2_SEMI] - 24) * 256 + g->det_fine8
       + ((fenv * g->env_o2 * 97) >> 15);
    v->inc1 = pitch_inc(p1);
    v->inc2 = pitch_inc(p2);
    tmp = (lfo * g->lfo_pwd);
    v->pw1 = pw_mod(g->pw1_base, pv[P_LFO_PWM_TO] != TO_O2 ? tmp : 0);
    v->pw2 = pw_mod(g->pw2_base, pv[P_LFO_PWM_TO] != TO_O1 ? tmp : 0);
    /* cutoff, Q8 semitones */
    cut = g->cut_sm + 8 * 256 + ((fenv * g->fenv_amt * 390) >> 15)
        + (played_note - 60) * g->keytrk * 2 + (((int32_t)v->vel - 64) * g->velflt >> 1)
        + ((lfo * g->lfo_fd * 97) >> 15) + ((lfo * g->wheel_q * 48) >> 15) + ((VINT_CUT8[card % NCARD] * vint) >> 7);
    svf_coef(&v->c1, cut, g->reso_k);
    if (g->ftype == F_LP24) svf_coef(&v->c2, cut, 5793);
    }
    /* amp */
    velg = 32767 - ((((127 - (int32_t)v->vel) * (int32_t)pv[P_VEL_AMP]) >> 7) * 258);
    trem = 32767 - (((32767 - lfo) * g->lfo_ad) >> 8);
    v->amp0 = v->amp1;
    a = (int32_t)(((int64_t)(v->ae.level >> 9) * velg >> 15) * trem >> 15);
    v->amp1 = (a * g->gain_q12) >> 12;
    if(v->key_combined&&!v->seq_owned&&keyboard_voice_gain(v)!=100u)
        v->amp1=(v->amp1*(int32_t)keyboard_voice_gain(v))/100;          /* the sound's VOLUME */
    if (lgs_short_release && !v->gate) {
        const uint32_t max_frames = FS * 150u / 1000u, fade_frames = FS * 30u / 1000u;
        if (!part_sus(v->part) && v->release_frames < max_frames) v->release_frames += CTL;
        if (v->release_frames >= max_frames) {
            v->amp1 = 0; v->ae.level = 0; v->ae.stage = E_IDLE; a = 0;
        } else if (v->release_frames > max_frames - fade_frames) {
            uint32_t gain = (max_frames - v->release_frames) * 32768u / fade_frames;
            v->amp1 = (int32_t)((int64_t)v->amp1 * gain >> 15);
        }
    } else if (v->gate) v->release_frames = 0u;
    ui_vlevel[card] = a;
    ui_vnote[card] = (uint8_t)played_note;
}

#include "obv_supersaw.h"
static super_state_t super_state[NV];
static super_plain_state_t super_plain_state[NV];

/* ---- the samples of one voice: oscillators -> mix -> drive -> filter -> amp -> pan */
static void voice_render_state(voice_t *v, int32_t *out, super_state_t *ss, super_plain_state_t *ps)
{
    uint32_t i, inc1 = v->inc1, inc2 = v->inc2, pw1 = v->pw1, pw2 = v->pw2, d1 = inc1 >> 15, d2 = inc2 >> 15;
    int32_t amp0 = v->amp0, da = v->amp1 - v->amp0, gl = v->gl, gr = v->gr, o2n = v->o2.prev;
    const part_t *g = &pt[v->part];
    int32_t l1 = g->lvl1, l2 = g->lvl2, ln = g->lvln, drv = g->drive_q12, morph_q = g->morph_q;
    uint32_t ft = g->ftype, xq = g->xmod_q, sy = g->sync_on, ww1 = g->w1, ww2 = g->w2;
    int32_t hw1 = (ww1 & OSC_SAW ? -65536 : 0) + (ww1 & OSC_PLS ? -65536 : 0);
    int32_t hw2 = (ww2 & OSC_SAW ? -65536 : 0) + (ww2 & OSC_PLS ? -65536 : 0);
    int32_t super_buf[2][CTL];


    uint32_t has_super = ww1 == W_SUPER;
    uint32_t buffered1 = ww1 == W_SUPER || (has_super && ww1 == W_SAW);
    uint32_t buffered2 = has_super && ww2 == W_SAW;
    if (has_super) { sy = 0; xq = 0; } /* SS1: deliberately bypassed */
    if (ww1 == W_SUPER) super_render_call(ss, &v->o1, inc1, g->p->v[P_O1_PW], patch_super_mix(g->p,0), l1 ? super_buf[0] : 0, CTL);
    else {ss->active = 0;if(buffered1)super_plain_call(ps,&v->o1,inc1,l1?super_buf[0]:0,CTL);}
    if(buffered2)super_plain_call(ps,&v->o2,inc2,l2?super_buf[1]:0,CTL);
    for (i = 0; i < CTL; i++) {
        int32_t s1, s2, mix, lp, bp, hp, y, amp, rt = -1;
        uint32_t ie = inc1;
        if (xq) {                               /* OSC2 -> OSC1 linear FM, the step never below inc/16 */
            int32_t m = (int32_t)(inc1 >> 8 > 0x200000u ? 0x200000u : inc1 >> 8) * (((o2n >> 8) * (int32_t)xq) >> 6);
            m += (int32_t)inc1;
            ie = m < (int32_t)(inc1 >> 4) ? inc1 >> 4 : (uint32_t)m;
            d1 = ie >> 15;
        }
        s1 = buffered1 ? (l1 ? super_buf[0][i] : 0) : osc_step(&v->o1, ie, d1, pw1, ww1, hw1, -1);
        if (sy && v->o1.ph < ie && d1)
            rt = (int32_t)(v->o1.ph / d1);
        s2 = buffered2 ? (l2 ? super_buf[1][i] : 0) : osc_step(&v->o2, inc2, d2, pw2, ww2, hw2, rt);
        o2n = v->o2.prev;
        mix = s1 * l1 + s2 * l2;
        if (ln) mix += ((int32_t)(xorshift(&v->noise) >> 16) - 32768) * ln;
        mix >>= 7;
        if (drv) mix = softclip(((mix >> 3) * drv) >> 9);
        else mix = clampi(mix, -65535, 65535);
        svf_step(&v->c1, &v->f1, mix, &lp, &bp, &hp);
        switch (ft) {
        case F_LP12: y = lp; break;
        case F_HP12: y = hp; break;
        case F_BP12: y = bp; break;
        case F_NOTCH: y = hp + lp; break;
        case F_SEM: y = lp + (((hp - lp) * morph_q) >> 7); break;   /* the SEM's LP .. notch .. HP pot */
        default: y = svf_lp(&v->c2, &v->f2, lp); break;
        }
        y = clampi(y, -65000, 65000);
        amp = amp0 + ((da * (int32_t)i) >> 4);
        y = (y * amp) >> 16;
        if(v->guard_in){y=(int32_t)((int64_t)y*(STEAL_FADE-v->guard_in)/STEAL_FADE);v->guard_in--;}
        v->guard_l=(y*gl)>>12;v->guard_r=(y*gr)>>12;
        out[2u*i]+=v->guard_l;out[2u*i+1]+=v->guard_r;
    }
    (void)o2n;
}

static void voice_render(voice_t *v, int32_t *out)
{
    uint32_t i = (uint32_t)(v - vc);
    voice_render_state(v, out, &super_state[i], &super_plain_state[i]);
}
#include "obv_drums.h"

/* the mixer: each sound into its own bus, then by its level and pan to the output, and by its three sends into the
 * effects (VIBE: chorus, delay, reverb side by side, as return tracks; their MIX = the return's level) */
static int32_t bus[NPART][2u * HALF_FRAMES], snd_c[HALF_FRAMES], snd_d[HALF_FRAMES], snd_r[HALF_FRAMES], snd_v[HALF_FRAMES];
static volatile uint32_t ui_trk_peak[NPART];   /* (VIBE) each track's peak after its fader, for the mixer's meters (the UI takes it) */
static int32_t mix_g[NPART];                    /* the level as it moves (Q12, slewed per block: no zipper) */

#if !defined(OBV_HOST) || defined(LGS_MC_HOST_TEST)
static voice_t mc_private_voice[NV] __attribute__((section(".pool"), aligned(64)));
static super_state_t mc_private_super[NV] __attribute__((section(".pool"), aligned(64)));
static super_plain_state_t mc_private_plain[NV] __attribute__((section(".pool"), aligned(64)));
static void mc_save_voice(unsigned i);
static void mc_commit_voice(unsigned i);
static void mc_render_voice(unsigned i, int32_t *out);
static struct { uint8_t selected[NV]; int32_t (*out)[2u * CTL]; uint32_t worker_ticks; } mc_job __attribute__((section(".pool"), aligned(64)));
static volatile uint32_t mc_jobs __attribute__((used));
static volatile uint8_t mc_jobs_active;
/* The audio interrupt increments the counter; the UI starts and ends sessions. */
static void mc_jobs_session_set(uint8_t active)
{
    if (active) {
        if (!mc_jobs_active) { mc_jobs = 0u; mc_jobs_active = 1u; }
    } else if (mc_jobs_active) {
        mc_jobs_active = 0u; mc_jobs = 0u;
    }
}
static volatile uint32_t mc_voice_calls __attribute__((used));
static volatile uint32_t mc_fallbacks __attribute__((used));
static volatile uint32_t mc_fm_voices __attribute__((used));
static volatile uint32_t mc_analog_voices __attribute__((used));
static volatile uint32_t mc_worker_peak_ticks;
static volatile uint8_t mc_debug_split;
static void mc_worker(uint32_t unused)
{
    (void)unused;
    uint32_t measure = lgs_diagnostic_voices != 0u;
#if !defined(OBV_HOST) && !defined(OBV_WASM)
    measure |= lgs_cpu_active != 0u;
#endif
    uint32_t started = measure ? fm1_mc_ticks() : 0u;
    for (unsigned i = 0; i < NV; i++) if (mc_job.selected[i]) {
        mc_render_voice(i, mc_job.out[i]);
#if defined(LGS_MC_HOST_TEST)
        if (mc_host_interrupted()) break;
#endif
    }
    if (measure) mc_job.worker_ticks = fm1_mc_ticks() - started;
}
#endif
static void engine_audio(int32_t *out, uint32_t n)
{
    uint32_t b, v, i, p, used = 0, fin = 0;      /* fin: the sends that carry signal (1 chorus, 2 delay, 4 reverb, 8 drive) */
#if !defined(OBV_HOST) && !defined(OBV_WASM)
    uint32_t profile_start = 0u;
    uint8_t profile = lgs_cpu_active ? lgs_cpu_group : 0u;
    if (profile == 1u) profile_start = fm1_ticks();
    if (lgs_cpu_active) lgs_cpu_group_ticks = 0u;
#endif
    static int32_t sc_prev;
    static uint32_t sc_i, sc_sub;
    vol_q12 = (int32_t)((ctl_cc7 * ctl_cc7) >> 2);
    for (p = 0; p < NPART; p++)
        for (i = 0; i < 2u * n; i++) bus[p][i] = 0;
    for (i = 0; i < n; i++) snd_c[i] = snd_d[i] = snd_r[i] = snd_v[i] = 0;
    for (b = 0; b < n; b += CTL) {
        for(p=0;p<NPART;p++)obv_engine_check_patch(p);
        engine_events();
        eng_t += CTL;
        if (ctl_arp_restart) { ctl_arp_restart = 0; for (p = 0; p < NPART; p++) { arp[p].pos = 0; arp[p].cnt = 0xFFFFFFFFu; } }
        for (p = 0; p < NPART; p++) arp_tick(p);
        seq_tick();                             /* (may swap the pattern in) */
        while(super_count()>SUPER_LIMIT)super_retire(super_victim());
        for(unsigned gp=0;gp<NPART;gp++)if(guard_left[gp]){used|=1u<<gp;
         for(unsigned gi=0;gi<CTL&&guard_left[gp];gi++,guard_left[gp]--)for(unsigned c=0;c<2;c++)
          bus[gp][2u*(b+gi)+c]+=(int32_t)((int64_t)guard_tail[gp][c]*guard_left[gp]/STEAL_FADE);
        }
        for (p = 0; p < NPART; p++) { lfo_tick(&pt[p]); block_globals(&pt[p]); }
        for (p = 0; p < NPART; p++) { const obv_engine_ops_t *bo = obv_engines[obv_engine_track[p].active]; if (bo->block) bo->block(p); }
#if !defined(OBV_HOST) || defined(LGS_MC_HOST_TEST)
        uint32_t eligible = 0u, analog_eligible = 0u;
        uint8_t split = lgs_diagnostic_voices ? mc_debug_split : 2u;
        if (fm1_mc_on) for (v = 0; v < NV; v++) {
            uint32_t engine = obv_voice_engine[v];
            if ((vc[v].gate || vc[v].ae.stage != E_IDLE) &&
                (engine == OBV_ANALOG || (engine == OBV_FM6 && ((eng_t >> 4) & 1u)))) {
                eligible++;
                if (split && engine == OBV_ANALOG) analog_eligible++;
            }
        }
        if (eligible < 2u) {
            for (v = 0; v < NV; v++) {
                if (vc[v].ae.stage == E_IDLE && !vc[v].gate) {
                    if (ui_vlevel[v]) { ui_vlevel[v] = 0; vc[v].amp0 = vc[v].amp1 = 0; }
                    continue;
                }
                p = vc[v].part % NPART;
                used |= 1u << p;
                voice_block(&vc[v], v);
                if (obv_engines[obv_voice_engine[v]]->render)
                    obv_engines[obv_voice_engine[v]]->render(&vc[v], bus[p] + 2u * b);
                else voice_render(&vc[v], bus[p] + 2u * b);
            }
        } else {
        static int32_t batch_out[NV][2u * CTL];
        uint8_t pending[NV] = {0};
        for (v = 0; v < NV; v++) {
            if (vc[v].ae.stage == E_IDLE && !vc[v].gate) {
                if (ui_vlevel[v]) { ui_vlevel[v] = 0; vc[v].amp0 = vc[v].amp1 = 0; }
                continue;
            }
            pending[v] = 1u;
            used |= 1u << (vc[v].part % NPART);
            voice_block(&vc[v], v);
        }
        uint8_t selected[NV] = {0};
        unsigned ordinal = 0, count = 0;
        for (v = 0; v < NV; v++) if (pending[v] && (obv_voice_engine[v] == OBV_ANALOG ||
                (obv_voice_engine[v] == OBV_FM6 && ((eng_t >> 4) & 1u)))) {
            unsigned take;
            if (analog_eligible || !split || eligible < 4u) take = ordinal & 1u;
            else if (split == 1u) take = ordinal & 3u;
            else take = (ordinal & 3u) == 1u;
            ordinal++;
            if (take) { selected[v] = 1; memset(batch_out[v], 0, sizeof batch_out[v]); mc_save_voice(v); count++; }
        }
        memcpy(mc_job.selected, selected, sizeof selected);
        mc_job.out = batch_out;
        int created = count && fm1_mc_run(mc_worker, 0u);
        if (created && mc_jobs_active) mc_jobs++;
#if !defined(OBV_HOST) && !defined(OBV_WASM)
        if (created && lgs_cpu_active) lgs_cpu_stats.worker_jobs = lgs_cpu_add(lgs_cpu_stats.worker_jobs, 1u);
#endif
        for (v = 0; v < NV; v++) if (pending[v] && (!created || !selected[v])) {
            p = vc[v].part % NPART;
            if (obv_engines[obv_voice_engine[v]]->render)
                obv_engines[obv_voice_engine[v]]->render(&vc[v], bus[p] + 2u * b);
            else voice_render(&vc[v], bus[p] + 2u * b);
        }
        if (created) {
#if !defined(OBV_HOST) && !defined(OBV_WASM)
            uint32_t wait_t0 = lgs_cpu_active ? fm1_ticks() : 0u;
#endif
            int failed = fm1_mc_wait();
            if (failed) mc_fallbacks++;
#if !defined(OBV_HOST) && !defined(OBV_WASM)
            if (failed && lgs_cpu_active) lgs_cpu_stats.fallbacks = lgs_cpu_add(lgs_cpu_stats.fallbacks, 1u);
            if (lgs_cpu_active) {
                uint32_t wait_us = (fm1_ticks() - wait_t0) / FM1_TICKS_PER_US;
                if (wait_us > lgs_cpu_stats.wait_peak_us) lgs_cpu_stats.wait_peak_us = wait_us;
                if (!failed) {
                    uint32_t worker_us = mc_job.worker_ticks / FM1_TICKS_PER_US;
                    if (worker_us > lgs_cpu_stats.worker_peak_us) lgs_cpu_stats.worker_peak_us = worker_us;
                }
            }
#endif
            else if (lgs_diagnostic_voices && mc_job.worker_ticks > mc_worker_peak_ticks) mc_worker_peak_ticks = mc_job.worker_ticks;
            for (v = 0; v < NV; v++) if (selected[v]) {
                mc_voice_calls++;
                if (obv_voice_engine[v] == OBV_FM6) mc_fm_voices++; else mc_analog_voices++;
                if (failed) { memset(batch_out[v], 0, sizeof batch_out[v]); if (obv_engines[obv_voice_engine[v]]->render) obv_engines[obv_voice_engine[v]]->render(&vc[v], batch_out[v]); else voice_render(&vc[v], batch_out[v]); }
                else mc_commit_voice(v);
            }
        }
        for (v = 0; v < NV; v++) if (created && selected[v]) {
            p = vc[v].part % NPART;
            for (uint32_t j = 0; j < 2u * CTL; j++) bus[p][2u * b + j] += batch_out[v][j];
        }
        }
#else
        for (v = 0; v < NV; v++) {
            if (vc[v].ae.stage == E_IDLE && !vc[v].gate) {
                if (ui_vlevel[v]) { ui_vlevel[v] = 0; vc[v].amp0 = vc[v].amp1 = 0; }
                continue;
            }
            p = vc[v].part % NPART;
            used |= 1u << p;
            voice_block(&vc[v], v);
            if (obv_engines[obv_voice_engine[v]]->render)
                obv_engines[obv_voice_engine[v]]->render(&vc[v], bus[p] + 2u * b);
            else voice_render(&vc[v], bus[p] + 2u * b);
        }
#endif
        for (p = 0; p < NPART; p++) {
            const obv_engine_ops_t *ops = obv_engines[obv_engine_track[p].active];
            if (ops->track_render && ops->track_render(p, bus[p] + 2u * b)) used |= 1u << p;
        }
    }
#if !defined(OBV_HOST) && !defined(OBV_WASM)
    if (profile == 1u) lgs_cpu_group_ticks = fm1_ticks() - profile_start;
    if (profile == 2u) profile_start = fm1_ticks();
#endif
    /* PAD bus only; fully open is bit-identical bypass. */
    {
        static svf_state_t state[2];
        static int32_t smooth = 127 << 8, wet = 0;
        uint32_t target = ctl_pad_cutoff;
        int stationary = 0;
        if (target < 127u && wet == 32768 && (((int32_t)target << 8) - smooth) / 32 == 0) {
            uint32_t silent = 1u;
            for (i = 0; i < 2u * n; i++) if (bus[2][i]) { silent = 0u; break; }
            if (silent) {
                svf_coef_t c;
                svf_state_t probe[2] = {state[0], state[1]};
                int32_t value[2];
                svf_coef(&c, (36 << 8) + smooth * 96 / 127, 5793);
                for (uint32_t ch = 0; ch < 2u; ch++) value[ch] = svf_lp(&c, &probe[ch], 0) * 16;
                if (probe[0].ic1 == state[0].ic1 && probe[0].ic2 == state[0].ic2 &&
                    probe[1].ic1 == state[1].ic1 && probe[1].ic2 == state[1].ic2) {
                    for (i = 0; i < n; i++) { bus[2][2u*i] = value[0]; bus[2][2u*i+1u] = value[1]; }
                    stationary = 1;
                }
            }
        }
        if (!stationary && (target < 127u || wet)) {
            for (b = 0; b < n; b += CTL) {
                svf_coef_t coef;
                smooth += (((int32_t)target << 8) - smooth) / 32;
                svf_coef(&coef, (36 << 8) + smooth * 96 / 127, 5793);
                for (i = b; i < b + CTL && i < n; i++) {
                    if (target < 127u && wet < 32768) wet += 128;
                    else if (target == 127u && wet > 0) wet -= 128;
                    for (uint32_t ch = 0; ch < 2u; ch++) {
                        int32_t dry = bus[2][2u*i+ch];
                        int32_t filtered = svf_lp(&coef, &state[ch], clampi(dry, -262144, 262143) >> 4) * 16;
                        bus[2][2u*i+ch] = dry + (int32_t)(((int64_t)(filtered - dry) * wet) >> 15);
                    }
                }
            }
        } else if (!stationary) { state[0] = (svf_state_t){0}; state[1] = (svf_state_t){0}; smooth = 127 << 8; wet = 0; }
    }
    /* Fade the dry track before all sends; effects' existing tails may finish.
     * READY takes no multiply: default ANALOG remains bit-identical. */
    for (p = 0; p < NPART; p++) {
        obv_engine_track_t *s = &obv_engine_track[p];
        if (s->phase == OBV_ENGINE_READY) continue;
        for (i = 0; i < n; i++) {
            if (s->phase == OBV_ENGINE_OUT) s->gain = s->gain > 128 ? s->gain - 128 : 0;
            else s->gain = s->gain < 32640 ? s->gain + 128 : 32768;
            bus[p][2u*i] = (int32_t)(((int64_t)bus[p][2u*i] * s->gain) >> 15);
            bus[p][2u*i+1u] = (int32_t)(((int64_t)bus[p][2u*i+1u] * s->gain) >> 15);
        }
        if (s->phase == OBV_ENGINE_IN && s->gain == 32768) s->phase = OBV_ENGINE_READY;
        if (s->phase == OBV_ENGINE_OUT && !s->gain) {
            obv_flushing[p]=1; parts_off(p); obv_flushing[p]=0;
            if (obv_engines[s->active]->reset) obv_engines[s->active]->reset(p);
            for (v = 0; v < NV; v++) if (vc[v].part == p) {
                vc[v].gate = 0; vc[v].grp = 0; vc[v].ae.stage = vc[v].fe.stage = E_IDLE;
                vc[v].ae.level = vc[v].fe.level = 0;
                vc[v].amp0 = vc[v].amp1 = 0; ui_vlevel[v] = 0;
            }
            grp_n[p] = 0;
            seq_engine_reset(p);
            s->active = s->target;
            s->phase = OBV_ENGINE_IN;
            /* Notes arriving during the short fade belong to the new engine.
             * Retain physical ownership for sustain; sequencer owns its gates. */
            for(v=0;v<obv_pending_n[p];v++)if(obv_pending[p][v].vel) {
                const obv_pending_t *q=&obv_pending[p][v];
                if(q->physical && nheld[p]<NHELD) {
                    held[p][nheld[p]].note=q->note;held[p][nheld[p]].vel=q->vel;
                    held[p][nheld[p]].combined=q->combined;held[p][nheld[p]++].phys=1;
                }
                uint8_t source=seq_note_source,ks=keyboard_source;seq_note_source=q->sequenced;keyboard_source=q->combined;
                #if BOARD_SMK37
                mout_suppress=q->external;
#endif
                voice_trigger(p,q->note,q->vel);seq_note_source=source;keyboard_source=ks;
#if BOARD_SMK37
                mout_suppress=0;
#endif
            }
            obv_pending_n[p]=0;
        }
    }
    for (p = 0; p < NPART; p++) {               /* the mixer */
        int32_t lvl = ctl_mix_off >> p & 1u ? 0 : (int32_t)ctl_mix_lvl[p], target = (lvl * lvl * (int32_t)ctl_mix_trim[p] >> 6) * 4096 / 10000, g0 = mix_g[p], gl, gr, sc, sd, sr, sv;   /* 100 = unity */
        uint32_t pos = (uint32_t)(clampi(ctl_mix_pan[p], -64, 64) + 64);
        if (!(used >> p & 1u)) { mix_g[p] = target; continue; }
        mix_g[p] += (target - g0) / 2;
        gl = PAN_Q12[128u - pos] * 4096 / 2896; /* (centre = unity: the pan law's -3 dB taken back) */
        gr = PAN_Q12[pos] * 4096 / 2896;
        gl = gl > 4096 ? 4096 : gl; gr = gr > 4096 ? 4096 : gr;
        sc = ctl_mix_cho[p]; sd = ctl_mix_dly[p]; sr = ctl_mix_rev[p]; sv = ctl_mix_drv[p];
        fin |= (sc ? 1u : 0u) | (sd ? 2u : 0u) | (sr ? 4u : 0u) | (sv ? 8u : 0u);
        {
        int32_t g = g0 << 8, dg = ((mix_g[p] - g0) << 8) / (int32_t)n;   /* (the level glides over the half, Q8) */
        uint32_t pk = 0;
        if (!(sc | sd | sr | sv)) {
        for (i = 0; i < n; i++, g += dg) {
            int32_t l = (int32_t)(((int64_t)bus[p][2u * i] * (g >> 8) >> 12) * gl >> 12), r = (int32_t)(((int64_t)bus[p][2u * i + 1u] * (g >> 8) >> 12) * gr >> 12);
            uint32_t al = (uint32_t)(l < 0 ? -l : l), ar = (uint32_t)(r < 0 ? -r : r);
            if (al > pk) pk = al;
            if (ar > pk) pk = ar;
            out[2u * i] += l; out[2u * i + 1u] += r;
        }
        } else {
        for (i = 0; i < n; i++, g += dg) {
            int32_t l = (int32_t)(((int64_t)bus[p][2u * i] * (g >> 8) >> 12) * gl >> 12), r = (int32_t)(((int64_t)bus[p][2u * i + 1u] * (g >> 8) >> 12) * gr >> 12);
            int32_t m = (l + r) >> 1;
            uint32_t al = (uint32_t)(l < 0 ? -l : l), ar = (uint32_t)(r < 0 ? -r : r);
            if (al > pk) pk = al;
            if (ar > pk) pk = ar;
            out[2u * i] += l; out[2u * i + 1u] += r;
            snd_c[i] += (m * sc) >> 7; snd_d[i] += (m * sd) >> 7; snd_r[i] += (m * sr) >> 7; snd_v[i] += (m * sv) >> 7;
        }
        }
        if (pk > ui_trk_peak[p]) ui_trk_peak[p] = pk;
        }
    }
    for (i = 0; i < n; i++) {                   /* the output stage: a gentle tanh, never a hard clip */
        int32_t l = softclip((clampi(out[2u * i], -262144, 262143) >> 2) * vol_q12 >> 10);
        int32_t r = softclip((clampi(out[2u * i + 1u], -262144, 262143) >> 2) * vol_q12 >> 10);
        int32_t m = (l + r) >> 1;
        out[2u * i] = l;
        out[2u * i + 1u] = r;
        if (scope_state == 1u) {                /* armed: wait for a rising zero crossing */
            if (sc_prev < 0 && m >= 0) { scope_state = 2; sc_i = 0; sc_sub = 0; }
        } else if (scope_state == 2u) {
            if (!sc_sub++) scope[sc_i++] = (int16_t)m;
            if (sc_sub >= scope_stride) sc_sub = 0;
            if (sc_i >= SCOPE_N) scope_state = 3;
        }
        sc_prev = m;
    }
    for (i = 0; i < n; i++) {                   /* the sends at the output's scale (the effects work after the output stage) */
        snd_c[i] = sat16((clampi(snd_c[i], -262144, 262143) >> 2) * vol_q12 >> 10);
        snd_d[i] = sat16((clampi(snd_d[i], -262144, 262143) >> 2) * vol_q12 >> 10);
        snd_r[i] = sat16((clampi(snd_r[i], -262144, 262143) >> 2) * vol_q12 >> 10);
        snd_v[i] = sat16((clampi(snd_v[i], -262144, 262143) >> 2) * vol_q12 >> 10);
    }
    {
        uint32_t sends = 0u;
        for (p = 0; p < 3u; p++) {
            sends |= ctl_mix_cho[p] ? 1u : 0u;
            sends |= ctl_mix_dly[p] ? 2u : 0u;
            sends |= ctl_mix_rev[p] ? 4u : 0u;
            sends |= ctl_mix_drv[p] ? 8u : 0u;
        }
        if (ctl_fx_send_override & 16u) sends = ctl_fx_send_override & 15u;
        fx_gate_prepare(sends);
        fin &= fx_wanted;
        for (p = 0; p < 3u; p++) if (!(fx_wanted >> p & 1u) && fx_gate[p]) fin |= 1u << p;
        for (p = 0; p < 3u; p++) if (fx_clearing >> p & 1u) fin &= ~(1u << p);
    }
#if !defined(OBV_HOST) && !defined(OBV_WASM)
    if (profile == 2u) lgs_cpu_group_ticks = fm1_ticks() - profile_start;
    if (profile == 3u) profile_start = fm1_ticks();
#endif
    fx_block(&live, quarter_len(), fin);
    fx_process(out, snd_c, snd_d, snd_r, n);
    if ((fin & 8u) || (fx_gate[3] && !(fx_wanted & 8u)) || ((fx_wanted & 8u) && fx_gate[3] < 256u)) drive_process(out, snd_v, n);
    if (!(fx_wanted & 8u) && !fx_gate[3]) { dv_lp = dv_hold = 0; dv_n = 0u; }
#if !defined(OBV_HOST) && !defined(OBV_WASM)
    if (lgs_cpu_active) lgs_cpu_fx_state = (uint8_t)((cho_mix ? 1u : 0u) | (dly_active ? 2u : 0u) | (rev_active ? 4u : 0u) | ((fin & 8u) ? 8u : 0u));
    if (profile == 3u) lgs_cpu_group_ticks = fm1_ticks() - profile_start;
    if (profile == 4u) profile_start = fm1_ticks();
#endif
    master_process(out, n);
#if !defined(OBV_HOST) && !defined(OBV_WASM)
    if (profile == 4u) lgs_cpu_group_ticks = fm1_ticks() - profile_start;
#endif
    for (i = 0; i < n && click_amp; i++) {     /* the click: after the effects, never recorded */
        int32_t c;
        click_ph += click_inc;
        c = click_ph & 0x80000000u ? click_amp : -click_amp;
        out[2u * i] += c;
        out[2u * i + 1u] += c;
        click_amp -= (click_amp >> 8) + 1;      /* ~6 ms */
        if (click_amp < 64) click_amp = 0;
    }
}

static int engine_quiet(void)                   /* nothing sounds: a flash erase is safe */
{
    uint32_t v;
    for(v=0;v<NPART;v++) {
        if(obv_pending_n[v]||obv_engine_track[v].phase!=OBV_ENGINE_READY)return 0;
        const obv_engine_ops_t *ops=obv_engines[obv_engine_track[v].active];
        if(ops->busy && ops->busy(v))return 0;
    }
    for (v = 0; v < NV; v++)
        if (vc[v].ae.stage != E_IDLE || vc[v].gate) return 0;
    return nq_r == nq_w;
}

#if !defined(OBV_HOST) || defined(LGS_MC_HOST_TEST)
static uint8_t mc_debug_set_split(uint8_t split)
{
    if (split > 2u) return 2u;
    if (!lgs_diagnostic_voices || !engine_quiet()) return 1u;
    mc_debug_split = split;
    return 0u;
}
#endif

static void engine_init(void)
{
#if BOARD_SMK37
 mout_clear();mout_blocked=0;mout_used_channels=0;
#endif
    uint32_t v;
    obv_engines[OBV_VOICE] = 0; /* retired id, unavailable */
    obv_engines[OBV_DRUMS] = &obv_drums_ops;
    for(v=0;v<NPART;v++)drums_reset(v);
    for (v = 0; v < NV; v++) {
        vc[v].seq_owned=0;
        obv_voice_engine[v] = OBV_ANALOG;
        vc[v].noise = 0x12345678u * (v + 1u) + 0x9E3779B9u;
        vc[v].o1.ph = xorshift(&vc[v].noise);  /* free-running oscillators start anywhere */
        vc[v].o2.ph = xorshift(&vc[v].noise);
        vc[v].gl = vc[v].gr = 2896;
    }
    for (v = 0; v < NPART; v++) {
        obv_patch_seen[v]=0;obv_pending_n[v]=0;obv_flushing[v]=0;
        obv_engine_track[v] = (obv_engine_track_t){OBV_ANALOG, OBV_ANALOG, OBV_ENGINE_READY, 32768};
        pt[v].lfo_rnd_a = xorshift(&rnd_state);
        pt[v].lfo_rnd_b = xorshift(&rnd_state);
    }
    fx_init();
}
