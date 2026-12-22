# TrustLayer wasm build pipeline (Windows GNU toolchain).
#
# WHY THIS SCRIPT EXISTS
# ----------------------
# The contract crates declare `crate-type = ["rlib"]` in Cargo.toml because on
# this machine `cargo test` fails to link the host cdylib when the soroban
# `testutils` feature is enabled (MinGW ld: "export ordinal too large"; the PE
# export table is capped at 65535 entries). rlib-only keeps host tests green
# (46 tests: 29 escrow + 17 policy).
#
# `stellar contract build` only builds crates whose Cargo.toml lists cdylib,
# so with rlib-only it silently no-ops (exit 0, no output). This script
# reproduces exactly what the CLI does internally, without the manifest filter:
#
#   1. `cargo rustc --crate-type=cdylib --target=wasm32v1-none --release`
#      (the CLI passes the same flag; command line overrides the manifest)
#   2. `stellar contract optimize` (the CLI's --optimize step)
#   3. verification that fresh, non-empty artifacts exist
#
# The three env vars are the ones the stellar CLI sets for soroban-sdk builds
# (see C:\Users\Devine\full-orbit\BUILD-RECIPE.md).
#
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\build-wasm.ps1
# Output: contracts\target\wasm32v1-none\release\trustlayer_{escrow,policy}.wasm

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$env:CARGO_BUILD_RUSTFLAGS = '--remap-path-prefix=C:/Users/Devine/.cargo/registry/src='
$env:SOROBAN_SDK_BUILD_SYSTEM_SUPPORTS_SPEC_SHAKING_V2 = '1'
$env:STELLAR_CLI_VERSION = '30.1.0'

$startTime = Get-Date
$crates = @('escrow', 'policy', 'token')

foreach ($crate in $crates) {
    Write-Host "==> cargo rustc (cdylib, wasm32v1-none, release): trustlayer-$crate"
    cargo rustc --manifest-path "contracts/$crate/Cargo.toml" --crate-type=cdylib --target=wasm32v1-none --release
    if ($LASTEXITCODE -ne 0) { throw "cargo rustc failed for trustlayer-$crate (exit $LASTEXITCODE)" }
}

$outDir = 'contracts/target/wasm32v1-none/release'
foreach ($crate in $crates) {
    $name = "trustlayer_$crate"
    $raw = Join-Path $outDir "$name.wasm"
    $opt = Join-Path $outDir "$name.opt.wasm"

    Write-Host "==> stellar contract optimize: $name"
    # The CLI prints a deprecation warning to stderr; under EAP=Stop PowerShell
    # would turn that into a terminating error, so relax it for this call and
    # rely on the exit code instead.
    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    stellar contract optimize --wasm $raw --wasm-out $opt
    $optExit = $LASTEXITCODE
    $ErrorActionPreference = $prevEAP
    if ($optExit -ne 0) { throw "optimize failed for $name (exit $optExit)" }

    # Promote the optimized wasm to the canonical name.
    Move-Item -Force $opt $raw
}

# ---- verification -----------------------------------------------------------
$failures = @()
foreach ($crate in $crates) {
    $name = "trustlayer_$crate"
    $path = Join-Path $outDir "$name.wasm"
    if (-not (Test-Path $path)) { $failures += "$name.wasm missing"; continue }
    $item = Get-Item $path
    if ($item.Length -lt 1000) { $failures += "$name.wasm suspiciously small ($($item.Length) bytes)" }
    if ($item.LastWriteTime -lt $startTime) { $failures += "$name.wasm not rebuilt (stale mtime)" }
    Write-Host ("OK  {0}  {1} bytes  {2}" -f $name, $item.Length, $item.LastWriteTime.ToString('HH:mm:ss'))
}

if ($failures.Count -gt 0) {
    Write-Host "BUILD VERIFICATION FAILED:"
    $failures | ForEach-Object { Write-Host "  - $_" }
    exit 1
}
Write-Host "wasm build pipeline OK"
exit 0