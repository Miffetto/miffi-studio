$ErrorActionPreference = 'Stop'
# Verify the Windows recipient of mouse input for our own two test windows.
# No input is generated. Only window geometry, flags and hit tests are read.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MiffiWindowProbe {
  [StructLayout(LayoutKind.Sequential)] public struct Point {public int x,y;}
  [StructLayout(LayoutKind.Sequential)] public struct Rect {public int left,top,right,bottom;}
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
  public static bool Hits(IntPtr chat, IntPtr target,double x,double y) {
     Rect r;
     if(!GetWindowRect(chat,out r))return false;
     Point p=new Point { x=r.left+(int)(x*(r.right-r.left)),y=r.top+(int)(y*(r.bottom-r.top)) };
     return GetAncestor(WindowFromPoint(p),2)==target;
  }
}
'@
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$exe=Join-Path $root 'node_modules\electron\dist\electron.exe'
$entry=Join-Path $PSScriptRoot 'native-game.cjs'
$start=Get-Date
$test=Start-Process -FilePath $exe -ArgumentList ('"'+$entry+'"') -WorkingDirectory $root -WindowStyle Hidden -PassThru
$folder=$null
for($i=0;$i -lt 100 -and !$folder;$i++){
  $folder=Get-ChildItem -LiteralPath ([IO.Path]::GetTempPath()) -Directory -Filter 'miffi-overlay-*' | Where-Object {$_.CreationTime -ge $start} | Sort-Object CreationTime -Descending | Select-Object -First 1
  Start-Sleep -Milliseconds 50
}
if(!$folder){ throw 'No test window data' }
$folder.FullName
$failed=$false
foreach($step in 1,2){
  $file=Join-Path $folder.FullName "step$step.json"
  for($i=0;$i -lt 140 -and !(Test-Path -LiteralPath $file) -and !$test.HasExited;$i++){Start-Sleep -Milliseconds 50}
  if(!(Test-Path -LiteralPath $file)){ $failed=$true;break }
  $data=Get-Content $file -Raw | ConvertFrom-Json
  $chat=[IntPtr]([Int64]$data.chat)
  $target=[IntPtr]([Int64]$data.target)
  $styles=[MiffiWindowProbe]::GetWindowLong($chat,-20)
  $foreground=[MiffiWindowProbe]::GetForegroundWindow()
  $hits=0
  $samples=$data.points.Count
  foreach($point in $data.points){
    if([MiffiWindowProbe]::Hits($chat,$target,$point[0],$point[1])){$hits++}
  }
  $grid=0
  foreach($x in 0.02,0.25,0.5,0.75,0.98){
    foreach($y in 0.02,0.25,0.5,0.75,0.98){
      if([MiffiWindowProbe]::Hits($chat,$target,$x,$y)){$grid++}
    }
  }
  "step $step · text $hits/$samples · grid $grid/25 · transparent $([bool]($styles -band 0x20)) · noactivate $([bool]($styles -band 0x8000000)) · overlay foreground $($foreground -eq $chat)"
  if($hits -ne $samples -or $grid -ne 25 -or $foreground -eq $chat -or !($styles -band 0x20) -or !($styles -band 0x8000000)){$failed=$true}
  New-Item -ItemType File -Path (Join-Path $folder.FullName "step$step.ok") | Out-Null
}
if(!$test.WaitForExit(6000)) {throw 'Test did not finish'}
Get-Content -LiteralPath (Join-Path $folder.FullName 'result.log')
if ($failed -or $test.ExitCode -ne 0) {throw 'Windows hit-test failed'}
