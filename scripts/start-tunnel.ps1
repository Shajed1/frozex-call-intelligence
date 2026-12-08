# FROZEX Call Intelligence CRM - Cloudflare Quick Tunnel Starter
# Exclusively proxies to Restricted Local Ingress Proxy on Port 4312

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
Set-Location $ProjectRoot

$BinDir = Join-Path $ProjectRoot "bin"
$PidFile = Join-Path $BinDir "cloudflared.pid"
$LogFile = Join-Path $BinDir "cloudflared.log"
$OutFile = Join-Path $BinDir "cloudflared.out"
$CloudflaredExe = Join-Path $BinDir "cloudflared.exe"

# 1. Check or locate cloudflared
if (-not (Test-Path $CloudflaredExe)) {
    $SysCloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($SysCloudflared) {
        $CloudflaredExe = $SysCloudflared.Source
    } else {
        Write-Host "[Tunnel] cloudflared.exe not found. Downloading standalone binary from Cloudflare..." -ForegroundColor Cyan
        New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
        Invoke-WebRequest -Uri "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe" -OutFile $CloudflaredExe
        Write-Host "[Tunnel] Successfully downloaded cloudflared.exe to $CloudflaredExe" -ForegroundColor Green
    }
}

# 2. Check if a tunnel is already running
if (Test-Path $PidFile) {
    $ExistingPid = Get-Content $PidFile -ErrorAction SilentlyContinue
    if ($ExistingPid -and (Get-Process -Id $ExistingPid -ErrorAction SilentlyContinue)) {
        Write-Host "[Tunnel] A tunnel process (PID: $ExistingPid) is already running." -ForegroundColor Yellow
        if (Test-Path $LogFile) {
            $ExistingUrl = Select-String -Path $LogFile -Pattern "https://(?!api\.)[a-zA-Z0-9-]+\.trycloudflare\.com" | Select-Object -Last 1
            if ($ExistingUrl) {
                Write-Host "[Tunnel] Active Quick Tunnel URL: $($ExistingUrl.Matches[0].Value)" -ForegroundColor Cyan
                Write-Host "[Tunnel] Ingress Endpoint: $($ExistingUrl.Matches[0].Value)/api/v1/integrations/n8n/events" -ForegroundColor Green
            }
        }
        Write-Host "[Tunnel] Run .\scripts\stop-tunnel.ps1 to stop it." -ForegroundColor Yellow
        exit 0
    } else {
        Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
    }
}

# 3. Check if Ingress Proxy (Port 4312) is listening
$ProxyPort = 4312
$ProxyCheck = Test-NetConnection -ComputerName 127.0.0.1 -Port $ProxyPort -WarningAction SilentlyContinue
if (-not $ProxyCheck.TcpTestSucceeded) {
    Write-Host "[Tunnel] WARNING: Restricted Ingress Proxy is not running on port $ProxyPort!" -ForegroundColor Red
    Write-Host "[Tunnel] Start the proxy in another terminal with: npm run proxy" -ForegroundColor Yellow
    Write-Host "[Tunnel] Proceeding to start tunnel, but incoming webhooks will fail until proxy is started." -ForegroundColor DarkYellow
}

# 4. Start cloudflared Quick Tunnel targeting ONLY 127.0.0.1:4312
if (Test-Path $LogFile) { Remove-Item $LogFile -Force -ErrorAction SilentlyContinue }
if (Test-Path $OutFile) { Remove-Item $OutFile -Force -ErrorAction SilentlyContinue }

Write-Host "[Tunnel] Starting Cloudflare Quick Tunnel -> http://127.0.0.1:$ProxyPort..." -ForegroundColor Cyan

# cloudflared logs edge connection and tunnel URL to stderr
$Process = Start-Process -FilePath $CloudflaredExe `
    -ArgumentList "tunnel --edge-ip-version 4 --protocol http2 --url http://127.0.0.1:$ProxyPort --no-autoupdate" `
    -RedirectStandardError $LogFile `
    -RedirectStandardOutput $OutFile `
    -WindowStyle Hidden `
    -PassThru

$Process.Id | Out-File -FilePath $PidFile -Encoding ASCII

# 5. Poll log file to obtain Quick Tunnel URL
$TunnelUrl = $null
$TimeoutSec = 30
$Elapsed = 0

Write-Host "[Tunnel] Waiting for ephemeral Cloudflare tunnel URL (PID: $($Process.Id))..." -NoNewline

while ($Elapsed -lt $TimeoutSec) {
    Start-Sleep -Seconds 1
    $Elapsed++
    Write-Host "." -NoNewline

    if (Test-Path $LogFile) {
        try {
            $LogContent = Get-Content -Path $LogFile -Raw -ErrorAction SilentlyContinue
            if ($LogContent -match "(https://(?!api\.)[a-zA-Z0-9-]+\.trycloudflare\.com)") {
                $TunnelUrl = $Matches[1]
                break
            }
            if ($LogContent -match "failed to request quick Tunnel") {
                Write-Host "`n[Tunnel] ERROR: Cloudflare Quick Tunnel request failed (timeout or network block to api.trycloudflare.com)." -ForegroundColor Red
                Get-Content $LogFile | Select-Object -Last 5 | ForEach-Object { Write-Host "   $_" -ForegroundColor DarkRed }
                Stop-Process -Id $Process.Id -Force -ErrorAction SilentlyContinue
                Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
                exit 1
            }
        } catch {}
    }

    if ($Process.HasExited) {
        Write-Host "`n[Tunnel] ERROR: cloudflared process exited unexpectedly with code $($Process.ExitCode)." -ForegroundColor Red
        if (Test-Path $LogFile) {
            Get-Content $LogFile | Select-Object -Last 10 | ForEach-Object { Write-Host "   $_" -ForegroundColor DarkRed }
        }
        Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
        exit 1
    }
}

Write-Host ""

if ($TunnelUrl) {
    Write-Host "`n=================================================================" -ForegroundColor Green
    Write-Host " FROZEX Call Intelligence CRM - Cloudflare Ingress Tunnel Ready" -ForegroundColor Green
    Write-Host "=================================================================" -ForegroundColor Green
    Write-Host " Tunnel PID:         $($Process.Id)" -ForegroundColor White
    Write-Host " Local Ingress:      http://127.0.0.1:$ProxyPort" -ForegroundColor White
    Write-Host " Public Tunnel:      $TunnelUrl" -ForegroundColor Cyan
    Write-Host " Webhook Endpoint:   $TunnelUrl/api/v1/integrations/n8n/events" -ForegroundColor Yellow
    Write-Host "=================================================================" -ForegroundColor Green
    Write-Host " STRICT SECURITY ENFORCEMENT:" -ForegroundColor DarkYellow
    Write-Host " 1. ONLY POST requests to /api/v1/integrations/n8n/events are permitted." -ForegroundColor DarkYellow
    Write-Host " 2. CRM Dashboard, Auth, MongoDB, transcripts, and recordings are COMPLETELY BLOCKED." -ForegroundColor DarkYellow
    Write-Host " 3. All non-POST methods return HTTP 405; all other paths return HTTP 404." -ForegroundColor DarkYellow
    Write-Host " 4. To stop the tunnel, run: .\scripts\stop-tunnel.ps1" -ForegroundColor Yellow
    Write-Host "=================================================================`n" -ForegroundColor Green
} else {
    Write-Host "[Tunnel] WARNING: Timed out waiting for tunnel URL. Check $LogFile for details." -ForegroundColor Yellow
}
