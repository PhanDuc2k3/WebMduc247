$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$archivePath = Join-Path $taskRoot '.tmp/webmduc247-vps-source.tar.gz'
New-Item -ItemType Directory -Force -Path (Join-Path $taskRoot '.tmp') | Out-Null
$outputDirectory = Join-Path $taskRoot '.tmp'
# Use Linux tar: Windows bsdtar crashed on a Unicode-named public asset in this checkout.
$archiveArgs = @('run', '--rm',
  '--mount', "type=bind,source=$taskRoot,target=/source,readonly",
  '--mount', "type=bind,source=$outputDirectory,target=/output",
  'node:22-bookworm-slim', 'tar', '-czf', '/output/webmduc247-vps-source.tar.gz', '-C', '/source',
  '--exclude=node_modules', '--exclude=.env', '--exclude=.env.*',
  '--exclude=.git', '--exclude=dist', '--exclude=.local-*', '--exclude=*.log',
  '--exclude=*.tar.gz', '--exclude=*.tsbuildinfo',
  '.dockerignore', 'Backend', 'Frontend', 'deploy/vps')
& docker @archiveArgs
if ($LASTEXITCODE -ne 0) { throw 'Docker tar failed; no source bundle is ready. Check Docker Desktop is running.' }
$entries = & docker run --rm --mount "type=bind,source=$outputDirectory,target=/output,readonly" node:22-bookworm-slim tar -tzf /output/webmduc247-vps-source.tar.gz
if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect source bundle.' }
$unexpected = $entries | Where-Object {
  $_ -match '(^|/)(node_modules|dist|\.git|\.local-[^/]*)(/|$)' -or
  $_ -match '(^|/)\.env($|\.)'
}
if ($unexpected) { throw 'Bundle contains excluded files. Do not upload.' }
Get-Item $archivePath | Select-Object FullName, Length
Write-Output 'Source bundle excludes environment files, dependencies, databases and local uploads.'
