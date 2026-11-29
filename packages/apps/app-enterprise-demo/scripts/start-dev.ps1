# One-click Enterprise Demo development start (Windows).
#
# This machine's `pnpm dev` often hangs Vite when it is started concurrently
# with the Hono server. Vite alone is ready in about a second; under
# `nocobase dev` it may not listen for 120s and the supervisor then tears the
# stack down. This script therefore starts in order:
#   1) stop previous Enterprise Demo processes on Enterprise Demo ports only
#   2) clear shell env that would override this app's .env / config.yml
#   3) import this app's .env
#   4) start Vite and wait until /main/ answers
#   5) start the application server and wait until healthz answers
#   6) start the public entry proxy 13020 -> backend
#
# Ports stay off Meeting (13000/14001/5173) and Identity Center (13010/14010/5180).
# Usage:
#   packages/apps/app-enterprise-demo/start-dev.cmd
#   pnpm dev:one

$ErrorActionPreference = 'Stop'

$AppRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $AppRoot

$VitePort = 5190
$BackendPort = 14020
$PublicPort = 13020
$BasePath = 'main'
$ViteUrl = "http://127.0.0.1:$VitePort/$BasePath/"
$HealthUrl = "http://127.0.0.1:$BackendPort/$BasePath/api/healthz"
$PublicUrl = "http://127.0.0.1:$PublicPort/$BasePath/"

Write-Host "[enterprise-demo] app root: $AppRoot"

function Stop-EnterpriseDemoDevProcesses {
  $patterns = @(
    'packages\\apps\\app-enterprise-demo',
    'packages/apps/app-enterprise-demo',
    'nb-enterprise-demo-proxy'
  )
  $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $cmd = $_.CommandLine
      if (-not $cmd) { return $false }
      foreach ($pattern in $patterns) {
        if ($cmd -match $pattern) { return $true }
      }
      return $false
    }

  foreach ($proc in $procs) {
    Write-Host "[enterprise-demo] stopping pid $($proc.ProcessId)"
    cmd /c "taskkill /PID $($proc.ProcessId) /T /F >NUL 2>&1"
    $global:LASTEXITCODE = 0
  }

  foreach ($port in @($PublicPort, $BackendPort, $VitePort)) {
    Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
      Where-Object { $_.LocalPort -eq $port } |
      ForEach-Object {
        $owner = $_.OwningProcess
        $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$owner" -ErrorAction SilentlyContinue).CommandLine
        if ($cmd -and ($cmd -match 'packages\\apps\\app-enterprise-demo|packages/apps/app-enterprise-demo|nb-enterprise-demo-proxy|vite\\bin\\vite\.js')) {
          Write-Host "[enterprise-demo] freeing port $port (pid $owner)"
          cmd /c "taskkill /PID $owner /T /F >NUL 2>&1"
          $global:LASTEXITCODE = 0
        }
      }
  }

  Start-Sleep -Seconds 2
}

function Clear-EnvOverrides {
  # process.env wins over .env when the parent shell (e.g. Cursor Agent) set these.
  $keys = @(
    'DB_DIALECT',
    'DB_STORAGE',
    'DB_HOST',
    'DB_PORT',
    'DB_DATABASE',
    'DB_USER',
    'DB_USERNAME',
    'DB_PASSWORD',
    'DB_SSL',
    'DB_FILENAME',
    'PROXY_TARGET_URL',
    'DEBUG'
  )
  foreach ($key in $keys) {
    if (Test-Path "Env:$key") {
      Write-Host "[enterprise-demo] clearing Env:$key"
      Remove-Item "Env:$key"
    }
  }
}

function Import-AppEnv {
  $envFile = Join-Path $AppRoot '.env'
  if (-not (Test-Path $envFile)) {
    Write-Host "[enterprise-demo] no .env at $envFile (config.yml still applies)"
    return
  }
  Write-Host "[enterprise-demo] importing $envFile"
  foreach ($line in Get-Content -Path $envFile) {
    $trimmed = $line.Trim()
    if ($trimmed.Length -eq 0 -or $trimmed.StartsWith('#')) { continue }
    $eq = $trimmed.IndexOf('=')
    if ($eq -lt 1) { continue }
    $name = $trimmed.Substring(0, $eq).Trim()
    $value = $trimmed.Substring($eq + 1).Trim()
    if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    Set-Item -Path "Env:$name" -Value $value
  }
}

function Wait-HttpOk {
  param(
    [Parameter(Mandatory = $true)][string]$Url,
    [Parameter(Mandatory = $true)][string]$Label,
    [int]$TimeoutSec = 60
  )
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  do {
    try {
      $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
      if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500) {
        Write-Host "[enterprise-demo] $Label ready ($Url)"
        return
      }
    } catch {
      # keep waiting
    }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $deadline)
  throw "[enterprise-demo] $Label did not become ready at $Url within ${TimeoutSec}s"
}

function Start-HiddenNode {
  param(
    [Parameter(Mandatory = $true)][string[]]$ArgumentList,
    [Parameter(Mandatory = $true)][string]$Name
  )
  $proc = Start-Process -FilePath 'node' -ArgumentList $ArgumentList -WorkingDirectory $AppRoot -WindowStyle Hidden -PassThru
  Write-Host "[enterprise-demo] started $Name pid $($proc.Id)"
  return $proc
}

Stop-EnterpriseDemoDevProcesses
Clear-EnvOverrides
Import-AppEnv

$env:APP_BASE_PATH = $BasePath
$env:APP_VITE_DEV_HOST = '0.0.0.0'
$env:APP_VITE_DEV_PORT = "$VitePort"
$env:APP_VITE_DEV_URL = "http://127.0.0.1:$VitePort"
$env:APP_SERVER_HOST = '127.0.0.1'
$env:APP_SERVER_PORT = "$BackendPort"
$env:APP_SERVER_START_LOG = 'false'
$env:NOCOBASE_COLLECTIONS_REFRESH = $AppRoot

if (-not (Test-Path (Join-Path $AppRoot 'config.yml')) -and -not $env:DB_DIALECT) {
  throw "[enterprise-demo] copy config.example.yml to config.yml and point database.main at PostgreSQL database nocobase_enterprise_demo before starting. Refusing to fall through to the sqlite code default."
}

$viteJs = Join-Path $AppRoot 'node_modules\vite\bin\vite.js'
$tsxCli = Join-Path $AppRoot 'node_modules\tsx\dist\cli.mjs'
if (-not (Test-Path $viteJs)) { throw "[enterprise-demo] missing $viteJs" }
if (-not (Test-Path $tsxCli)) { throw "[enterprise-demo] missing $tsxCli" }

Write-Host "[enterprise-demo] 1/3 starting Vite on $VitePort"
Start-HiddenNode -Name 'vite' -ArgumentList @(
  $viteJs,
  '--host', '0.0.0.0',
  '--port', "$VitePort",
  '--strictPort'
) | Out-Null
Wait-HttpOk -Url $ViteUrl -Label 'Vite' -TimeoutSec 60

Write-Host "[enterprise-demo] 2/3 starting application server on $BackendPort"
Start-HiddenNode -Name 'server' -ArgumentList @(
  $tsxCli,
  'watch',
  '--tsconfig', 'tsconfig.server.json',
  '--clear-screen=false',
  '--exclude', 'D:/**/node_modules/**',
  'server/standalone.ts'
) | Out-Null
Wait-HttpOk -Url $HealthUrl -Label 'Application HTTP' -TimeoutSec 90

Write-Host "[enterprise-demo] 3/3 starting public proxy $PublicPort -> $BackendPort"
$proxyPath = Join-Path $env:TEMP 'nb-enterprise-demo-proxy-13020.mjs'
@"
import net from 'node:net';
const port = $PublicPort;
const targetPort = $BackendPort;
const server = net.createServer((client) => {
  client.pause();
  const timeout = setTimeout(() => client.destroy(), 30000);
  const connect = () => {
    if (client.destroyed) return;
    const socket = net.connect({ host: '127.0.0.1', port: targetPort });
    let connected = false;
    socket.once('connect', () => {
      if (client.destroyed) return socket.destroy();
      connected = true;
      clearTimeout(timeout);
      client.resume();
      client.pipe(socket);
      socket.pipe(client);
    });
    socket.once('error', (error) => {
      socket.destroy();
      if (!connected && error.code === 'ECONNREFUSED' && !client.destroyed) {
        setTimeout(connect, 50);
      } else {
        client.destroy();
      }
    });
  };
  client.on('error', () => client.destroy());
  client.once('close', () => clearTimeout(timeout));
  connect();
});
server.on('error', (error) => {
  console.error('proxy-error', error.code || error.message);
  process.exit(1);
});
server.listen(port, '0.0.0.0', () => {
  console.log('proxy-ready ' + port + ' -> ' + targetPort);
});
"@ | Set-Content -Path $proxyPath -Encoding utf8
Start-HiddenNode -Name 'proxy' -ArgumentList @($proxyPath) | Out-Null
Wait-HttpOk -Url "${PublicUrl}api/healthz" -Label 'Public entry' -TimeoutSec 20

Write-Host ''
Write-Host "[enterprise-demo] ready"
Write-Host "[enterprise-demo] Local:     $PublicUrl"
Write-Host "[enterprise-demo] Vite:      $ViteUrl"
Write-Host "[enterprise-demo] Backend:   $HealthUrl"
Write-Host ''
Write-Host '[enterprise-demo] processes are running in the background. Close them with start-dev.cmd again (it stops first) or taskkill the Enterprise Demo node processes.'
