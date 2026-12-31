# SMK37 Live Layers: installation and recovery preparation

This document describes what to check before installing. It is **not yet a complete, hardware-validated installation procedure** for a new user or for a keyboard running another firmware. The older [LiveGomezSynth guide](install-guide.md) describes a different release and must not be treated as instructions for the current package.

## Device and firmware

- The development and reported physical tests concern an M-VAVE SMK-37 Pro. Do not use the Pro package on an Elite, MKE-P37, FM-1 or another model on the assumption that it is interchangeable.
- Identify the exact firmware currently installed and retain its matching, verified package and its installation and recovery instructions. The build defaults to `SMK-37 Pro_20000`; an experimental Elite target produces `SMK-37 Elite_20000` and has not been validated on an Elite. The local test server expects the Pro identity. None of these identities proves that an installer accepts the package or that installation from stock works.
- Some older development checkouts contain a historical LiveGomezSynth 0.1.14 snapshot in `src/release/latest`. It is not a current SMK37 Live Layers package. Do not install it as the current version.
- Review the version and SHA-256 of the exact package against its trusted source. A matching hash establishes file integrity relative to that source, not device compatibility, authenticity of the source, or successful recovery.

## Backups and recovery

- Back up presets, favorites, MIDI profiles and imported voices using their respective applications, then verify the files can be read. Formats and memory layouts may differ between firmware families and versions.
- A configuration backup is not a complete flash backup: it does not necessarily contain boot data, keys, calibration or factory resources. Preserve a verified full-device backup, including unique calibration data, using a procedure documented for the exact hardware and tool. Keep the backup private.
- Have a model-specific recovery plan and matching stock/current firmware package before writing. Do not assume that an installer, firmware update or stock restore will preserve all settings, nor that a backup is restorable without a suitable method. The inherited installer's identity record is not a flash dump.
- Close other MIDI applications and prevent the host from sleeping or losing power during any separately validated installation. If identity, model or package checks fail, stop rather than forcing a write.

## Remaining work before public installation instructions

Document and validate the actual first-install path from stock, supported update paths, exact model/firmware identification, storage migration, full backup and recovery method, interrupted-transfer behavior and current package checks. The owner's successful development updates establish practical experience on one instrument; they do not establish all of those paths or recovery on other units. See [publication review](open-source-review.md).
