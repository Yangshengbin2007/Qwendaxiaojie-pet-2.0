# Qwen Daxiaojie Pet - uninstall helper (ASCII only)
# Called by the uninstaller cmd AFTER user confirmation.
# Waits for the cmd window to close, then removes the program folder.
# Default: send to Recycle Bin (recoverable). Permanent only if mode=permanent.
$target = $env:QWPET_TARGET
$mode = $env:QWPET_MODE
if (-not $target -or -not (Test-Path -LiteralPath $target)) { exit 0 }
Start-Sleep -Seconds 3
try {
  if ($mode -eq 'permanent') {
    Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction Stop
  } else {
    Add-Type -AssemblyName Microsoft.VisualBasic
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory(
      $target,
      [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
      [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
  }
} catch {
  # Folder may be locked by a lingering process; retry once after a short wait.
  Start-Sleep -Seconds 3
  try {
    if ($mode -eq 'permanent') {
      Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction Stop
    } else {
      [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory(
        $target,
        [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
        [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
    }
  } catch { exit 1 }
}
exit 0