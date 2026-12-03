# Siembra en PRODUCCION pedidos, reseñas (con tienda correctamente asociada), conversaciones y mensajes,
# notificaciones y pujas en las subastas activas, sobre los vendedores/productos/compradores YA EXISTENTES
# en la base (no crea cuentas nuevas). No es estrictamente idempotente: cada corrida agrega contenido nuevo.
# Pide un solo dato, oculto y sin guardarlo: la DATABASE_URL de producción (Render > Environment).
# Uso:  powershell -ExecutionPolicy Bypass -File "D:\Tienda\Monografia LaCase Multitiendas (3 Roles)\scripts\sembrar-interacciones.ps1"
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib-claves.ps1')   # Leer-Secreto
$url = (Leer-Secreto 'DATABASE_URL de produccion (Render > Environment; pegala y pulsa Enter)').Trim()
if ($url -notmatch '^postgres(ql)?://') { throw 'Eso no es una URL postgresql://' }
if ($url -match ':6543/') {   # pooler transaccional: se usa 5432 y se quitan los parametros de pgbouncer
  $url = $url -replace ':6543/', ':5432/'
  $partes = $url -split '\?', 2
  if ($partes.Count -ge 2) { $p = $partes[1] -split '&' | Where-Object { $_ -and $_ -notmatch '^(pgbouncer|connection_limit)=' }; $url = if ($p) { $partes[0] + '?' + ($p -join '&') } else { $partes[0] } }
}
$env:DATABASE_URL = $url
try {
  Set-Location (Join-Path (Split-Path $PSScriptRoot) 'backend')
  npm run db:seed:interacciones
  if ($LASTEXITCODE -ne 0) { throw 'El seed de interacciones fallo.' }
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  $url = $null
}
