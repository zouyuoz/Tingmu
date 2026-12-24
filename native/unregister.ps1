$ErrorActionPreference = 'Stop'
$key = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.tingmu.speakers'
$manifest = Join-Path $env:LOCALAPPDATA 'Tingmu\com.tingmu.speakers.json'
if ((Test-Path $key) -and (Get-Item $key).GetValue('') -eq $manifest) {
    Remove-Item -LiteralPath $key
    Write-Output 'Unregistered Tingmu. Installed files remain in %LOCALAPPDATA%\Tingmu.'
}
