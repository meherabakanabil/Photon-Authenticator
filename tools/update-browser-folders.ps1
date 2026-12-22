# Copies the extension into one folder per browser, next to this project, ready to share.
# Every folder gets the same src and assets. Only Firefox and Safari have a manifest of their own.

$ErrorActionPreference = "Stop"
$project = Split-Path $PSScriptRoot -Parent
$manifests = [ordered]@{
  Chrome  = "manifest.json"
  Edge    = "manifest.json"
  Brave   = "manifest.json"
  Opera   = "manifest.json"
  Safari  = "browsers\safari\manifest.json"
  Firefox = "browsers\firefox\manifest.json"
}
$unused = @("assets\lock_icon.png")

$files = [ordered]@{}
foreach ($folder in "src", "assets") {
  foreach ($file in Get-ChildItem -LiteralPath "$project\$folder" -Recurse -File) {
    $name = $file.FullName.Substring($project.Length + 1)
    if ($unused -notcontains $name) { $files[$name] = $file.FullName }
  }
}

$version = (Get-Content -LiteralPath "$project\manifest.json" -Raw | ConvertFrom-Json).version
foreach ($browser in $manifests.Keys) {
  $manifest = "$project\$($manifests[$browser])"
  if ((Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).version -ne $version) {
    throw "The version in $manifest is not $version."
  }
  $target = "$project ($browser)"
  $wanted = [ordered]@{ "manifest.json" = $manifest }
  foreach ($name in $files.Keys) { $wanted[$name] = $files[$name] }

  $changed = 0
  foreach ($name in $wanted.Keys) {
    $to = "$target\$name"
    if ((Test-Path -LiteralPath $to) -and (Get-FileHash -LiteralPath $to).Hash -eq (Get-FileHash -LiteralPath $wanted[$name]).Hash) { continue }
    New-Item -ItemType Directory -Force -Path (Split-Path $to -Parent) | Out-Null
    Copy-Item -LiteralPath $wanted[$name] -Destination $to -Force
    $changed++
  }

  # Only reported, never deleted: it may be something that was added by hand.
  $extra = @(Get-ChildItem -LiteralPath $target -Recurse -File |
    ForEach-Object { $_.FullName.Substring($target.Length + 1) } |
    Where-Object { -not $wanted.Contains($_) -and $_ -notlike ".git\*" })
  "{0,-8} {1} files, {2} updated{3}" -f $browser, $wanted.Count, $changed, $(if ($extra) { ", not part of Photon: $($extra -join ', ')" })
}
