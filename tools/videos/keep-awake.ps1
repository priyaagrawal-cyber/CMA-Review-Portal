# Keep this Windows computer from going to sleep while a long review run is going.
# It changes no setting: it only asks Windows to stay awake for as long as this script runs.
# It stops by itself when the flag file is deleted, or after the given number of hours.
#
#   powershell -File tools/videos/keep-awake.ps1 -Hours 10
#
# To stop it early: delete var/videos/keep-awake.flag. Closing the lid or pressing the power
# button still puts the computer to sleep; this only prevents sleep from idleness.
param([double]$Hours = 10)

$flag = Join-Path $PSScriptRoot "..\..\var\videos\keep-awake.flag"
New-Item -ItemType Directory -Force (Split-Path $flag) | Out-Null
Set-Content -Path $flag -Value ("started " + (Get-Date).ToString("s")) -Encoding utf8

Add-Type -Namespace Win32 -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);'
# ES_CONTINUOUS (0x80000000) + ES_SYSTEM_REQUIRED (0x00000001): no idle sleep while this process lives.
[void][Win32.Power]::SetThreadExecutionState([uint32]2147483649)

$until = (Get-Date).AddHours($Hours)
while ((Get-Date) -lt $until -and (Test-Path $flag)) { Start-Sleep -Seconds 20 }

[void][Win32.Power]::SetThreadExecutionState([uint32]2147483648)
if (Test-Path $flag) { Remove-Item $flag -Confirm:$false }
"keep-awake ended " + (Get-Date).ToString("s")
