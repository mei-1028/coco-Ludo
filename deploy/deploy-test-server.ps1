param(
  [string]$RemoteHost = "10.71.218.53",
  [string]$RemoteDir = "/home/ppds/ludo-app",
  [int]$Port = 8088
)

$ErrorActionPreference = "Stop"
$LudoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $LudoRoot

try {
  Write-Host "[1/4] Building workspace locally..."
  pnpm build

  $StageDir = Join-Path $env:TEMP "ludo-release-stage"
  if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
  New-Item -ItemType Directory -Path $StageDir | Out-Null

  Copy-Item package.json, pnpm-workspace.yaml, pnpm-lock.yaml $StageDir
  foreach ($pkg in @("packages/rules", "packages/protocol", "apps/server", "apps/web")) {
    $dest = Join-Path $StageDir $pkg
    New-Item -ItemType Directory -Path $dest -Force | Out-Null
    Copy-Item (Join-Path $pkg "package.json") $dest
    Copy-Item -Recurse (Join-Path $pkg "dist") (Join-Path $dest "dist")
  }

  $DockerfileRuntime = @'
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8088
ENV DB_PATH=/app/data/ludo.db
ENV WEB_DIST_DIR=/app/apps/web/dist
ENV COOKIE_SECURE=false

RUN npm config set registry https://registry.npmmirror.com && npm install -g pnpm@11.2.2 && pnpm config set registry https://registry.npmmirror.com

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/rules/package.json packages/rules/
COPY packages/protocol/package.json packages/protocol/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/

RUN pnpm install --prod --frozen-lockfile --ignore-scripts

COPY packages/rules/dist packages/rules/dist
COPY packages/protocol/dist packages/protocol/dist
COPY apps/server/dist apps/server/dist
COPY apps/web/dist apps/web/dist

RUN mkdir -p /app/data
EXPOSE 8088
CMD ["node", "apps/server/dist/index.js"]
'@
  Set-Content -Path (Join-Path $StageDir "Dockerfile") -Value $DockerfileRuntime -Encoding utf8

  $TarPath = Join-Path $env:TEMP "ludo-release.tar.gz"
  if (Test-Path $TarPath) { Remove-Item -Force $TarPath }
  Write-Host "[2/4] Archiving release bundle..."
  tar -czf $TarPath -C $StageDir .

  Write-Host "[3/4] Uploading to $RemoteHost`:$RemoteDir..."
  ssh -o BatchMode=yes $RemoteHost "mkdir -p $RemoteDir/data $RemoteDir/build"
  scp -o BatchMode=yes $TarPath "$RemoteHost`:$RemoteDir/ludo-release.tar.gz"

  Write-Host "[4/4] Building & starting Docker container ludo-web on port $Port..."
  $RemoteCmd = @"
set -e
rm -rf $RemoteDir/build/*
tar -xzf $RemoteDir/ludo-release.tar.gz -C $RemoteDir/build
rm -f $RemoteDir/ludo-release.tar.gz
docker build -t ludo-web:latest $RemoteDir/build
docker rm -f ludo-web >/dev/null 2>&1 || true
docker run -d --name ludo-web --restart unless-stopped \
  -p ${Port}:8088 \
  -v $RemoteDir/data:/app/data \
  ludo-web:latest
sleep 2
curl -fsS http://127.0.0.1:${Port}/api/health
echo ""
"@
  ssh -o BatchMode=yes $RemoteHost $RemoteCmd
  Write-Host "Deployment succeeded: http://${RemoteHost}:${Port}"
} finally {
  Pop-Location
}
