#include <stdint.h>
#include <assert.h>
#include <stdio.h>
#include "../firmware/src/lgs_velocity.h"
int main(void) {
 for (uint32_t curve = 0; curve < LGS_VEL_N; curve++) {
  uint32_t previous = 0;
  assert(lgs_velocity_apply_curve(0, curve) == 0);
  for (uint32_t v = 1; v <= 127; v++) {
   uint32_t out = lgs_velocity_apply_curve(v,curve);
   assert(out >= 25 && out <= 127 && out >= previous);
   if (curve == LGS_VEL_FIXED) assert(out == 110);
   else assert(lgs_velocity_apply_curve(v,LGS_VEL_HARD) <= lgs_velocity_apply_curve(v,LGS_VEL_BALANCED)
            && lgs_velocity_apply_curve(v,LGS_VEL_BALANCED) <= lgs_velocity_apply_curve(v,LGS_VEL_SOFT));
   previous = out;
  }
  assert(lgs_velocity_apply_curve(127,curve)==(curve == LGS_VEL_FIXED ? 110u : 127u));
  assert(lgs_velocity_apply_curve(1000,curve)==(curve == LGS_VEL_FIXED ? 110u : 127u));
 }
 lgs_velocity_curves_set(LGS_VEL_SOFT,LGS_VEL_FIXED);
 assert(lgs_velocity_apply_curve(64, LGS_VEL_HARD) == 64);
 assert(lgs_velocity_apply_curve(64, LGS_VEL_BALANCED) == 74);
 assert(lgs_velocity_key_apply(1)==25 && lgs_velocity_pad_apply(1)==110);
 assert(lgs_velocity_key_apply(0)==0 && lgs_velocity_pad_apply(0)==0);
 assert(lgs_velocity_step(LGS_VEL_HARD,1)==LGS_VEL_BALANCED);
 assert(lgs_velocity_step(LGS_VEL_BALANCED,1)==LGS_VEL_SOFT);
 assert(lgs_velocity_step(LGS_VEL_SOFT,1)==LGS_VEL_FIXED);
 assert(lgs_velocity_step(LGS_VEL_FIXED,1)==LGS_VEL_HARD);
 assert(lgs_velocity_step(LGS_VEL_HARD,-1)==LGS_VEL_FIXED);
 puts("velocity: floor 25, fixed 110, order, monotonicity and note-off OK");
}
