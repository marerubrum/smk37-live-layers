# SPDX-License-Identifier: GPL-3.0-only
# Build input for an emulator-only CPU1 boot probe. Never install this copy.
param([Parameter(Mandatory=$true)][string]$ReferenceRoot, [string]$ExperimentName = 'cpu1-boot', [switch]$NoProbe)
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$reference = (Resolve-Path -LiteralPath $ReferenceRoot).Path
$out = Join-Path $src ('build/polyphony-experiments/' + $ExperimentName)
if (Test-Path -LiteralPath $out) { throw "Experiment already exists: $out" }
New-Item -ItemType Directory -Path $out | Out-Null
Push-Location $src
try {
    git archive --format=tar --output (Join-Path $out 'source.tar') HEAD
    if ($LASTEXITCODE -ne 0) { throw 'git archive failed' }
    tar -xf (Join-Path $out 'source.tar') -C $out
    if ($LASTEXITCODE -ne 0) { throw 'archive extraction failed' }
} finally { Pop-Location }
$encoding = [Text.Encoding]::GetEncoding(28591)
$provenance = Join-Path $out 'provenance-hashes.txt'
$lines = [IO.File]::ReadAllLines($provenance)
foreach ($line in $lines) {
    $parts = $line -split '\s+', 2
    $file = Join-Path (Join-Path $out 'firmware') $parts[1].Trim()
    $bytes = [IO.File]::ReadAllBytes($file)
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -eq $parts[0]) { continue }
    $normalized = $encoding.GetBytes($encoding.GetString($bytes).Replace("`r`n", "`n"))
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $hash = ([BitConverter]::ToString($sha.ComputeHash($normalized))).Replace('-', '').ToLowerInvariant() } finally { $sha.Dispose() }
    if ($hash -ne $parts[0]) { throw "Original protected file mismatch: $file" }
    [IO.File]::WriteAllBytes($file, $normalized)
}
foreach ($file in @('firmware/hal/fm1_multicore.h','firmware/hal/fm1_irq.h','firmware/hal/fm1_guard.h','firmware/hal/fm1_flash.h','firmware/hal/fm1_sys.h','firmware/hal/fm1_vec.S','firmware/crt0.S','firmware/app.ld')) {
    Copy-Item -LiteralPath (Join-Path $reference $file) -Destination (Join-Path $out $file) -Force
}
$sys = Join-Path $out 'firmware/hal/fm1_sys.h'
$sysText = [IO.File]::ReadAllText($sys).Replace("`r`n", "`n")
if (([regex]::Matches($sysText, '(?m)^    fm1_core1_stop\(\);$')).Count -ne 3) { throw 'Unexpected reset/boot stop sites' }
$sysText = $sysText.Replace('    fm1_core1_stop();', "#if defined(FELUCCA_DUAL_CORE) && FELUCCA_DUAL_CORE`n    fm1_core1_stop();`n#endif")
[IO.File]::WriteAllText($sys, $sysText, [Text.UTF8Encoding]::new($false))
# The copy has a separate, experimental hash list. The repository's hashes remain untouched.
$lines = foreach ($line in $lines) {
    $parts = $line -split '\s+', 2
    $file = Join-Path (Join-Path $out 'firmware') $parts[1].Trim()
    '{0}  {1}' -f ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()), $parts[1].Trim()
}
[IO.File]::WriteAllLines($provenance, $lines, [Text.UTF8Encoding]::new($false))
function Replace-Once([string]$text, [string]$old, [string]$new) {
    $at = $text.IndexOf($old)
    if ($at -lt 0 -or $text.IndexOf($old, $at + $old.Length) -ge 0) { throw "Source anchor is missing or ambiguous: $old" }
    return $text.Substring(0, $at) + $new + $text.Substring($at + $old.Length)
}
$platform = Join-Path $out 'firmware/src/platform.c'
$text = [IO.File]::ReadAllText($platform)
$text = Replace-Once $text '#ifdef OBV_HOST' ("#define OBV_DUAL_CORE 1`n#define FELUCCA_DUAL_CORE 1`n#ifdef OBV_HOST")
$text = Replace-Once $text '#include "fm1_guard.h"' ("#include `"fm1_guard.h`"`n#include `"fm1_multicore.h`"")
$probe = @'
static volatile uint32_t experiment_cpu1_probe __attribute__((used));
static void experiment_cpu1_job(uint32_t value) { experiment_cpu1_probe = value ^ 0xA55AA55Au; }

'@
if (-not $NoProbe) { $text = Replace-Once $text 'void fm1_cstart(void)' ($probe + 'void fm1_cstart(void)') }
$text = Replace-Once $text '    uint32_t *s, *d, p3, boot_mode;' ("    extern uint32_t _c1t_start[], _c1t_end[], _c1t_load[];`n    uint32_t *s, *d, p3, boot_mode;`n    fm1_core1_stop();")
$text = Replace-Once $text '    fm1_mailbox_clear();' ("    for (s = _c1t_load, d = _c1t_start; d < _c1t_end; s++, d++) *d = *s;`n    fm1_mailbox_clear();")
$boot = @'
    if (fm1_mc_bar.magic != FM1_MC_BAR_MAGIC || ((p3 & 1u) && !(p3 & (4u | 0x40u)))) {
        fm1_mc_bar.magic = FM1_MC_BAR_MAGIC; fm1_mc_bar.barred = 0;
    }
    if ((p3 & 4u) && (fm1_mc_bar.barred & 2u)) fm1_mc_bar_set();
    fm1_mc_bar.barred &= ~2u;
    if (!boot_mode && !b2_pending && !fm1_mc_barred() && fm1_mc_start()) {
        if (!fm1_mc_run(experiment_cpu1_job, 0x12345678u) || fm1_mc_wait()) experiment_cpu1_probe = 0xFFFFFFFFu;
    }
    fm1_guard_lock_top();
'@
if ($NoProbe) { $boot = $boot.Replace("    if (!boot_mode && !b2_pending && !fm1_mc_barred() && fm1_mc_start()) {`n        if (!fm1_mc_run(experiment_cpu1_job, 0x12345678u) || fm1_mc_wait()) experiment_cpu1_probe = 0xFFFFFFFFu;`n    }", '    if (!boot_mode && !b2_pending && !fm1_mc_barred()) fm1_mc_start();') }
$text = Replace-Once $text '    fm1_guard_lock_top();' $boot.TrimEnd()
[IO.File]::WriteAllText($platform, $text, [Text.UTF8Encoding]::new($false))
$build = Join-Path $out 'tools/build.py'
$text = [IO.File]::ReadAllText($build)
$text = Replace-Once $text 'for sect in ("text.bin", "data.bin", "ramtext.bin"):' 'for sect in ("text.bin", "data.bin", "ramtext.bin", "c1text.bin"): '
$text = Replace-Once $text '                               ("common/bin/objdump", "-t", elf),' ("                               (`"common/bin/objcopy`", `"-O`", `"binary`", `"-j`", `".c1_text`", elf, OUT / `"c1text.bin`"),`n                               (`"common/bin/objdump`", `"-t`", elf),")
$text = Replace-Once $text 'for sect, lname in (("ramtext.bin", "_rt_load"), ("data.bin", "_data_load")):' 'for sect, lname in (("ramtext.bin", "_rt_load"), ("c1text.bin", "_c1t_load"), ("data.bin", "_data_load")):'
[IO.File]::WriteAllText($build, $text, [Text.UTF8Encoding]::new($false))
Write-Output "EMULATOR-ONLY CPU1 boot probe; do not install: $out"
