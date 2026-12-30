# Contributing to FM-Live

FM-Live is an independent SMK-37 Pro project derived from credited upstream work. Please preserve existing copyright, license and provenance notices. Code derived from the GPL-3.0-only firmware must remain compatible with its license; see [third-party notices](src/THIRD_PARTY.md).

## Report a problem

Include the firmware version and exact device model, whether the problem occurred on the physical device or in the simulator, the steps to reproduce it, expected and observed behavior, and relevant settings. For audio problems, include layers, patches, effects, number of notes and diagnostic readings when available. Do not post private backups, serial numbers, calibration data or personal information unless you deliberately choose to share them.

## Develop and test

Start with the [project overview](README.md), [simulator instructions](src/web/sim/README.md), and the [test plan](DOCs/08-test-plan.md). Describe which tests ran and distinguish simulator tests, compilation and actual device tests. The simulator does not reproduce every hardware and USB behavior.

Changes to the loader, flash, calibration, USB or time-critical audio paths require special care. Preserve the existing build checks; do not test an unreviewed build on hardware without a verified full backup and a recovery plan. Do not claim a recovery procedure or model is tested without evidence.

Before adding third-party code, sounds, images or other assets, identify their origin, license and required notices. Please discuss larger changes before submitting them. See [publication review](DOCs/open-source-review.md) for existing unresolved items.
