param(
  [string]$ExePath = "src-tauri\target\release\enditor.exe",
  [int]$Runs = 5,
  [int]$DelaySec = 2
)

$ErrorActionPreference = "Stop"

$resolvedExe = Resolve-Path $ExePath -ErrorAction SilentlyContinue
if (-not $resolvedExe) {
  Write-Host "找不到可执行文件: $ExePath" -ForegroundColor Red
  Write-Host "请先运行 npm run tauri build 构建 release 版本，或通过 -ExePath 指定路径。" -ForegroundColor Yellow
  exit 1
}

$running = Get-Process -Name "enditor" -ErrorAction SilentlyContinue
if ($running) {
  Write-Host "检测到 Enditor 正在运行，请先关闭所有 Enditor 窗口后再执行测速（避免触发单实例跳转）。" -ForegroundColor Red
  exit 1
}

$outFile = Join-Path $env:TEMP ("enditor-startup-bench-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".jsonl")
Write-Host "测试目标: $($resolvedExe.Path)" -ForegroundColor Cyan
Write-Host "测试轮数: $Runs 次（每轮间隔 ${DelaySec}s）" -ForegroundColor Cyan
Write-Host "原始日志: $outFile`n" -ForegroundColor DarkGray

$env:ENDITOR_PROFILE = "1"
$env:ENDITOR_PROFILE_EXIT = "1"
$env:ENDITOR_PROFILE_OUT = $outFile

try {
  for ($i = 1; $i -le $Runs; $i++) {
    Write-Host ("[{0}/{1}] 启动中..." -f $i, $Runs) -NoNewline
    $proc = Start-Process -FilePath $resolvedExe.Path -PassThru
    $exited = $proc.WaitForExit(30000)
    if (-not $exited) {
      Write-Host " 超时（30s），强制结束进程" -ForegroundColor Red
      try { $proc.Kill() } catch {}
    } else {
      Write-Host " 完成" -ForegroundColor Green
    }
    if ($i -lt $Runs) {
      Start-Sleep -Seconds $DelaySec
    }
  }
} finally {
  Remove-Item Env:ENDITOR_PROFILE -ErrorAction SilentlyContinue
  Remove-Item Env:ENDITOR_PROFILE_EXIT -ErrorAction SilentlyContinue
  Remove-Item Env:ENDITOR_PROFILE_OUT -ErrorAction SilentlyContinue
}

if (-not (Test-Path $outFile)) {
  Write-Host "未生成启动耗时日志，请检查程序是否正常启动。" -ForegroundColor Red
  exit 1
}

$records = Get-Content $outFile | Where-Object { $_.Trim() -ne "" } | ForEach-Object { $_ | ConvertFrom-Json }
if ($records.Count -eq 0) {
  Write-Host "日志为空。" -ForegroundColor Red
  exit 1
}

function Get-Stats($values) {
  $sorted = @($values | Sort-Object)
  $n = $sorted.Count
  $mid = if ($n % 2 -eq 1) {
    $sorted[[int]($n / 2)]
  } else {
    ($sorted[($n / 2) - 1] + $sorted[$n / 2]) / 2.0
  }
  return [PSCustomObject]@{
    Min    = [Math]::Round($sorted[0], 1)
    Median = [Math]::Round($mid, 1)
    Max    = [Math]::Round($sorted[$n - 1], 1)
  }
}

$metrics = @(
  @{ Name = "1. Rust 启动初始化 (合计)"; Key = "rustSetupDoneMs" },
  @{ Name = "   - SQLite init_db"; Key = "rustDbInitMs" },
  @{ Name = "   - 便签目录同步 notes_sync"; Key = "rustNotesSyncMs" },
  @{ Name = "2. WebView2 拉起耗时"; Key = "webviewBootMs" },
  @{ Name = "3. 前端 JS 解析与挂载"; Key = "jsParseMountMs" },
  @{ Name = "4. 前端数据恢复 (Session)"; Key = "feSessionMs" },
  @{ Name = "   - 左侧文件树 (Explorer)"; Key = "feExplorerMs" },
  @{ Name = "   - 右侧便签 (Notes)"; Key = "feNotesMs" },
  @{ Name = "总计：进程启动 → 首帧可见"; Key = "totalToFirstPaintMs" }
)

Write-Host "`n================ 启动耗时汇总 (单位: ms) ================" -ForegroundColor Yellow
Write-Host ("打开标签数: {0} | 便签数: {1} | 有效样本: {2}" -f $records[-1].tabCount, $records[-1].noteCount, $records.Count)

$table = foreach ($m in $metrics) {
  $vals = @($records | ForEach-Object { [double]($_.$($m.Key)) })
  $s = Get-Stats $vals
  [PSCustomObject]@{
    阶段          = $m.Name
    "最小(ms)"    = $s.Min
    "中位数(ms)"  = $s.Median
    "最大(ms)"    = $s.Max
  }
}
$table | Format-Table -AutoSize
