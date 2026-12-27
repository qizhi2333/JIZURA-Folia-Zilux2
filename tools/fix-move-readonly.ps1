# 补充：.upstream-readonly 因含只读 .git 对象未能被 Move-Item 移动，用 robocopy /MOVE 完成。
param([switch]$DryRun)
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
Set-Location -LiteralPath $root
$src = Join-Path $root '.upstream-readonly'
$dst = Join-Path $root '上游源码\JIZURA-v0.13.0-只读基线'
foreach ($p in @($src, $dst)) {
  $full = [IO.Path]::GetFullPath($p)
  if (-not $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw "越界路径：$full" }
}
if (-not (Test-Path -LiteralPath $src)) { Write-Host "源已不存在，跳过"; exit 0 }
if ($DryRun) { Write-Host "DRY  robocopy $src -> $dst"; exit 0 }
if (Test-Path -LiteralPath $dst) { Get-ChildItem -LiteralPath $dst -Force | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue }
& robocopy.exe $src $dst /E /MOVE /NFL /NDL /NJH /NJS /R:1 /W:1 | Out-Null
Write-Host "robocopy exit=$LASTEXITCODE"
Write-Host ("src exists: {0}" -f (Test-Path -LiteralPath $src))
Write-Host ("dst files:  {0}" -f (Get-ChildItem -LiteralPath $dst -Recurse -File -Force | Measure-Object).Count)
Write-Host ("git head:   {0}" -f (git -C $dst log -1 --format='%h %s' 2>&1 | Select-Object -First 1))
