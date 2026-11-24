# Cross-compile Leafnote for Linux, Windows and macOS (run from PowerShell).
$ErrorActionPreference = "Stop"

New-Item -ItemType Directory -Force -Path bin | Out-Null

$targets = @(
  @{ os = "linux";   arch = "amd64" },
  @{ os = "linux";   arch = "arm64" },
  @{ os = "windows"; arch = "amd64" },
  @{ os = "windows"; arch = "arm64" },
  @{ os = "darwin";  arch = "amd64" },
  @{ os = "darwin";  arch = "arm64" }
)

foreach ($t in $targets) {
  $os   = $t.os
  $arch = $t.arch
  $ext  = if ($os -eq "windows") { ".exe" } else { "" }
  $out  = "bin/leafnote-$os-$arch$ext"

  Write-Host "Building $os/$arch -> $out"
  $env:GOOS   = $os
  $env:GOARCH = $arch
  $env:CGO_ENABLED = "0"
  go build -ldflags "-s -w" -o $out .
}

Write-Host "Done. Binaries are in ./bin"
