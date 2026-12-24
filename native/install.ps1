$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$dir = Join-Path $env:LOCALAPPDATA Tingmu
$key = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.tingmu.speakers'
$manifest = Join-Path $dir 'com.tingmu.speakers.json'
if ((Test-Path $key) -and (Get-Item $key).GetValue('') -ne $manifest) { throw 'Another host is registered.' }
if ((Get-Item "$root\extension\diar\nemotron.onnx").Length -lt 300MB) { throw 'Fetch the ONNX weights with git lfs pull first.' }
New-Item -ItemType Directory -Force "$dir\extension\diar","$dir\npu-lab" | Out-Null
$python = "$dir\runtime\Scripts\python.exe"
if (!(Test-Path $python)) {
    uv venv --python 3.12 "$dir\runtime"
    if ($LASTEXITCODE) { throw 'Python setup failed' }
}
uv pip install --python $python openvino==2026.5.1 scipy==1.18.1 numpy==2.5.5 setuptools
if ($LASTEXITCODE) { throw 'Dependency installation failed' }
Copy-Item "$root\extension\diar\nemotron.onnx","$root\extension\diar\front.f32" "$dir\extension\diar" -Force
Copy-Item "$root\npu-lab\stream.py","$root\npu-lab\bench.py","$PSScriptRoot\host.py" "$dir\npu-lab" -Force
$exe = "$dir\TingmuHost.exe"
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe "/out:$exe" "$PSScriptRoot\Launcher.cs"
if ($LASTEXITCODE) { throw 'Launcher compilation failed' }
$json = @{name='com.tingmu.speakers'; description='Tingmu OpenVINO'; path=$exe; type='stdio';
    allowed_origins=@('chrome-extension://bdfbgnigmmlehkmcjblcpghgfgnidlon/')} | ConvertTo-Json
[IO.File]::WriteAllText($manifest,$json)
New-Item -Path $key -Force | Out-Null
Set-Item -Path $key -Value $manifest
Write-Output "Registered $manifest"
