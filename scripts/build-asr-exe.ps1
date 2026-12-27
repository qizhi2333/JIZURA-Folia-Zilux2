$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$out = Join-Path $root '.build-tools\asr'
$work = Join-Path $env:TEMP 'jizura-asr-pyi'
New-Item -ItemType Directory -Path $work -Force | Out-Null

python -m PyInstaller `
  --noconfirm --clean --onefile `
  --name jizura-asr `
  --distpath $out `
  --workpath (Join-Path $work 'build') `
  --specpath $work `
  --collect-all sherpa_onnx `
  --collect-all numpy `
  --collect-all onnxruntime `
  --collect-all opencc `
  --hidden-import sherpa_onnx `
  --hidden-import onnxruntime `
  --hidden-import opencc `
  (Join-Path $root 'desktop\asr-cli.py')
if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed: $LASTEXITCODE" }

$exe = Join-Path $out 'jizura-asr.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw 'jizura-asr.exe not found' }
Get-Item -LiteralPath $exe | Select-Object FullName,Length,LastWriteTime | Format-List
