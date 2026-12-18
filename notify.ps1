param([string]$Config = '', [string]$Kind = 'completed', [string]$Title = '', [string]$Body = '')
$ErrorActionPreference = 'Stop'
$script:dbg = $false
function Log-Dbg([string]$m) { if ($script:dbg) { try { Add-Content -LiteralPath "$env:TEMP\dsh-notify-debug.txt" -Value ("{0:HH:mm:ss.fff} {1}" -f (Get-Date), $m) -Encoding UTF8 } catch {} } }
if ($env:DSH_NOTIFY_DEBUG -eq '1') { $script:dbg = $true; Remove-Item "$env:TEMP\dsh-notify-debug.txt" -ErrorAction SilentlyContinue }
elseif (Test-Path -LiteralPath "$env:TEMP\dsh-notify-debug.on") { $script:dbg = $true }
function Get-WndRect([IntPtr]$h) { $r = New-Object -TypeName 'DshNotifyLayer+RECT'; if ([DshNotifyLayer]::GetWindowRect($h, [ref]$r)) { return "($($r.Left),$($r.Top))-($($r.Right),$($r.Bottom))" } else { return 'n/a' } }
function Fail-Notify([string]$reason) { try { [Console]::Error.WriteLine("dsh-notify: " + ([regex]::Replace($reason, '[^\x20-\x7E]', '?'))) } catch {}; exit 1 }
trap { Fail-Notify ("runtime error: " + $_.Exception.Message); break }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# ---- Do-not-disturb detection: compiled before the main card layer so it exits fast (exit 3 = defer) ----
if (-not ('DshNotifyDnd' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DshNotifyDnd {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMon, ref MONITORINFO mi);
    [DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int pqns);
    public enum Qns { QUNS_NOT_PRESENT = 1, QUNS_BUSY = 2, QUNS_RUNNING_D3D_FULL_SCREEN = 3, QUNS_PRESENTATION_MODE = 4, QUNS_ACCEPTS_NOTIFICATIONS = 5, QUNS_QUIET_TIME = 6, QUNS_APP = 7 }
    // Returns: 0 = clear to show, 3 = defer (lock screen / fullscreen / presentation / DND).
    public static int Check() {
        IntPtr fg = GetForegroundWindow();
        if (fg == IntPtr.Zero) return 3;
        int qns = 0;
        try { if (SHQueryUserNotificationState(out qns) == 0 && qns != 5) return 3; } catch { }
        IntPtr mon = MonitorFromWindow(fg, 2);
        if (mon == IntPtr.Zero) return 0;
        MONITORINFO mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfo(mon, ref mi)) return 0;
        RECT wr; if (!GetWindowRect(fg, out wr)) return 0;
        int style = GetWindowLong(fg, -16); // GWL_STYLE
        bool caption = (style & unchecked((int)0x00C00000)) != 0; // WS_CAPTION
        bool covers = Math.Abs(wr.Left - mi.rcMonitor.Left) <= 2 && Math.Abs(wr.Top - mi.rcMonitor.Top) <= 2 &&
                      Math.Abs(wr.Right - mi.rcMonitor.Right) <= 2 && Math.Abs(wr.Bottom - mi.rcMonitor.Bottom) <= 2;
        if (covers && !caption) return 3;
        return 0;
    }
}
'@
}

if (-not ('DshNotifyLayer' -as [type])) {
Add-Type -ReferencedAssemblies System.Windows.Forms.dll -TypeDefinition @'
using System;
using System.Windows.Forms;
using System.Runtime.InteropServices;
public static class DshNotifyLayer {
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int cx; public int cy; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)] public struct BLENDFUNCTION { public byte BlendOp; public byte BlendFlags; public byte SourceConstantAlpha; public byte AlphaFormat; }
    [DllImport("user32.dll")] public static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int idProcess);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, ref RECT pvParam, uint uiWinIni);
    [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
    [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMon, ref MONITORINFO mi);
    [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr hMon, int dpiType, out uint dpiX, out uint dpiY);
    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int val, int size);
}
// Borderless form that keeps the DWM frame: native rounded corners and soft shadow on Windows 11.
public class DshNotifyCardForm : System.Windows.Forms.Form {
    const int WM_NCCALCSIZE = 0x0083, WM_NCHITTEST = 0x0084;
    protected override System.Windows.Forms.CreateParams CreateParams {
        get { var cp = base.CreateParams; cp.Style |= 0x00040000; cp.ExStyle |= 0x00000080 | 0x08000000; return cp; }
    }
    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        try { int corner = 2; DshNotifyLayer.DwmSetWindowAttribute(this.Handle, 33, ref corner, 4); int nc = 1; DshNotifyLayer.DwmSetWindowAttribute(this.Handle, 2, ref nc, 4); } catch { }
    }
    protected override void WndProc(ref System.Windows.Forms.Message m) {
        if (m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero) { m.Result = IntPtr.Zero; return; }
        if (m.Msg == WM_NCHITTEST) { m.Result = new IntPtr(1); return; }
        base.WndProc(ref m);
    }
}
'@
}

try { [void][DshNotifyLayer]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { try { [void][DshNotifyLayer]::SetProcessDPIAware() } catch {} }

if ($Config) {
    $json = [System.IO.File]::ReadAllText($Config, [System.Text.Encoding]::UTF8)
    $opt = $json | ConvertFrom-Json
    $Kind = if ($opt.kind) { [string]$opt.kind } else { 'completed' }
    $Title = [string]$opt.title
    $Body = [string]$opt.body
    $millis = if ($opt.millis) { [int]$opt.millis } else { 8000 }
    $url = if ($opt.url) { [string]$opt.url } else { '' }
    # appName (process name) supersedes the deprecated activateTitle; keep old param for compatibility.
    $appName = if ($opt.appName) { [string]$opt.appName } elseif ($opt.activateTitle) { [string]$opt.activateTitle } else { 'DeepSeek Harness' }
    $activateTitle = $appName
    $playSound = [bool]$opt.sound
    $skipFocused = if ($null -ne $opt.skipWhenFocused) { [bool]$opt.skipWhenFocused } else { $true }
    $respectFullscreen = if ($null -ne $opt.respectFullscreen) { [int]$opt.respectFullscreen -eq 1 } else { $true }
} else { $millis = 8000; $url = ''; $appName = 'DeepSeek Harness'; $activateTitle = $appName; $playSound = $false; $skipFocused = $true; $respectFullscreen = $true }

# DSH itself in front => the user is already looking at it, so stay quiet. DSH_NOTIFY_FORCE=1 overrides (tests).
if ($skipFocused -and $env:DSH_NOTIFY_FORCE -ne '1' -and -not $env:DSH_NOTIFY_PREVIEW_OUT) {
    $fgH0 = [DshNotifyLayer]::GetForegroundWindow()
    if ($fgH0 -ne [IntPtr]::Zero) {
        $fgPid = [uint32]0
        [void][DshNotifyLayer]::GetWindowThreadProcessId($fgH0, [ref]$fgPid)
        $fgName = ''
        try { $fgName = (Get-Process -Id ([int]$fgPid) -ErrorAction Stop).ProcessName } catch {}
        Log-Dbg "focus check: fg=$fgName target=$activateTitle"
        if ($fgName -eq $activateTitle) { Log-Dbg "skip: $fgName has focus"; exit 0 }
    }
}

# Do-not-disturb: a full-screen app, presentation mode or a locked screen must not be interrupted => defer (exit 3).
# The queue drops deferred "completed" cards and retries needs-you cards (respectFullscreen / deferRetryMs / deferMaxMs).
if ($respectFullscreen -and $env:DSH_NOTIFY_FORCE -ne '1' -and -not $env:DSH_NOTIFY_PREVIEW_OUT) {
    $dnd = [DshNotifyDnd]::Check()
    Log-Dbg "dnd check: result=$dnd"
    if ($dnd -eq 3) { Log-Dbg 'defer: fullscreen/presentation/lock screen'; exit 3 }
}

# ---- target monitor + DPI scale (physical pixels per DIP) ----
# Show the card where the user is right now: the foreground window's monitor, else the cursor's, else the primary.
$fgH = [DshNotifyLayer]::GetForegroundWindow()
$hMon = [IntPtr]::Zero
# Test override: DSH_NOTIFY_AT="x,y" picks the monitor containing that physical point.
if ($env:DSH_NOTIFY_AT) { $ax, $ay = ($env:DSH_NOTIFY_AT -split ',')[0..1]; $apt = New-Object -TypeName 'DshNotifyLayer+POINT'; $apt.X = [int]$ax; $apt.Y = [int]$ay; $hMon = [DshNotifyLayer]::MonitorFromPoint($apt, 2) }
if ($hMon -eq [IntPtr]::Zero -and $fgH -ne [IntPtr]::Zero) { $hMon = [DshNotifyLayer]::MonitorFromWindow($fgH, 2) }
if ($hMon -eq [IntPtr]::Zero) { $cpt = New-Object -TypeName 'DshNotifyLayer+POINT'; [void][DshNotifyLayer]::GetCursorPos([ref]$cpt); $hMon = [DshNotifyLayer]::MonitorFromPoint($cpt, 2) }
if ($hMon -eq [IntPtr]::Zero) { $ppt0 = New-Object -TypeName 'DshNotifyLayer+POINT'; $hMon = [DshNotifyLayer]::MonitorFromPoint($ppt0, 1) }
$mi = New-Object -TypeName 'DshNotifyLayer+MONITORINFO'
$mi.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf([type]'DshNotifyLayer+MONITORINFO')
$monOk = ($hMon -ne [IntPtr]::Zero) -and [DshNotifyLayer]::GetMonitorInfo($hMon, [ref]$mi)
$g0 = [System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero)
$k = [double]($g0.DpiX / 96.0)
$g0.Dispose()
if ($monOk) { $dx = [uint32]0; $dy = [uint32]0; if ([DshNotifyLayer]::GetDpiForMonitor($hMon, 0, [ref]$dx, [ref]$dy) -eq 0 -and $dx -gt 0) { $k = [double]($dx / 96.0) } }
if ($k -lt 1) { $k = 1.0 }

# ---- palette (follows system light/dark) ----
$dark = $false
try { $pp = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -ErrorAction SilentlyContinue; if ($pp -and $pp.SystemUsesLightTheme -eq 0) { $dark = $true } } catch {}
if ($env:DSH_NOTIFY_PREVIEW_DARK -eq '1') { $dark = $true }
if ($env:DSH_NOTIFY_PREVIEW_DARK -eq '0') { $dark = $false }
if ($dark) {
    $cardColor = [System.Drawing.Color]::FromArgb(255, 43, 43, 46)
    $hoverColor = [System.Drawing.Color]::FromArgb(255, 52, 52, 56)
    $borderColor = [System.Drawing.Color]::FromArgb(28, 255, 255, 255)
    $fg = [System.Drawing.Color]::FromArgb(255, 245, 245, 247)
    $fg2 = [System.Drawing.Color]::FromArgb(255, 196, 196, 201)
    $faint = [System.Drawing.Color]::FromArgb(255, 142, 142, 148)
} else {
    $cardColor = [System.Drawing.Color]::FromArgb(255, 255, 255, 255)
    $hoverColor = [System.Drawing.Color]::FromArgb(255, 246, 246, 248)
    $borderColor = [System.Drawing.Color]::FromArgb(26, 0, 0, 0)
    $fg = [System.Drawing.Color]::FromArgb(255, 28, 28, 30)
    $fg2 = [System.Drawing.Color]::FromArgb(255, 95, 99, 104)
    $faint = [System.Drawing.Color]::FromArgb(255, 138, 138, 143)
}
$accentList = if ($Kind -eq 'completed') { @(19, 161, 80) } elseif ($Kind -eq 'question') { @(11, 114, 217) } else { @(217, 142, 4) }
$accent = [System.Drawing.Color]::FromArgb(255, $accentList[0], $accentList[1], $accentList[2])

# ---- geometry in DIPs * DPI scale ----
$cardW = [int](364 * $k); $cardH = [int](100 * $k); $pad = 0; $radius = [int](12 * $k); $tile = [int](36 * $k)
$W = $cardW; $H = $cardH
$textX = $pad + [int](62 * $k); $textW = $cardW - [int](62 * $k) - [int](16 * $k)

function New-RoundPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = [float]($r * 2)
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc(($x + $w - $d), $y, $d, $d, 270, 90)
    $p.AddArc(($x + $w - $d), ($y + $h - $d), $d, $d, 0, 90)
    $p.AddArc($x, ($y + $h - $d), $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}

function Draw-CardBitmap {
    param([bool]$Hover = $false)
    $bmp = New-Object System.Drawing.Bitmap($W, $H, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    # Opaque card surface. Corners and the soft shadow are drawn by DWM (see DshNotifyCardForm):
    # this machine does not compose per-pixel-alpha (UpdateLayeredWindow) windows.
    $fill = if ($Hover) { $hoverColor } else { $cardColor }
    $g.Clear($fill)

    # icon tile with glyph
    $tx = $pad + [int](14 * $k)
    $ty = $pad + [int](($cardH - $tile) / 2)
    $tp = New-RoundPath ([float]$tx) ([float]$ty) ([float]$tile) ([float]$tile) ([float](10 * $k))
    $tb = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(34, $accent.R, $accent.G, $accent.B))
    $g.FillPath($tb, $tp); $tb.Dispose(); $tp.Dispose()

    if ($Kind -eq 'completed') {
        $gp = New-Object System.Drawing.Pen($accent, [float](2.4 * $k))
        $gp.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
        $gp.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
        $gp.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
        $p1 = New-Object System.Drawing.PointF([float]($tx + $tile * 0.28), [float]($ty + $tile * 0.51))
        $p2 = New-Object System.Drawing.PointF([float]($tx + $tile * 0.43), [float]($ty + $tile * 0.67))
        $p3 = New-Object System.Drawing.PointF([float]($tx + $tile * 0.72), [float]($ty + $tile * 0.35))
        $pts = [System.Drawing.PointF[]]@($p1, $p2, $p3)
        $g.DrawLines($gp, $pts)
        $gp.Dispose()
    } elseif ($Kind -eq 'question') {
        $qf = New-Object System.Drawing.Font('Segoe UI', [float]($tile * 0.5), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
        $qb = New-Object System.Drawing.SolidBrush $accent
        $qfFmt = New-Object System.Drawing.StringFormat
        $qfFmt.Alignment = [System.Drawing.StringAlignment]::Center
        $qfFmt.LineAlignment = [System.Drawing.StringAlignment]::Center
        $qfRect = New-Object System.Drawing.RectangleF([float]$tx, [float]($ty + 1), [float]$tile, [float]$tile)
        $g.DrawString('?', $qf, $qb, $qfRect, $qfFmt)
        $qfFmt.Dispose(); $qb.Dispose(); $qf.Dispose()
    } else {
        $bw = [float]($tile * 0.11); $bh = [float]($tile * 0.33)
        $bx = [float]($tx + $tile * 0.445); $by = [float]($ty + $tile * 0.24)
        $ep = New-RoundPath $bx $by $bw $bh ([float]($bw / 2))
        $eb = New-Object System.Drawing.SolidBrush $accent
        $g.FillPath($eb, $ep); $ep.Dispose()
        $ds = [float]($tile * 0.12)
        $g.FillEllipse($eb, [float]($tx + $tile * 0.44), [float]($ty + $tile * 0.64), $ds, $ds)
        $eb.Dispose()
    }

    # shared string formats
    $sfLeft = New-Object System.Drawing.StringFormat
    $sfLeft.FormatFlags = [System.Drawing.StringFormatFlags]::NoWrap
    $sfLeft.Trimming = [System.Drawing.StringTrimming]::EllipsisCharacter
    $sfLeft.Alignment = [System.Drawing.StringAlignment]::Near
    $sfLeft.LineAlignment = [System.Drawing.StringAlignment]::Center
    $sfRight = New-Object System.Drawing.StringFormat
    $sfRight.FormatFlags = [System.Drawing.StringFormatFlags]::NoWrap
    $sfRight.Alignment = [System.Drawing.StringAlignment]::Far
    $sfRight.LineAlignment = [System.Drawing.StringAlignment]::Center

    $hdrFont = New-Object System.Drawing.Font('Segoe UI', [float](12 * $k), [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    $hdrBrush = New-Object System.Drawing.SolidBrush $faint
    $hdrRect = New-Object System.Drawing.RectangleF([float]$textX, [float]($pad + 10 * $k), [float]($textW - 50 * $k), [float](18 * $k))
    $g.DrawString($appName, $hdrFont, $hdrBrush, $hdrRect, $sfLeft)

    $topRect = New-Object System.Drawing.RectangleF([float]$textX, [float]($pad + 10 * $k), [float]$textW, [float](18 * $k))
    if ($Hover) {
        $closeFont = New-Object System.Drawing.Font('Segoe UI', [float](13 * $k), [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
        $closeBrush = New-Object System.Drawing.SolidBrush $fg2
        $sfC = New-Object System.Drawing.StringFormat
        $sfC.Alignment = [System.Drawing.StringAlignment]::Center
        $sfC.LineAlignment = [System.Drawing.StringAlignment]::Center
        $rC = New-Object System.Drawing.RectangleF([float]($pad + $cardW - 16 * $k - 22 * $k), [float]($pad + 8 * $k), [float](22 * $k), [float](20 * $k))
        $g.DrawString([string][char]0xD7, $closeFont, $closeBrush, $rC, $sfC)
        $sfC.Dispose(); $closeBrush.Dispose(); $closeFont.Dispose()
    } else {
        $g.DrawString((Get-Date).ToString('HH:mm'), $hdrFont, $hdrBrush, $topRect, $sfRight)
    }
    $hdrFont.Dispose(); $hdrBrush.Dispose(); $sfLeft.Dispose(); $sfRight.Dispose()

    $titleFont = New-Object System.Drawing.Font('Segoe UI', [float](15 * $k), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $titleBrush = New-Object System.Drawing.SolidBrush $fg
    $titleFmt = New-Object System.Drawing.StringFormat
    $titleFmt.FormatFlags = [System.Drawing.StringFormatFlags]::NoWrap
    $titleFmt.Trimming = [System.Drawing.StringTrimming]::EllipsisCharacter
    $titleFmt.Alignment = [System.Drawing.StringAlignment]::Near
    $titleFmt.LineAlignment = [System.Drawing.StringAlignment]::Center
    $titleRect = New-Object System.Drawing.RectangleF([float]$textX, [float]($pad + 29 * $k), [float]$textW, [float](22 * $k))
    $g.DrawString($Title, $titleFont, $titleBrush, $titleRect, $titleFmt)
    $titleFont.Dispose(); $titleBrush.Dispose(); $titleFmt.Dispose()

    $bodyFont = New-Object System.Drawing.Font('Segoe UI', [float](13 * $k), [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    $bodyBrush = New-Object System.Drawing.SolidBrush $fg2
    $bodyText = $Body
    $maxH = [float](38 * $k)
    $ms = $g.MeasureString($bodyText, $bodyFont, [int]$textW)
    if ($ms.Height -gt $maxH) {
        $s = $bodyText
        while ($s.Length -gt 1) {
            $s = $s.Substring(0, $s.Length - 1)
            $m2 = $g.MeasureString(($s + [char]0x2026), $bodyFont, [int]$textW)
            if ($m2.Height -le $maxH) { break }
        }
        $bodyText = $s.TrimEnd() + [string][char]0x2026
    }
    $bodyFmt = New-Object System.Drawing.StringFormat
    $bodyFmt.FormatFlags = [System.Drawing.StringFormatFlags]::NoWrap
    $bodyFmt.Trimming = [System.Drawing.StringTrimming]::None
    $bodyFmt.Alignment = [System.Drawing.StringAlignment]::Near
    $bodyRect = New-Object System.Drawing.RectangleF([float]$textX, [float]($pad + 54 * $k), [float]$textW, [float](38 * $k))
    $g.DrawString($bodyText, $bodyFont, $bodyBrush, $bodyRect, $bodyFmt)
    $bodyFont.Dispose(); $bodyBrush.Dispose(); $bodyFmt.Dispose()

    $g.Dispose()
    return $bmp
}

# Preview mode: write the rendered card to PNG instead of showing it.
if ($env:DSH_NOTIFY_PREVIEW_OUT) {
    $hoverPrev = ($env:DSH_NOTIFY_PREVIEW_HOVER -eq '1')
    $pbmp = Draw-CardBitmap $hoverPrev
    $pbmp.Save($env:DSH_NOTIFY_PREVIEW_OUT, [System.Drawing.Imaging.ImageFormat]::Png)
    $pbmp.Dispose()
    exit 0
}

# ---- window: borderless form with DWM corners/shadow, constant-alpha fade ----
$form = New-Object DshNotifyCardForm
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.ShowInTaskbar = $false
$form.TopMost = $true
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.Size = New-Object System.Drawing.Size($W, $H)
$form.Cursor = [System.Windows.Forms.Cursors]::Hand

# Use physical pixels from GetSystemMetrics: WinForms Screen.WorkingArea is DPI-virtualized
# and would place the card mid-screen on a scaled display.
$smW = [DshNotifyLayer]::GetSystemMetrics(0); $smH = [DshNotifyLayer]::GetSystemMetrics(1)
# Work area of the target monitor (taskbar excluded) in physical pixels; fall back to the full primary screen.
$wa = New-Object System.Drawing.Rectangle(0, 0, $smW, $smH)
if ($monOk) { $wa = New-Object System.Drawing.Rectangle($mi.rcWork.Left, $mi.rcWork.Top, ($mi.rcWork.Right - $mi.rcWork.Left), ($mi.rcWork.Bottom - $mi.rcWork.Top)) }
Log-Dbg "screen=$smW x $smH mon=$hMon fg=$fgH work=$($wa.X),$($wa.Y),$($wa.Width)x$($wa.Height) k=$k W=$W H=$H"
$script:left = $wa.Right - $W - [int](12 * $k)
$script:topFinal = $wa.Bottom - $H - [int](12 * $k)
$script:slideStart = $script:topFinal + [int](18 * $k)
Log-Dbg "left=$script:left topFinal=$script:topFinal"
$form.Location = New-Object System.Drawing.Point($script:left, $script:slideStart)

$script:baseNormal = Draw-CardBitmap $false
$script:baseHover = Draw-CardBitmap $true
$form.BackColor = $cardColor
$form.BackgroundImage = $script:baseNormal
$form.BackgroundImageLayout = [System.Windows.Forms.ImageLayout]::None

function Show-Frame {
    param([double]$Alpha, [bool]$Hover, [int]$Top)
    $img = if ($Hover) { $script:baseHover } else { $script:baseNormal }
    if (-not [object]::ReferenceEquals($form.BackgroundImage, $img)) { $form.BackgroundImage = $img }
    $form.Opacity = [Math]::Max(0.0, [Math]::Min(1.0, $Alpha))
    if ($form.Top -ne $Top) { $form.Top = $Top }
    Log-Dbg "frame alpha=$Alpha hover=$Hover top=$Top opacity=$($form.Opacity)"
}

$state = @{ done = $false; phase = 'in'; fade = 0.0; hover = $false }
$close = { if ($state.done) { return }; $state.done = $true; Log-Dbg "close phase=$($state.phase) hover=$($state.hover) fade=$($state.fade)"; $form.Close() }.GetNewClosure()

$activate = {
    $focused = $false
    try {
        $procs = Get-Process | Where-Object { $_.MainWindowTitle -eq $activateTitle -and $_.MainWindowHandle -ne [IntPtr]::Zero }
        if (-not $procs) { $procs = Get-Process -Name $activateTitle -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } }
        if ($procs) {
            $h = ($procs | Select-Object -First 1).MainWindowHandle
            [DshNotifyLayer]::AllowSetForegroundWindow([int]($procs | Select-Object -First 1).Id) | Out-Null
            if ([DshNotifyLayer]::IsIconic($h)) { [DshNotifyLayer]::ShowWindow($h, 9) | Out-Null }
            $focused = [DshNotifyLayer]::SetForegroundWindow($h)
        }
    } catch { $focused = $false }
    if (-not $focused -and $url) { try { Start-Process $url | Out-Null } catch { } }
}

$anim = New-Object System.Windows.Forms.Timer; $anim.Interval = 16
$anim.Add_Tick({
    if ($state.phase -eq 'in') {
        $state.fade = [Math]::Min(1.0, $state.fade + 0.09)
        $off = [int](18 * $k * (1.0 - $state.fade))
        Show-Frame $state.fade $state.hover ($script:topFinal + $off)
        if ($state.fade -ge 1.0) { $anim.Stop(); $holdTimer.Start(); Log-Dbg "hold start vis=$([DshNotifyLayer]::IsWindowVisible($form.Handle)) rect=$(Get-WndRect $form.Handle)" }
    } elseif ($state.phase -eq 'out') {
        $state.fade = [Math]::Max(0.0, $state.fade - 0.10)
        $off = [int](6 * $k * (1.0 - $state.fade))
        Show-Frame $state.fade $state.hover ($script:topFinal + $off)
        if ($state.fade -le 0.01) { $anim.Stop(); & $close }
    }
}.GetNewClosure())

$holdTimer = New-Object System.Windows.Forms.Timer; $holdTimer.Interval = [Math]::Max(600, $millis)
$holdTimer.Add_Tick({ $holdTimer.Stop(); if (-not $state.hover) { $state.phase = 'out'; $anim.Start() } }.GetNewClosure())

$form.Add_Shown({
    Log-Dbg "shown event start exstyle=$([DshNotifyLayer]::GetWindowLong($form.Handle, -20))"
    [void][DshNotifyLayer]::ShowWindow($form.Handle, 4)   # SW_SHOWNOACTIVATE
    $form.Location = New-Object System.Drawing.Point($script:left, $script:slideStart)
    Show-Frame 0.0 $false $script:slideStart
    Log-Dbg 'frame 0 drawn'
    $anim.Start()
}.GetNewClosure())
$form.Add_MouseEnter({
    $state.hover = $true
    $holdTimer.Stop()
    if ($state.phase -ne 'out') { Show-Frame 1.0 $true $script:topFinal }
}.GetNewClosure())
$form.Add_MouseLeave({
    $state.hover = $false
    if ($state.phase -ne 'out') { Show-Frame 1.0 $false $script:topFinal; $holdTimer.Start() }
}.GetNewClosure())
$form.Add_MouseClick({
    $mx = $_.X; $my = $_.Y
    $cx0 = $pad + $cardW - [int](16 * $k) - [int](26 * $k)
    $cy0 = $pad + [int](4 * $k)
    $cw = [int](26 * $k); $ch = [int](26 * $k)
    if ($state.hover -and $mx -ge $cx0 -and $mx -le ($cx0 + $cw) -and $my -ge $cy0 -and $my -le ($cy0 + $ch)) { & $close }
    else { & $activate; & $close }
}.GetNewClosure())

if ($playSound) { try { [System.Media.SystemSounds]::Asterisk.Play() } catch { } }

Log-Dbg "before Handle"
$null = $form.Handle
$form.Opacity = 0.0   # fully transparent at first show: no solid flash before the fade-in
Log-Dbg "after Handle=$($form.Handle)"
$form.Show()
Log-Dbg "after Show visible=$($form.Visible) exstyle=$([DshNotifyLayer]::GetWindowLong($form.Handle, -20)) pid=$PID"
[System.Windows.Forms.Application]::Run($form)
Log-Dbg 'run exited'
