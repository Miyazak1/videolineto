param([Parameter(Mandatory=$true)][string]$ImagePath,[Parameter(Mandatory=$true)][string]$OutputPath,[ValidateRange(1,3)][int]$Scale=1,[ValidateSet('zh-Hans-CN','en-US')][string]$LanguageTag='zh-Hans-CN')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
function Await-WinRt($Operation,[Type]$ResultType) {
 $method=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
 $task=$method.MakeGenericMethod($ResultType).Invoke($null,@($Operation));$task.GetAwaiter().GetResult()
}
# Keep the screenshot untouched; OCR gets a separately saved padded, inverted copy.
$inputBitmap=[System.Drawing.Bitmap]::FromFile($ImagePath)
$processed=New-Object System.Drawing.Bitmap ($inputBitmap.Width*$Scale+64),($inputBitmap.Height*$Scale+64)
$graphics=[System.Drawing.Graphics]::FromImage($processed);$graphics.Clear([System.Drawing.Color]::White)
$matrix=New-Object System.Drawing.Imaging.ColorMatrix
$matrix.Matrix00=-1;$matrix.Matrix11=-1;$matrix.Matrix22=-1;$matrix.Matrix33=1;$matrix.Matrix44=1;$matrix.Matrix40=1;$matrix.Matrix41=1;$matrix.Matrix42=1
$attributes=New-Object System.Drawing.Imaging.ImageAttributes;$attributes.SetColorMatrix($matrix)
$rect=New-Object System.Drawing.Rectangle 32,32,($inputBitmap.Width*$Scale),($inputBitmap.Height*$Scale)
$graphics.DrawImage($inputBitmap,$rect,0,0,$inputBitmap.Width,$inputBitmap.Height,[System.Drawing.GraphicsUnit]::Pixel,$attributes)
$workingImage=$OutputPath+'.processed.png';$processed.Save($workingImage,[System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose();$processed.Dispose();$inputBitmap.Dispose();$attributes.Dispose()
$file=Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($workingImage)) ([Windows.Storage.StorageFile])
$stream=Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try{
 $decoder=Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
 $transform=New-Object Windows.Graphics.Imaging.BitmapTransform
 $transform.ScaledWidth=[uint32]$decoder.PixelWidth;$transform.ScaledHeight=[uint32]$decoder.PixelHeight
 if($transform.ScaledWidth -gt [Windows.Media.Ocr.OcrEngine]::MaxImageDimension -or $transform.ScaledHeight -gt [Windows.Media.Ocr.OcrEngine]::MaxImageDimension){throw 'OCR image dimensions exceed engine limit'}
 $bitmap=Await-WinRt ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,[Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,$transform,[Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,[Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
 $engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($LanguageTag))
 if(!$engine){throw 'Local Chinese OCR unavailable'}
 $result=Await-WinRt ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
 $lines=@($result.Lines | ForEach-Object { @{text=$_.Text;words=@($_.Words | ForEach-Object { @{text=$_.Text;box=@{x=$_.BoundingRect.X;y=$_.BoundingRect.Y;width=$_.BoundingRect.Width;height=$_.BoundingRect.Height}} })} })
 @{engine='Windows.Media.Ocr';language=$engine.RecognizerLanguage.LanguageTag;text=$result.Text;lines=$lines;scale=$Scale;preprocessing=@{inverted=$true;padding=32;originalUnchanged=$true;processedImage=$workingImage};confidenceAvailable=$false;localOnly=$true} | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $OutputPath -Encoding UTF8
}finally{$stream.Dispose()}
