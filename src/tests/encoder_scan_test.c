/* SPDX-License-Identifier: GPL-3.0-only */
#include <assert.h>
#include <stdio.h>
#include "../firmware/hal/smk_encoder_filter.h"
typedef struct { unsigned last, hist; int partial, steps; } decoder;
static void feed(decoder *s, unsigned cur, int settle) {
    if (s->last == 255) { s->last = s->hist = cur; s->partial = 0; return; }
    if (settle && cur != s->last) { s->last = cur; return; }
    s->last = cur;
    unsigned prev = s->hist & 3;
    if (cur == prev) return;
    s->steps += smk_encoder_delta(prev, cur, &s->partial);
    s->hist = cur;
}
static decoder run(const unsigned *seq, int n, int settle) {
    decoder d = {255,0,0,0};
    for (int i=0;i<n;i++) feed(&d,seq[i],settle);
    return d;
}
int main(void) {
    unsigned slow[]={0,0,2,2,3,3,1,1,0,0};
    unsigned fast[]={0,2,3,1,0};
    unsigned bounce[]={0,2,0,2,3,1,0};
    unsigned reverse[]={0,2,3,2,0};
    unsigned invalid[]={0,3,1,0};
    assert(run(slow,10,1).steps==1 && run(slow,10,0).steps==1);
    assert(run(fast,5,1).steps==0 && run(fast,5,0).steps==1);
    assert(run(bounce,7,0).steps==1);
    assert(run(reverse,5,0).steps==0);
    assert(run(invalid,4,0).steps==0);
    puts("Encoder synthetic scan: slow/fast, bounce, reversal and invalid transitions OK");
}
