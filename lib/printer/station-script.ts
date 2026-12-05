import "server-only";

/**
 * Script "trạm in" chạy trên máy tính Windows ở quán (PowerShell 5.1 có sẵn, không cần cài gì thêm).
 * - Cài: dán lệnh ở trang Cài đặt máy in vào PowerShell → tải script về %LOCALAPPDATA%\BoMyDen, lưu mã trạm,
 *   tự chạy ẩn khi bật máy (thư mục Startup), chạy ngay.
 * - Chạy: hỏi máy chủ mỗi 2 giây, lấy lệnh in (ESC/POS dạng base64) và gửi thẳng tới IP:cổng của máy in (TCP 9100),
 *   kiểm tra kết nối máy in mỗi 60 giây và báo về để trang Cài đặt hiện trạng thái.
 * - Gỡ: $uninstall = 1 rồi chạy lại lệnh tải.
 * Chỉ dùng ký tự ASCII (PowerShell 5.1 đọc file .ps1 không BOM theo bảng mã ANSI). Không dùng dấu ` trong script.
 * Lỗi gửi về dạng "mã|chi tiết" — app dịch sang tiếng Việt (lib/printer/station.ts).
 */
const SCRIPT = String.raw`# Bo My Den - Tram in cho may in nhiet LAN (Xprinter, Gprinter... cong 9100)
# Cai dat / go bo: xem trang Cai dat > May in trong app.

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$BmdUrl = '__SUPABASE_URL__'
$BmdKey = '__API_KEY__'
$BmdScriptUrl = '__SCRIPT_URL__'
$BmdVersion = '1'
$BmdDir = Join-Path $env:LOCALAPPDATA 'BoMyDen'
$BmdScript = Join-Path $BmdDir 'print-station.ps1'
$BmdConfig = Join-Path $BmdDir 'config.json'
$BmdLog = Join-Path $BmdDir 'print-station.log'
$BmdStartup = Join-Path ([Environment]::GetFolderPath('Startup')) 'BoMyDen-TramIn.vbs'

function Write-BmdLog([string]$m) {
  try {
    if ((Test-Path $BmdLog) -and (Get-Item $BmdLog).Length -gt 512KB) {
      $keep = Get-Content $BmdLog -Tail 300
      Set-Content -Path $BmdLog -Value $keep -Encoding UTF8
    }
    Add-Content -Path $BmdLog -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m) -Encoding UTF8
  } catch {}
}

function Invoke-BmdRpc([string]$name, $body) {
  $json = $body | ConvertTo-Json -Compress -Depth 5
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  return Invoke-RestMethod -Method Post -Uri ($BmdUrl + '/rest/v1/rpc/' + $name) -Headers @{ apikey = $BmdKey } -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 30
}

function Get-BmdHttpError($e) {
  $msg = $e.Exception.Message
  try {
    $code = [int]$e.Exception.Response.StatusCode
    if ($code -eq 401 -or $code -eq 403) { return 'token' }
  } catch {}
  try {
    if ($e.ErrorDetails -and $e.ErrorDetails.Message) {
      $d = $e.ErrorDetails.Message | ConvertFrom-Json
      if ($d.code -eq '42501') { return 'token' }
      if ($d.message) { $msg = $d.message }
    }
  } catch {}
  return $msg
}

function Connect-BmdPrinter([string]$h, [int]$p) {
  $c = New-Object Net.Sockets.TcpClient
  $ar = $c.BeginConnect($h, $p, $null, $null)
  if (-not $ar.AsyncWaitHandle.WaitOne(4000)) {
    $c.Close()
    throw ('connect|timeout')
  }
  try { $c.EndConnect($ar) } catch {
    $c.Close()
    $inner = $_.Exception
    while ($inner.InnerException) { $inner = $inner.InnerException }
    throw ('connect|' + $inner.Message)
  }
  $c.NoDelay = $true
  return $c
}

# DLE EOT 4: trang thai giay. Tra ve 'paper_out' khi het giay, $null neu binh thuong / may khong tra loi.
function Get-BmdPaper($c) {
  try {
    $s = $c.GetStream()
    $s.ReadTimeout = 1500
    $s.Write([byte[]](0x10, 0x04, 0x04), 0, 3)
    $s.Flush()
    $buf = New-Object byte[] 1
    $n = $s.Read($buf, 0, 1)
    if ($n -eq 1) {
      $b = [int]$buf[0]
      if ((($b -band 0x93) -eq 0x12) -and (($b -band 0x60) -eq 0x60)) { return 'paper_out' }
    }
  } catch {}
  return $null
}

function Test-BmdPrinter([string]$h, [int]$p) {
  try {
    $c = Connect-BmdPrinter $h $p
    $paper = Get-BmdPaper $c
    $c.Close()
    if ($paper) { return @{ ok = $false; error = ($paper + '|') } }
    return @{ ok = $true; error = $null }
  } catch {
    $m = [string]$_.Exception.Message
    if ($m -notlike '*|*') { $m = 'connect|' + $m }
    return @{ ok = $false; error = $m }
  }
}

function Send-BmdJob([string]$h, [int]$p, [string]$payload) {
  try {
    $bytes = [Convert]::FromBase64String($payload)
    $c = Connect-BmdPrinter $h $p
    $paper = Get-BmdPaper $c
    if ($paper) {
      $c.Close()
      return @{ ok = $false; error = ($paper + '|') }
    }
    try {
      $s = $c.GetStream()
      $s.WriteTimeout = 20000
      $off = 0
      while ($off -lt $bytes.Length) {
        $len = [Math]::Min(4096, $bytes.Length - $off)
        $s.Write($bytes, $off, $len)
        $off += $len
      }
      $s.Flush()
      Start-Sleep -Milliseconds 300
      try { $c.Client.Shutdown([Net.Sockets.SocketShutdown]::Send) } catch {}
      Start-Sleep -Milliseconds 200
    } catch {
      $inner = $_.Exception
      while ($inner.InnerException) { $inner = $inner.InnerException }
      $c.Close()
      return @{ ok = $false; error = ('send|' + $inner.Message) }
    }
    $c.Close()
    return @{ ok = $true; error = $null }
  } catch {
    $m = [string]$_.Exception.Message
    if ($m -notlike '*|*') { $m = 'connect|' + $m }
    return @{ ok = $false; error = $m }
  }
}

function Stop-BmdOld {
  try {
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
      Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($BmdScript) } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  } catch {}
}

function Start-BmdLoop {
  $mutex = New-Object Threading.Mutex($false, 'Local\BoMyDenPrintStation')
  if (-not $mutex.WaitOne(0)) { Write-BmdLog 'Tram in da dang chay - thoat.'; return }
  Write-BmdLog ('Bat dau tram in v' + $BmdVersion)
  $agent = $env:COMPUTERNAME + ' / PowerShell ' + $PSVersionTable.PSVersion.ToString() + ' / v' + $BmdVersion
  $sentAgent = $false
  $ph = $null
  $pp = 9100
  $lastCheck = [datetime]::MinValue
  $lastErr = ''
  while ($true) {
    $wait = 2000
    try {
      $cfg = Get-Content $BmdConfig -Raw | ConvertFrom-Json
      $body = @{ p_token = $cfg.token }
      if (-not $sentAgent) { $body.p_agent = $agent }
      if ($ph -and ((Get-Date) - $lastCheck).TotalSeconds -ge 60) {
        $t = Test-BmdPrinter $ph $pp
        $body.p_printer_ok = $t.ok
        $body.p_printer_error = $t.error
        $lastCheck = Get-Date
        if (-not $t.ok -and $t.error -ne $lastErr) { Write-BmdLog ('May in loi: ' + $t.error) }
        if ($t.ok) { $lastErr = '' } else { $lastErr = $t.error }
      }
      $r = Invoke-BmdRpc 'print_station_poll' $body
      $sentAgent = $true
      $ph = [string]$r.host
      $pp = [int]$r.port
      if ($r.job) {
        $res = Send-BmdJob $ph $pp ([string]$r.job.payload)
        Write-BmdLog ('In "' + $r.job.label + '": ' + $(if ($res.ok) { 'OK' } else { $res.error }))
        Invoke-BmdRpc 'print_station_report' @{ p_token = $cfg.token; p_job_id = $r.job.id; p_ok = $res.ok; p_error = $res.error } | Out-Null
        $lastCheck = Get-Date
        $wait = 100
      }
    } catch {
      $err = Get-BmdHttpError $_
      if ($err -eq 'token') {
        Write-BmdLog 'Ma tram in khong dung hoac da bi doi - cai lai tram in tu trang Cai dat may in.'
        $wait = 60000
      } else {
        if ($err -ne $lastErr) { Write-BmdLog ('Loi: ' + $err) }
        $lastErr = $err
        $wait = 5000
      }
    }
    Start-Sleep -Milliseconds $wait
  }
}

function Install-BmdStation([string]$token) {
  try {
    if (-not $token -or $token -notmatch '^bmdps_[0-9a-f]{64}$') {
      Write-Host 'Ma tram in khong hop le. Hay copy lai NGUYEN lenh trong trang Cai dat may in.' -ForegroundColor Red
      return
    }
    New-Item -ItemType Directory -Force -Path $BmdDir | Out-Null
    Write-Host 'Dang tai tram in...'
    Invoke-WebRequest -Uri $BmdScriptUrl -UseBasicParsing -OutFile $BmdScript
    Set-Content -Path $BmdConfig -Value (@{ token = $token } | ConvertTo-Json) -Encoding ASCII
    Write-Host 'Dang kiem tra ma tram in...'
    try { $r = Invoke-BmdRpc 'print_station_poll' @{ p_token = $token } } catch {
      $err = Get-BmdHttpError $_
      if ($err -eq 'token') { Write-Host 'Ma tram in khong dung hoac da bi doi. Tao ma moi trong trang Cai dat may in.' -ForegroundColor Red }
      else { Write-Host ('Khong ket noi duoc may chu: ' + $err) -ForegroundColor Red }
      return
    }
    Write-Host ('Tram in: ' + $r.station + '  ->  may in ' + $r.host + ':' + $r.port)
    $t = Test-BmdPrinter ([string]$r.host) ([int]$r.port)
    if ($t.ok) { Write-Host 'Ket noi may in: OK' -ForegroundColor Green }
    else {
      Write-Host ('Chua ket noi duoc may in ' + $r.host + ':' + $r.port + ' (' + $t.error + ')') -ForegroundColor Yellow
      Write-Host 'Kiem tra: may in da bat, cung mang voi may tinh nay, dung dia chi IP. Tram in van duoc cai va se tu thu lai.' -ForegroundColor Yellow
    }
    Stop-BmdOld
    $vbs = 'CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""' + $BmdScript + '"" run", 0, False'
    Set-Content -Path $BmdStartup -Value $vbs -Encoding Unicode
    Start-Process -FilePath 'wscript.exe' -ArgumentList ('"' + $BmdStartup + '"')
    Write-Host ''
    Write-Host 'DA CAI XONG TRAM IN.' -ForegroundColor Green
    Write-Host 'Tram in chay an va tu bat cung Windows. Giu may tinh nay luon bat khi can in.'
    Write-Host 'Quay lai app, bam "In thu" de kiem tra. Nhat ky: ' $BmdLog
  } catch {
    Write-Host ('Cai dat loi: ' + $_.Exception.Message) -ForegroundColor Red
  }
}

function Uninstall-BmdStation {
  Stop-BmdOld
  Remove-Item -Path $BmdStartup -Force -ErrorAction SilentlyContinue
  Remove-Item -Path $BmdDir -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host 'Da go tram in khoi may tinh nay.' -ForegroundColor Green
}

if ($args -contains 'run') { Start-BmdLoop }
elseif ($uninstall) { Uninstall-BmdStation }
else { Install-BmdStation $t }
`;

export function stationScript(opts: { supabaseUrl: string; apiKey: string; scriptUrl: string }): string {
  const q = (v: string) => v.replace(/'/g, "''");
  return SCRIPT.replace("__SUPABASE_URL__", q(opts.supabaseUrl))
    .replace("__API_KEY__", q(opts.apiKey))
    .replace("__SCRIPT_URL__", q(opts.scriptUrl))
    .replace(/\r?\n/g, "\r\n");
}
