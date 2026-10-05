# Regenerates PWA icons: public/icons/icon-192.png, icon-512.png, icon-maskable-512.png
Add-Type -AssemblyName System.Drawing

$outDir = Join-Path $PSScriptRoot '..\public\icons'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function Draw-Icon {
    param([int]$Size, [string]$Path, [bool]$Maskable)

    $bmp = New-Object System.Drawing.Bitmap $Size, $Size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $s = $Size / 512.0

    $blue = [System.Drawing.Color]::FromArgb(37, 99, 235)   # #2563eb（アプリ本体色）
    $white = [System.Drawing.Color]::White

    if ($Maskable) {
        $g.Clear($blue)               # マスカブルは全面塗り
        $pin = $white; $hole = $blue
    } else {
        $g.Clear($white)
        $pin = $blue; $hole = $white
    }

    # 地図ピン（円＋三角の尻尾）
    $cx = 256 * $s; $cy = 200 * $s; $r = 120 * $s
    $brush = New-Object System.Drawing.SolidBrush $pin
    $g.FillEllipse($brush, [single]($cx - $r), [single]($cy - $r), [single](2 * $r), [single](2 * $r))
    $pts = [System.Drawing.PointF[]]@(
        [System.Drawing.PointF]::new([single]($cx - 0.6 * $r), [single]($cy + 0.5 * $r)),
        [System.Drawing.PointF]::new([single]($cx + 0.6 * $r), [single]($cy + 0.5 * $r)),
        [System.Drawing.PointF]::new([single]$cx, [single]($cy + 1.9 * $r))
    )
    $g.FillPolygon($brush, $pts)

    $holeBrush = New-Object System.Drawing.SolidBrush $hole
    $hr = 50 * $s
    $g.FillEllipse($holeBrush, [single]($cx - $hr), [single]($cy - $hr), [single](2 * $hr), [single](2 * $hr))

    $g.Dispose()
    $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "wrote $Path"
}

Draw-Icon 192 (Join-Path $outDir 'icon-192.png') $false
Draw-Icon 512 (Join-Path $outDir 'icon-512.png') $false
Draw-Icon 512 (Join-Path $outDir 'icon-maskable-512.png') $true
