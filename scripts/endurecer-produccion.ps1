# Aplica el endurecimiento de RLS (backend/scripts/supabase/01-endurecer.sql) contra PRODUCCION.
# Idempotente: se puede correr mas de una vez sin problema. Pide un solo dato, oculto y sin
# guardarlo: la DATABASE_URL de produccion (Render > Environment).
# Uso:  powershell -ExecutionPolicy Bypass -File "D:\Tienda\Monografia LaCase Multitiendas (3 Roles)\scripts\endurecer-produccion.ps1"
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib-claves.ps1')   # Leer-Secreto
$url = (Leer-Secreto 'DATABASE_URL de produccion (Render > Environment; pegala y pulsa Enter)').Trim()
if ($url -notmatch '^postgres(ql)?://') { throw 'Eso no es una URL postgresql://' }
if ($url -match ':6543/') {   # pooler transaccional: se usa 5432 y se quitan los parametros de pgbouncer
  $url = $url -replace ':6543/', ':5432/'
  $partes = $url -split '\?', 2
  if ($partes.Count -ge 2) { $p = $partes[1] -split '&' | Where-Object { $_ -and $_ -notmatch '^(pgbouncer|connection_limit)=' }; $url = if ($p) { $partes[0] + '?' + ($p -join '&') } else { $partes[0] } }
}
$sqlFile = Join-Path (Split-Path $PSScriptRoot) 'backend\scripts\supabase\01-endurecer.sql'
try {
  Set-Location (Join-Path (Split-Path $PSScriptRoot) 'backend')
  npx prisma db execute --url $url --file $sqlFile
  if ($LASTEXITCODE -ne 0) { throw 'El endurecimiento de RLS fallo.' }
  Write-Host 'Listo (prisma db execute solo reporta exito/fallo, no muestra filas). Si queres ver las dos verificaciones finales (deben dar 0 filas), pega el mismo .sql en el SQL Editor de Supabase.' -ForegroundColor Green
} finally {
  $url = $null
}
