$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Join-Path (Get-Location) '.build-tools\asr'
$models = Join-Path $root 'models'
$tmp = Join-Path $env:TEMP 'jizura-sensevoice'
New-Item -ItemType Directory -Path $root, $models, $tmp -Force | Out-Null

$tar = Join-Path $tmp 'sensevoice.tar.bz2'
$url = 'https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2'
if (-not (Test-Path -LiteralPath $tar) -or (Get-Item -LiteralPath $tar).Length -ne 163002883) {
  Write-Output "download $url"
  Invoke-WebRequest -Uri $url -OutFile $tar -TimeoutSec 600
}
Write-Output ('tar_bytes=' + (Get-Item -LiteralPath $tar).Length)

$extract = Join-Path $tmp 'extract'
if (Test-Path -LiteralPath $extract) { Remove-Item -LiteralPath $extract -Recurse -Force }
New-Item -ItemType Directory -Path $extract -Force | Out-Null
tar -xjf $tar -C $extract
if ($LASTEXITCODE -ne 0) { throw "tar failed: $LASTEXITCODE" }
$dir = Get-ChildItem -LiteralPath $extract -Directory | Select-Object -First 1
if (-not $dir) { throw 'no extracted directory' }
Write-Output ('model_dir=' + $dir.FullName)
Get-ChildItem -LiteralPath $dir.FullName | Select-Object Name,Length | Format-Table -AutoSize

$dest = Join-Path $root 'sensevoice'
if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
Copy-Item -LiteralPath $dir.FullName -Destination $dest -Recurse
Write-Output ('installed=' + $dest)
