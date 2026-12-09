# Installs, starts or removes the TEST build of the Store package (npm run store:test) on this PC, to
# try the Store copy before uploading. Windows installs only signed packages, so the test build is
# signed with a test certificate made on this PC. "install" asks Windows to trust that certificate
# (Windows shows an admin prompt); "uninstall" removes the package AND the certificate again.
#
#   powershell -ExecutionPolicy Bypass -File packaging/store/test-install.ps1 install
#   powershell -ExecutionPolicy Bypass -File packaging/store/test-install.ps1 start
#   powershell -ExecutionPolicy Bypass -File packaging/store/test-install.ps1 uninstall
#
# Quit the installed (non-Store) Battery Hub first: two copies would fight over the devices.
param([Parameter(Mandatory = $true)][ValidateSet('install', 'start', 'uninstall')][string]$Action)
$ErrorActionPreference = 'Stop'

$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$cer = Join-Path $root 'dist\store\test-cert\battery-hub-test.cer'
$identity = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'identity.js')
$name = [regex]::Match($identity, "identityName:\s*'([^']+)'").Groups[1].Value
$trusted = 'Cert:\LocalMachine\TrustedPeople'

# Runs one command as admin (Windows shows its prompt) and waits for it.
function Invoke-Admin([string]$command) {
  $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden `
    -ArgumentList @('-NoProfile', '-NonInteractive', '-Command', $command)
  if ($p.ExitCode -ne 0) { throw "The admin step failed (exit $($p.ExitCode))." }
}

function Get-CertPath { Join-Path $trusted (New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 $cer).Thumbprint }

switch ($Action) {
  'install' {
    $msix = Get-ChildItem (Join-Path $root 'dist\store') -Filter 'Battery-Hub-Store-*-TEST.msix' | Sort-Object LastWriteTime | Select-Object -Last 1
    if (-not $msix -or -not (Test-Path $cer)) { throw 'No test package in dist\store. Run: npm run store:test' }
    if (-not (Test-Path (Get-CertPath))) {
      Write-Host 'Trusting the test certificate on this PC (Windows asks for admin rights)...'
      Invoke-Admin "Import-Certificate -FilePath '$cer' -CertStoreLocation '$trusted' | Out-Null"
    }
    Write-Host "Installing $($msix.Name)..."
    Add-AppxPackage -Path $msix.FullName -ForceApplicationShutdown
    Write-Host "Installed $((Get-AppxPackage -Name $name).PackageFullName)"
  }
  'start' {
    $pkg = Get-AppxPackage -Name $name
    if (-not $pkg) { throw "$name is not installed" }
    Start-Process explorer.exe "shell:AppsFolder\$($pkg.PackageFamilyName)!BatteryHub"
  }
  'uninstall' {
    $pkg = Get-AppxPackage -Name $name
    if ($pkg) {
      Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($pkg.InstallLocation) } | Stop-Process -Force
      Remove-AppxPackage -Package $pkg.PackageFullName
      Write-Host "Removed $($pkg.PackageFullName)"
    } else { Write-Host "$name was not installed" }
    if ((Test-Path $cer) -and (Test-Path (Get-CertPath))) {
      Write-Host 'Removing the test certificate (Windows asks for admin rights)...'
      Invoke-Admin "Remove-Item -Path '$(Get-CertPath)'"
    }
    Write-Host 'Done.'
  }
}
