param([switch]$Background)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$created = $false
$mutex = New-Object System.Threading.Mutex($true,'Local\DEXRIFT-HUB-Tray-v1',[ref]$created)
if (-not $created) { $mutex.Dispose(); exit 0 }
$statusIcons = @{}; $iconStreams = @(); $process = $null; $tray = $null; $timer = $null; $script:applyUpdate=$false; $script:applyVersion=$null; $script:nextLine=$null; $cleanStop=$false
try {
    $base = Join-Path $env:LOCALAPPDATA 'DEXRIFT'
    if (Test-Path -LiteralPath (Join-Path $base 'Hub-update-journal.json')) {throw 'Pending update recovery'}
    $root = Join-Path $env:LOCALAPPDATA 'DEXRIFT\HubData'
    [IO.Directory]::CreateDirectory($root) | Out-Null
    $lock = Join-Path $root 'dexrift-instance.lock'
    if (Test-Path -LiteralPath $lock) {
        $item = Get-Item -LiteralPath $lock -Force
        if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -gt 64) { throw 'Invalid instance lock; review required' }
        $oldPid = 0
        $value = [IO.File]::ReadAllText($lock).Trim()
        $expected = Join-Path $PSScriptRoot 'runtime\node.exe'
        if ([int]::TryParse($value,[ref]$oldPid) -and $oldPid -gt 0) {
            $owners = @(Get-CimInstance Win32_Process -Filter ('ProcessId='+$oldPid) -ErrorAction Stop)
        } else {
            $owners = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction Stop)
        }
        foreach ($owner in $owners) {
            if ($owner.Name -ieq 'node.exe' -and (-not $owner.ExecutablePath -or ($owner.ExecutablePath -ieq $expected))) { throw 'DEXRIFT engine may still be running; instance lock preserved' }
        }
        # The tray mutex excludes concurrent production launchers. Never stop another process.
        Move-Item -LiteralPath $lock -Destination ($lock+'.recovered-'+[guid]::NewGuid().ToString('N')) -ErrorAction Stop
    }
    $si = New-Object Diagnostics.ProcessStartInfo
    $si.FileName = Join-Path $PSScriptRoot 'runtime\node.exe'
    $si.Arguments = '"' + (Join-Path $PSScriptRoot 'app\prototype\desktop.cjs') + '"'
    $si.WorkingDirectory = $PSScriptRoot
    $si.UseShellExecute = $false; $si.CreateNoWindow = $true
    $si.RedirectStandardInput = $true; $si.RedirectStandardOutput = $true
    $process = [Diagnostics.Process]::Start($si)
    $ready = $process.StandardOutput.ReadLineAsync()
    $tray = New-Object Windows.Forms.NotifyIcon
    $tray.Icon = New-Object Drawing.Icon((Join-Path $PSScriptRoot 'app\prototype\ui\icon.ico'))
    $statusIcons['ready'] = $tray.Icon
    $encoded = @{updates='AAABAAEAICAAAAAAIAABAwAAFgAAAIlQTkcNChoKAAAADUlIRFIAAAAgAAAAIAgGAAAAc3p69AAAAshJREFUeJztlluITVEYx39rrbPP3ucclxNjZo5pDnNxbYokJQ+elEhRlEvzIrcnJSU8ugzhxYNCkpISBg9CkUSIXJMkUTQzaRrmzJiZc9l7r+XhNBhmztmixsP5Xte31vdr/b/vv5aYnHAMwxhyOIuXAEoAJYD/AiAUJCnrGUwAuzLGIKXADol/A6ANjBtlsXFBOU5YonVhCk/Dgzdfuf48RUgJgmCIYlbsa1gxdwz71iQDHJePXRdaOHGznUi4uMJFM5SEM3c72HLqA1lXBwLYuayKFXPHks4Vzw/UA5Gw5OLDL7i+ZuHM+G/rvoa6CpuGZDR/qBLsWVVNqs/nxotUwZsoKsHP4foG1zf42iCFwBgQApQUjI4qDjQmBwCmej3WH33P43e9hIdozD8CyHqGmnKbzYsqGeEoBGBbkrP3OrjyJIWlBIfXTmTxrB8QbZ05lh96S3uXixrkIgJJ0F+8vtLhYGOSqVURjIGoLTl3/zO3X3UDUF0WprbCHrAvEQ8Tjyk+pXKoQeYisA9Mq4rQtLqaZJlNd9onZktO3+lg94UWMjnNpITD8U211FU43/d5vmFPcytv2tJYanAJik5B1jPMmBClaXU1FXGLvpwmJAWXH3Wyt7mVdE5Tn3A4tjFfvN+wMq5m+5mPnLzVjpJDO0LBG8h6htl1MXYsqyIeC9GX1cRsxbVnKfZebKUv6zMp4XB0Qy31lQ6ub7CUoDvts+30R64+7SzqBUMC+BrmTx/F1iUJRkYU2hhsS3LzZRf7L7WSyWkaklGOrKuhpjyvu6UE7V0uW0594O7r7kBGNOgUaAPxmGLpnDFEwxJt8obUk9Gcf/CZnoyPpSQr541lyniHnGcQAqQQND/8wtP3vThWsPeg4Bi6vuFX+7eUoF9STxs8f+B6SEGogOa/RsEeGKpzv2+WgtBfPujD/h8oAZQASgDDDvANemD4uocY3UwAAAAASUVORK5CYII=';error='AAABAAEAICAAAAAAIADcAgAAFgAAAIlQTkcNChoKAAAADUlIRFIAAAAgAAAAIAgGAAAAc3p69AAAAqNJREFUeJztlr9rU1EUxz83770m773+oPQn2JImJm0CLs6OiouD4h8gOLkIopMUsVAcRKv1b3ATkYrioCg6CIKL2KFDaptMbRKTtDE09SXv3euQttSaJq9THXLWe+45n3vu9365ImZZimOMwHE27wB0ADoA/wWA7ifJkRI/bqVonCgY8H+ulgASGDAMro6NEQwEUKo1hqsUX8tlPhSL6EIgfACIdlbsKcXFkRFmYjEf5RrxYHWVp2trmD4m0TZDE4Ln2SzTqRSOlL4AbkUiXBoeZttHvi8NmIEAr/N56kpxbmDgn3VPKSKmSbK7u1FUCO7EYpRdl4+lUstJtL2C/VFXirqUeDRGpwBBY0q9us5sPM7ZfYBl1+XG0hLfKhW6RHNFHAnAkZKwaXJtfBxb1xE0FP8im+VtoYAhBPenpjg/OLi3J+s4XFlcpFCroTWB8HUFu82jlsVsPM6kbaOUwtQ0FnI5Pm9sAHAiFGLCNP/aNxIM0qfr5Gs1tCZ1ffvApG1zNxZjLBTil+tiaxrP1td5mE7zW0pOWhZPkkki+wBcpZhLp/lRrWIccgVtARwpOdXTw+1olOGuLrY9D1PTeJPP8yidZtvzOGlZzCcSRExzTxeOlNxbWWEhlyPUQoQtARwpOd3by82JCfp0narnYWsa7wsF5jIZqjsnf5xMErUs6kphCEHFdZlZXuZdsdjWCw4F8JTiTH8/18NhujUNSUNwn0ol5jMZHClJ2jZziQThnbEbQvCzVmM6leLL5qYvI2r6CiTQp+tcGBrC1DSkUmhCsOV5vMzl2PI8DCG4PDpK3LKoKYWg8TRf5fN8r1Rajr0twG7UlUIe8H8jENizT1cp3APruhDohwiuWbTUgCEEtCh21GbN4tj/Ax2ADkAH4NgB/gCiAvUjaCdOggAAAABJRU5ErkJggg==';offline='AAABAAEAICAAAAAAIAD3AgAAFgAAAIlQTkcNChoKAAAADUlIRFIAAAAgAAAAIAgGAAAAc3p69AAAAr5JREFUeJztlttLVUEUh7+Z2WcfPZbdjvt4QYp6iOhqSEE9FF0JKynLLoQQ9Qf11EsQRBBSkGIXKoIeJDRPpXLIii5YRNRTpuG5zJ6ZHkrpou5TBPZw1uuatX/frLXmxxZBqsYxiyFnU7wEUAIoAfwXAF4xh8JQ44qwK4dDCoHnxf4NgHWWOXMr2bx1OzEvho2gsNYw/OoFTzODSKUQiEgAEWXF1lnWNW5kX8vRyI9NxK2uq/R038OP+ZFnI3dACsnD3vt0tF8kDHVRALv2NtPQuJGCLkSeLWoH/JjP4KM0xhhWrFr7W95aSzIIqKmr/wYtFU0HWsmOj/NsKDNjJyJH8GMYE2KMwVqLkBKcAyGQQlKeKGf/4eM/AWbHx2m/cI63w6/x1NR3/SOAMNQsTAZs2bGbeFkZIPA8j8d9PTwZ7Ed5ioPH2li5pmGy5vPIJ86fPcOXsVGk+H3iRY1gQjwZVNPcepxUdS0Oh+/H6U/38vL5EADzFywiWRX8VFc5bz6JRAVjn0dA/SVAGGpSNXXsbTnCgoVJcrksfjxOuqeb29c60FoTpKo50naaZJCarLPWcPtaJx8/vEdNM4JIgDDU1NYvZk9zC3Mr56ELeWJ+nMzjh9y53okuFKj6Qdw5hxACrTU3Oi7Tn+4lFpvemGYECENN/ZKl7GxqpjxRgS4U8ONxnmYGuHOjk8J38da2UySDFMYYlFLkslm6rlziSWYg0gumBbDOsmz5CrbtbiJeVo6zFs/zeD6U4e7NLrTW1NbVc+jESRYlqwBQSjE2OkpH+0VevXhWlBFN+QqssyQSFaxuaMT3/W9tlZJ8PsdA+gH5fA6lFOs3bCKorsGYEIFACMHAoz7evRmese2RABNhTIj7xf+lUpPPyViDNfaXvERJVZQ4ROzAdJs7mZfqj8Smiln/HygBlABKALMO8BVxIQHnzG5DBgAAAABJRU5ErkJggg=='}
    foreach ($key in $encoded.Keys) { $stream = [IO.MemoryStream]::new([Convert]::FromBase64String($encoded[$key])); $iconStreams += $stream; $statusIcons[$key] = [Drawing.Icon]::new($stream) }
    $tray.Text = 'DEXRIFT HUB - Starting'; $tray.Visible = $true
    $menu = New-Object Windows.Forms.ContextMenuStrip
    $open = $menu.Items.Add('Open DEXRIFT HUB'); $open.Enabled = $false
    $auto = $menu.Items.Add('Start with Windows'); $auto.CheckOnClick = $false
    $quit = $menu.Items.Add('Exit DEXRIFT HUB')
    $tray.ContextMenuStrip = $menu
    $script:url = $null
    $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    $launcher = Join-Path $PSScriptRoot 'DEXRIFT-HUB.exe'
    $auto.Checked = ((Get-ItemProperty -Path $runKey -Name 'DEXRIFT-HUB' -ErrorAction SilentlyContinue).'DEXRIFT-HUB' -eq ('"'+$launcher+'" --background'))
    $menu.Add_Opening({$auto.Checked = ((Get-ItemProperty -Path $runKey -Name 'DEXRIFT-HUB' -ErrorAction SilentlyContinue).'DEXRIFT-HUB' -eq ('"'+$launcher+'" --background'))})
    $auto.Add_Click({try { if ($auto.Checked) {Remove-ItemProperty -Path $runKey -Name 'DEXRIFT-HUB' -ErrorAction Stop; $auto.Checked=$false} else {New-Item -Path $runKey -Force | Out-Null; Set-ItemProperty -Path $runKey -Name 'DEXRIFT-HUB' -Value ('"'+$launcher+'" --background'); $auto.Checked=$true} } catch {[Windows.Forms.MessageBox]::Show('Unable to change startup setting.','DEXRIFT HUB') | Out-Null}})
    $openAction = { if ($script:url) { Start-Process $script:url } }
    $open.Add_Click($openAction); $tray.Add_DoubleClick($openAction)
    $quit.Add_Click({[Windows.Forms.Application]::ExitThread()})
    $timer = New-Object Windows.Forms.Timer; $timer.Interval=500
    $timer.Add_Tick({
        if ($process.HasExited) { $timer.Stop(); Add-Content -LiteralPath (Join-Path $root 'startup.log') -Value ((Get-Date -Format o)+' Engine stopped. Exit code: '+$process.ExitCode) -ErrorAction SilentlyContinue; if (-not $Background) { [Windows.Forms.MessageBox]::Show('DEXRIFT HUB stopped. See HubData/startup.log.','DEXRIFT HUB') | Out-Null }; [Windows.Forms.Application]::ExitThread(); return }
        if (-not $script:url -and $ready.IsCompleted) {
            if ($ready.IsFaulted -or $ready.Result -notmatch '^http://127\.0\.0\.1:[1-9][0-9]{0,4}$') { [Windows.Forms.Application]::ExitThread(); return }
            $script:url=$ready.Result; $script:nextLine=$process.StandardOutput.ReadLineAsync(); $open.Enabled=$true; $tray.Text='DEXRIFT HUB'; if (-not $Background) { & $openAction }
        }
        if ($script:nextLine -and $script:nextLine.IsCompleted) {
            if (-not $script:nextLine.IsFaulted -and $script:nextLine.Result -match '^DEXRIFT_APPLY ((0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7}))$') {
                $script:applyVersion=$Matches[1]; $script:applyUpdate=$true; $timer.Stop(); [Windows.Forms.Application]::ExitThread(); return
            }
            if (-not $script:nextLine.IsFaulted -and $script:nextLine.Result -match '^DEXRIFT_STATUS (ready|updates|error|offline) ([0-9]{1,4})$') {
                $kind=$Matches[1]; $n=[int]$Matches[2]; $tray.Icon=$statusIcons[$kind]
                $tray.Text= switch ($kind) { 'updates' { "DEXRIFT HUB - $n update(s) available" }; 'error' {'DEXRIFT HUB - Check connection or module'}; 'offline' {'DEXRIFT HUB - Offline catalog'}; default {'DEXRIFT HUB - Up to date'} }
            }
            if ($script:nextLine.IsFaulted -or $null -eq $script:nextLine.Result) {$script:nextLine=$null} else {$script:nextLine=$process.StandardOutput.ReadLineAsync()}
        }
    }); $timer.Start()
    [Windows.Forms.Application]::Run()
} catch {
    $msg = 'DEXRIFT HUB could not start. ' + $_.Exception.Message
    try { Add-Content -LiteralPath (Join-Path $root 'startup.log') -Value ((Get-Date -Format o)+' '+$msg) -ErrorAction SilentlyContinue } catch {}
    if (-not $Background) { [Windows.Forms.MessageBox]::Show($msg,'DEXRIFT HUB') | Out-Null }
} finally {
    if ($timer) {$timer.Stop();$timer.Dispose()}
    if ($tray) {$tray.Visible=$false;$tray.Dispose()}; foreach ($i in $statusIcons.Values) {$i.Dispose()}; foreach ($stream in $iconStreams) {$stream.Dispose()}
    if ($process) { try { $process.StandardInput.Close(); if (-not $process.WaitForExit(60000)) {[Windows.Forms.MessageBox]::Show('DEXRIFT HUB is still stopping. Do not remove its data.','DEXRIFT HUB') | Out-Null} else {$cleanStop=($process.ExitCode -eq 0)} } finally {$process.Dispose()} }
    try {
        if ($script:applyUpdate -and $cleanStop) {
            $lp=0; if (-not [int]::TryParse($env:DEXRIFT_LAUNCHER_PID,[ref]$lp) -or $lp -le 0) {throw 'Missing launcher process ID'}
            $tools=Join-Path $base ('Hub-update-tools-'+[guid]::NewGuid().ToString('N'))
            [IO.Directory]::CreateDirectory($tools) | Out-Null
            foreach ($name in @('runtime','app','update-external.ps1')) {Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $tools -Recurse}
            $ps=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
            $arg='-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+(Join-Path $tools 'update-external.ps1')+'" -LauncherPid '+$lp+' -TrayPid '+$PID+' -Version '+$script:applyVersion
            Start-Process -FilePath $ps -ArgumentList $arg -WorkingDirectory $tools -WindowStyle Hidden
        } elseif ($script:applyUpdate) {[Windows.Forms.MessageBox]::Show('HUB did not stop cleanly. Update cancelled.','DEXRIFT HUB') | Out-Null}
    } finally {$mutex.ReleaseMutex();$mutex.Dispose()}
}
