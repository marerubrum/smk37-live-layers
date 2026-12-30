#include <stdint.h>
#include <assert.h>
#include <stdio.h>
#include "../firmware/src/lgs_velocity.h"
int main(void) {
 for (uint32_t curve = 0; curve < LGS_VEL_N; curve++) {
  uint32_t previous = 0;
  assert(lgs_velocity_apply_curve(0, curve) == 0);
  for (uint32_t v = 1; v <= 127; v++) {
   uint32_t raw = lgs_velocity_curve_unscaled(v,curve), out = lgs_velocity_apply_curve(v,curve);
   assert(out >= 22 && out <= 127 && out >= previous);
   assert(out == 22 + (raw - 1) * 105 / 126);
   previous = out;
  }
  assert(lgs_velocity_apply_curve(127,curve)==127);
  assert(lgs_velocity_apply_curve(1000,curve)==127);
 }
 lgs_velocity_curves_set(LGS_VEL_SOFT,LGS_VEL_BOOST);
 assert(lgs_velocity_key_apply(1)==22 && lgs_velocity_pad_apply(1)==22);
 assert(lgs_velocity_key_apply(0)==0 && lgs_velocity_pad_apply(0)==0);
 puts("velocity floor 22: all curves monotonic, proportional and zero-safe");
}
