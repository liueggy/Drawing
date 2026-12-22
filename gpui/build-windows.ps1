param([string]$InstallDir,[string]$Toolchain='1.100.1',[switch]$VerifyGpu)
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$vswhere=Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Microsoft Visual Studio\Installer\vswhere.exe'
if (!(Test-Path -LiteralPath $vswhere -PathType Leaf)) {throw 'Install Visual Studio C++ Build Tools and the Windows SDK first.'}
$vs=& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) {throw 'Visual Studio C++ Build Tools are unavailable.'}
$vcvars=Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat'
if ($Toolchain -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') {throw 'Use a pinned numeric Rust release.'}
$previousProfile=$env:DRAWING_GPUI_PROFILE
$env:DRAWING_GPUI_PROFILE=Join-Path ([IO.Path]::GetTempPath()) ('drawing-test-'+[guid]::NewGuid().ToString('N'))
Push-Location $repo
try {
    & npm.cmd ci --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) {throw 'npm ci failed.'}
    & node.exe native/build-worker.mjs
    if ($LASTEXITCODE -ne 0) {throw 'The CAD worker build failed.'}
    $nodePath=(Get-Command node.exe).Source
    Copy-Item -LiteralPath $nodePath -Destination 'dist\native\node.exe'
    $nodeLicense=Join-Path (Split-Path -Parent $nodePath) 'LICENSE'
    if (Test-Path -LiteralPath $nodeLicense -PathType Leaf) {
        Copy-Item -LiteralPath $nodeLicense -Destination 'dist\native\Node-LICENSE.txt'
    } else {
        $nodeVersion=(& node.exe --version).Trim()
        if ($nodeVersion -notmatch '^v[0-9]+\.[0-9]+\.[0-9]+$') { throw 'Unrecognized Node version.' }
        Invoke-WebRequest -Uri "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE" -OutFile 'dist\native\Node-LICENSE.txt'
    }
    $line='call "'+$vcvars+'" && cargo +'+$Toolchain+' build --release --locked --manifest-path gpui\Cargo.toml'
    & cmd.exe /d /c $line
    if ($LASTEXITCODE -ne 0) {throw 'GPUI build failed.'}
    $exe=Join-Path $PSScriptRoot 'target\release\drawing-gpui.exe'
    & node.exe scripts/brand-gpui-windows.mjs $exe
    if ($LASTEXITCODE -ne 0) {throw 'Windows application icon embedding failed.'}
    $test=Start-Process -FilePath $exe -ArgumentList '--self-test' -WindowStyle Hidden -PassThru -Wait
    if ($test.ExitCode -ne 0) {throw 'The GPUI adapter failed CAD self-test.'}
    $test=Start-Process -FilePath $exe -ArgumentList '--production-self-test' -WindowStyle Hidden -PassThru -Wait
    if ($test.ExitCode -ne 0) {throw 'The production profile and document save checks failed.'}
    if ($InstallDir) {
        $install=[IO.Path]::GetFullPath($InstallDir)
        if (Test-Path -LiteralPath $install) {throw "Install directory already exists: $install"}
        $stage=Join-Path (Split-Path -Parent $install) ('.drawing-gpui-stage-'+[guid]::NewGuid().ToString('N'))
        $runtime=Join-Path $stage 'runtime'
        New-Item -ItemType Directory -Path $runtime | Out-Null
        Copy-Item -LiteralPath $exe -Destination (Join-Path $stage 'Drawing.exe')
        foreach ($name in @('node.exe','worker.cjs','replicad_single.cjs','replicad_single.js','replicad_single.wasm','prompt.txt','package.json','OCCT-NOTICES.txt','Node-LICENSE.txt')) {
            Copy-Item -LiteralPath (Join-Path 'dist\native' $name) -Destination $runtime
        }
        Copy-Item -LiteralPath (Join-Path $repo 'THIRD_PARTY.txt') -Destination $stage
        $vendor=Join-Path $PSScriptRoot 'vendor\solidcraft'
        $licenses=Join-Path $stage 'licenses\SolidCraft'
        New-Item -ItemType Directory -Path (Join-Path $licenses 'solidcore') -Force | Out-Null
        foreach ($name in @('LICENSE-MIT','LICENSE-APACHE','NOTICE','ATTRIBUTION.md','UPSTREAM.md','THIRD-PARTY-LICENSES.txt')) {
            Copy-Item -LiteralPath (Join-Path $vendor $name) -Destination $licenses
        }
        foreach ($name in @('LICENSE','NOTICE','ATTRIBUTION.md')) {
            Copy-Item -LiteralPath (Join-Path (Join-Path $vendor 'solidcore') $name) -Destination (Join-Path $licenses 'solidcore')
        }
        $test=Start-Process -FilePath (Join-Path $stage 'Drawing.exe') -ArgumentList '--self-test' -WindowStyle Hidden -PassThru -Wait
        if ($test.ExitCode -ne 0) {throw "Staged runtime failed self-test: $stage"}
        if ($VerifyGpu) {
            $test=Start-Process -FilePath (Join-Path $stage 'Drawing.exe') -ArgumentList '--gpu-self-test' -WindowStyle Hidden -PassThru -Wait
            if ($test.ExitCode -ne 0) {throw "Staged runtime failed hardware GPU self-test: $stage"}
        }
        if (Test-Path -LiteralPath $install) {throw "Install directory already exists: $install"}
        # Source and destination are fully qualified sibling directories.
        [IO.Directory]::Move($stage,$install)
        Write-Output "Installed: $install\Drawing.exe"
    }
} finally { Pop-Location; $env:DRAWING_GPUI_PROFILE=$previousProfile }
