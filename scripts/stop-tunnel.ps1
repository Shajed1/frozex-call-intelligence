# FROZEX Call Intelligence CRM - Cloudflare Quick Tunnel Stopper

$ErrorActionPreference = "SilentlyContinue"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
Set-Location $ProjectRoot

$BinDir = Join-Path $ProjectRoot "bin"
$PidFile = Join-Path $BinDir "cloudflared.pid"

$Stopped = $false

if (Test-Path $PidFile) {
    $RawPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Out-String).Trim()
    if ($RawPid -match "^\d+$") {
        $PidNum = [int]$RawPid
        $Proc = Get-Process -Id $PidNum -ErrorAction SilentlyContinue
        if ($Proc) {
            Write-Host "[Tunnel] Terminating cloudflared process (PID: $PidNum)..." -ForegroundColor Yellow
            Stop-Process -Id $PidNum -Force -ErrorAction SilentlyContinue
            $Stopped = $true
        }
    }
    Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}

# Also ensure any lingering cloudflared processes running local tunnel are stopped
$Lingering = Get-Process cloudflared -ErrorAction SilentlyContinue
if ($Lingering) {
    foreach ($p in $Lingering) {
        Write-Host "[Tunnel] Stopping lingering cloudflared process (PID: $($p.Id))..." -ForegroundColor Yellow
        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        $Stopped = $true
    }
}

if ($Stopped) {
    Write-Host "[Tunnel] Cloudflare ingress tunnel has been cleanly stopped." -ForegroundColor Green
} else {
    Write-Host "[Tunnel] No active Cloudflare tunnel was found running." -ForegroundColor Cyan
}
