#!/usr/bin/env pwsh
# 安全清理 tools/music-electron-main-test.cjs 早期运行在工作区根目录生成的 Chromium 运行时目录。
# 只删除明确白名单名称且创建时间晚于 2026-12-16 16:40 的目录/文件；不递归碰别的文件。
$ErrorActionPreference = 'Stop'
$ws = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$cutoff = [datetime]'2026-12-16 16:40:00'
$names = @('GPUPersistentCache', 'GrShaderCache', 'ShaderCache', 'music-session', 'Local State')
$targets = @()
foreach ($n in $names) {
  $p = Join-Path $ws $n
  if (Test-Path -LiteralPath $p) {
    $item = Get-Item -LiteralPath $p -Force
    $resolved = $item.FullName
    if ((Split-Path -Parent $resolved) -ne $ws) { Write-Output "SKIP outside: $resolved"; continue }
    if ($item.LastWriteTime -lt $cutoff -and $item.CreationTime -lt $cutoff) { Write-Output "SKIP old: $resolved"; continue }
    $targets += $resolved
  }
}
foreach ($t in $targets) {
  Write-Output "REMOVE $t"
  Remove-Item -LiteralPath $t -Recurse -Force
}
Write-Output "remaining: $((Get-ChildItem -LiteralPath $ws -Force | Where-Object { $_.Name -in $names } | Measure-Object).Count)"
