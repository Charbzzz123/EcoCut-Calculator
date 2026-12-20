param(
  [Parameter(Mandatory)]
  [ValidateSet('Start', 'Stop', 'Status', 'Test', 'Shell')]
  [string]$Action,
  [switch]$RehearseRestore,
  [switch]$BrowserBooking
)

$ErrorActionPreference = 'Stop'
if (($RehearseRestore -or $BrowserBooking) -and $Action -ne 'Test') {
  throw 'RehearseRestore and BrowserBooking are available only with Test.'
}
$install = Join-Path $env:LOCALAPPDATA 'EcoGrand\PostgreSQL17'
$bin = Join-Path $install 'pgsql\bin'
$cluster = Join-Path $install 'dev-cluster'
$data = Join-Path $cluster 'data'
$passwordFile = Join-Path $cluster 'password'
$log = Join-Path $cluster 'postgres.log'
$port = 55432
$user = 'ecogrand_test_admin'
$repo = Split-Path -Parent $PSScriptRoot

function Invoke-Pg([string]$Program, [string[]]$Arguments) {
  & (Join-Path $bin "$Program.exe") @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$Program failed with exit code $LASTEXITCODE."
  }
}

function Test-Running {
  if (!(Test-Path -LiteralPath (Join-Path $data 'PG_VERSION'))) { return $false }
  & (Join-Path $bin 'pg_ctl.exe') status -D $data *> $null
  switch ($LASTEXITCODE) {
    0 { return $true }
    3 { return $false }
    default { throw "Could not determine PostgreSQL status (exit $LASTEXITCODE)." }
  }
}

function Start-LocalPostgres {
  if (!(Test-Path -LiteralPath (Join-Path $data 'PG_VERSION'))) {
    New-Item -ItemType Directory -Force -Path $cluster | Out-Null
    if (!(Test-Path -LiteralPath $passwordFile)) {
      $bytes = New-Object byte[] 32
      $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
      try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
      $password = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
      [IO.File]::WriteAllText($passwordFile, $password + [Environment]::NewLine)
    }
    Invoke-Pg 'initdb' @('-D', $data, '-U', $user, '--auth=scram-sha-256',
      '--encoding=UTF8', '--locale=C', "--pwfile=$passwordFile")
  }

  if (!(Test-Running)) {
    Invoke-Pg 'pg_ctl' @('start', '-D', $data, '-l', $log, '-w',
      '-o', "-p $port -h 127.0.0.1")
  }
}

if (!(Test-Path -LiteralPath (Join-Path $bin 'pg_ctl.exe'))) {
  throw "PostgreSQL 17 binaries are missing from $bin. See docs/runbooks/local-postgres.md."
}

switch ($Action) {
  'Status' {
    if (Test-Running) { Write-Output "EcoGrand PostgreSQL is running on 127.0.0.1:$port." }
    else { Write-Output 'EcoGrand PostgreSQL is stopped.' }
    return
  }
  'Stop' {
    if (Test-Running) { Invoke-Pg 'pg_ctl' @('stop', '-D', $data, '-m', 'fast', '-w') }
    return
  }
}

Start-LocalPostgres
$previousPassword = $env:PGPASSWORD
$previousTestUrl = $env:ECOGRAND_PG_DISPOSABLE_TEST_URL
$previousBrowser = $env:ECOGRAND_PG_BROWSER_BOOKING
$previousRestoreBin = $env:ECOGRAND_PG_RESTORE_TEST_BIN
$connection = @('-h', '127.0.0.1', '-p', "$port", '-U', $user, '-w')
try {
  $env:PGPASSWORD = (Get-Content -LiteralPath $passwordFile -Raw).Trim()
  $actualData = Invoke-Pg 'psql' ($connection + @('-XAt', '-d', 'postgres', '-c', 'SHOW data_directory'))
  if ([IO.Path]::GetFullPath($actualData) -ne [IO.Path]::GetFullPath($data)) {
    throw 'The listener is using a different PostgreSQL data directory.'
  }

  switch ($Action) {
    'Start' { Write-Output "EcoGrand PostgreSQL is ready on 127.0.0.1:$port." }
    'Shell' { Invoke-Pg 'psql' ($connection + @('-X', '-d', 'postgres')) }
    'Test' {
      $env:ECOGRAND_PG_BROWSER_BOOKING = if ($BrowserBooking) { '1' } else { $null }
      if ($BrowserBooking) {
        & npm.cmd --prefix $repo run build -- --configuration postgres-rehearsal
        if ($LASTEXITCODE -ne 0) { throw 'Booking rehearsal build failed.' }
        & npm.cmd --prefix $repo run build -- --configuration hub-rehearsal
        if ($LASTEXITCODE -ne 0) { throw 'Hub rehearsal build failed.' }
      }
      $database = 'ecogrand_test_storage_' + [Guid]::NewGuid().ToString('N')
      Invoke-Pg 'createdb' ($connection + @('--maintenance-db=postgres', $database))
      try {
        $env:ECOGRAND_PG_DISPOSABLE_TEST_URL = "postgresql://" + $user + ':' +
          $env:PGPASSWORD + "@127.0.0.1:$port/$database"
        $env:ECOGRAND_PG_RESTORE_TEST_BIN = if ($RehearseRestore) { $bin } else { $null }
        & npm.cmd --prefix (Join-Path $repo 'server') run test:storage-scripts
        if ($LASTEXITCODE -ne 0) { throw "Storage tests failed with exit code $LASTEXITCODE." }
      } finally {
        Invoke-Pg 'dropdb' ($connection + @('--maintenance-db=postgres', '--if-exists', $database))
      }
    }
  }
} finally {
  $env:ECOGRAND_PG_BROWSER_BOOKING = $previousBrowser
  $env:PGPASSWORD = $previousPassword
  $env:ECOGRAND_PG_DISPOSABLE_TEST_URL = $previousTestUrl
  $env:ECOGRAND_PG_RESTORE_TEST_BIN = $previousRestoreBin
}
