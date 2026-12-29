param([Parameter(Mandatory=$true)][string]$Csv)
$ErrorActionPreference='Stop'
$map=@{}
Import-Csv -LiteralPath $Csv -Header label,val | ForEach-Object { $map[$_.label]=$_.val }
$base=$map.openAiCompatible.TrimEnd('/')
if ($base -cnotmatch '^https://ws-[a-z0-9]+\.cn-beijing\.maas\.aliyuncs\.com/compatible-mode/v1$' -or
    $base -cne "https://$($map.workspaceId).cn-beijing.maas.aliyuncs.com/compatible-mode/v1" -or
    $map.apiKey -cnotmatch '^sk-[A-Za-z0-9_.-]+$') {throw 'Invalid Bailian Beijing export'}
$secret=ConvertTo-SecureString ($base+' '+$map.apiKey) -AsPlainText -Force
$cipher=ConvertFrom-SecureString $secret
$folder=Join-Path $PSScriptRoot '.obrit'
New-Item -ItemType Directory -Force $folder | Out-Null
Set-Content -LiteralPath (Join-Path $folder 'bailian.dpapi') -Value $cipher -Encoding ASCII
Write-Output 'Obrit: protected for current Windows user.'
