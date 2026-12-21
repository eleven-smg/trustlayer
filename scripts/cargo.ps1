# Repo-local cargo wrapper for this machine.
# Uses the pre-installed Rust toolchains directly (the `rustup` shims try to
# phone home to static.rust-lang.org, which is unreachable/slow here) and keeps
# the cargo registry cache shared at the default CARGO_HOME.
#
# Usage:  pwsh -File scripts/cargo.ps1 test -p trustlayer-policy
#         pwsh -File scripts/cargo.ps1 build --release --target wasm32v1-none
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$CargoArgs)

$ErrorActionPreference = "Stop"
$gnu = "C:\Users\Devine\.rustup\toolchains\stable-x86_64-pc-windows-gnu"
$msvc = "C:\Users\Devine\.rustup\toolchains\stable-x86_64-pc-windows-msvc"
if ($env:TRUSTLAYER_TOOLCHAIN -eq "msvc" -and (Test-Path "$msvc\bin\cargo.exe")) {
    $tc = $msvc
} elseif (Test-Path "$gnu\bin\cargo.exe") {
    $tc = $gnu
} elseif (Test-Path "$msvc\bin\cargo.exe") {
    $tc = $msvc
} else {
    # Fallback: standard rustup/cargo on PATH (e.g. CI or a judge's machine).
    & cargo @CargoArgs
    exit $LASTEXITCODE
}
$env:RUSTC = "$tc\bin\rustc.exe"
& "$tc\bin\cargo.exe" @CargoArgs
exit $LASTEXITCODE
