# Sincroniza SOLO el esquema de Prisma contra produccion (sin cuentas, sin git push, sin Cypress).
# Pensado para el caso en que produccion.ps1 aborto en el paso de esquema y hay que aplicarlo aparte
# antes de reintentar el flujo completo.
#   1) Abre Render (Environment) para que copies DATABASE_URL (icono de copiar); el script la lee
#      del portapapeles y la corrige sola (puerto del pooler transaccional 6543 -> 5432, sin
#      parametros pgbouncer) igual que produccion.ps1 — no hace falta retipearla a mano.
#   2) Prueba la conexion (scripts/probar-conexion.ts) y compara el esquema real contra
#      prisma/schema.prisma. ABORTA si el cambio incluiria borrados reales (DROP TABLE/COLUMN/TYPE
#      o constraints, sin contar DROP NOT NULL/DEFAULT que solo relajan una restriccion).
#   3) Te muestra cuantas sentencias CREATE/ALTER se aplicarian y pide "SI" antes de tocar produccion.
#   4) Corre `npx prisma db push --accept-data-loss --skip-generate` contra esa URL.
# La contrasena nunca se imprime ni se guarda; DATABASE_URL se borra del entorno al terminar.
#
# Uso (desde la raiz del proyecto):  powershell -ExecutionPolicy Bypass -File scripts\sincronizar-esquema-prod.ps1

$ErrorActionPreference = "Stop"
$raiz = Split-Path -Parent $PSScriptRoot
$renderEnv = "https://dashboard.render.com/web/srv-dasncu0473hc7393pmq0/env"

# Prisma (db push / migrate diff) necesita conexion directa o Session pooler (5432), no el pooler
# transaccional (6543). Quita los parametros de pgbouncer sin romper el resto de la query.
function Preparar-Url($u) {
  if ($u -notmatch ":6543/") { return $u }
  Write-Host "Aviso: URL del pooler transaccional (6543); se usa 5432 y se quitan parametros pgbouncer." -ForegroundColor Yellow
  $u = $u -replace ":6543/", ":5432/"
  $partes = $u -split "\?", 2
  if ($partes.Count -lt 2) { return $u }
  $params = $partes[1] -split "&" | Where-Object { $_ -and $_ -notmatch "^(pgbouncer|connection_limit)=" }
  if ($params) { return $partes[0] + "?" + ($params -join "&") } else { return $partes[0] }
}

function Con-Limite($segundos, [scriptblock]$bloque, $etiqueta) {
  $dir = (Get-Location).Path
  $job = Start-Job -ScriptBlock { param($d, $b) Set-Location $d; & ([scriptblock]::Create($b)) 2>&1 | Out-String } -ArgumentList $dir, $bloque.ToString()
  if (-not (Wait-Job $job -Timeout $segundos)) {
    Stop-Job $job; Remove-Job $job -Force
    throw "$etiqueta no respondio en $segundos s (se corta para que no quede colgado)."
  }
  $salida = Receive-Job $job
  Remove-Job $job -Force
  return $salida
}

try {
  # ---------- 1) DATABASE_URL desde el portapapeles ----------
  Write-Host "`n[1/3] Abriendo Render. En la fila DATABASE_URL pulsa el icono de COPIAR." -ForegroundColor Cyan
  Start-Process $renderEnv
  Read-Host "Cuando la hayas copiado, pulsa Enter"
  $url = (Get-Clipboard -Raw).Trim()
  if ($url -notmatch '^postgres(ql)?://') {
    throw "El portapapeles no tiene una URL postgresql://. Vuelve a copiarla de Render y reintenta."
  }
  try { Set-Clipboard -Value " " } catch {}   # no dejar la credencial en el portapapeles
  $env:DATABASE_URL = Preparar-Url $url

  # ---------- 2) Conexion + comparacion de esquema ----------
  Set-Location (Join-Path $raiz "backend")
  Write-Host "`n[2/3] Probando la conexion y comparando esquemas..." -ForegroundColor Cyan
  npx tsx scripts/probar-conexion.ts
  if ($LASTEXITCODE -ne 0) { throw "No hay conexion con la base (revisa el error de arriba; P1000 = credenciales, prueba copiando DATABASE_URL de nuevo desde Render)." }

  $sql = Con-Limite 120 { npx prisma migrate diff --from-url $env:DATABASE_URL --to-schema-datamodel prisma/schema.prisma --script } "La comparacion de esquemas"
  $drops = $sql -split "`n" | Where-Object { ($_ -match "DROP\s+(TABLE|COLUMN|TYPE)") -or ($_ -match "ALTER TABLE .* DROP" -and $_ -notmatch "DROP\s+(NOT NULL|DEFAULT)") }
  if ($drops) {
    Write-Host "ABORTADO: el cambio incluiria borrados reales:" -ForegroundColor Red
    $drops | ForEach-Object { Write-Host "  $_" }
    exit 1
  }
  $cambios = ($sql -split "`n" | Where-Object { $_ -match "^(CREATE|ALTER)" }).Count
  if ($cambios -eq 0) {
    Write-Host "`nEl esquema de produccion ya esta al dia. Nada que aplicar." -ForegroundColor Green
    exit 0
  }
  Write-Host "`nSolo agrega estructura ($cambios sentencias, sin borrados):" -ForegroundColor Cyan
  $sql -split "`n" | Where-Object { $_ -match "^(CREATE|ALTER)" } | ForEach-Object { Write-Host "  $_" }

  # ---------- 3) Confirmacion y aplicacion ----------
  $ok = Read-Host "`nEscribe SI para aplicar esto contra PRODUCCION"
  if ($ok -ne "SI") { Write-Host "Cancelado, no se aplico nada." -ForegroundColor Yellow; exit 0 }

  Write-Host "`n[3/3] Aplicando..." -ForegroundColor Cyan
  $pushOut = Con-Limite 180 { npx prisma db push --accept-data-loss --skip-generate } "db push"
  Write-Host $pushOut
  if ($pushOut -match "^Error" -or $pushOut -match "P30\d\d") {
    throw "db push fallo (revisa el mensaje de arriba)."
  }
  Write-Host "`nListo. El esquema de produccion quedo sincronizado." -ForegroundColor Green
  Write-Host "Ahora puedes correr produccion.ps1 normalmente (deberia saltarse el paso de esquema)." -ForegroundColor Green
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  Set-Location $raiz
}
