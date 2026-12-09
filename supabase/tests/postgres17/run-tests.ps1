param(
  [string]$PsqlPath = 'C:\Program Files\PostgreSQL\17\bin\psql.exe',
  [string]$HostName = '127.0.0.1',
  [int]$Port = 55432,
  [string]$UserName = 'postgres',
  [string]$ExpectedDataDirectory = 'C:\pgdata\ca-portal-pg17'
)
$ErrorActionPreference = 'Stop'
$testRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $testRoot '..\..\..')).Path
$mainDb = 'ca_portal_fase972_test'
$rollbackDb = 'ca_portal_fase972_rollback'
$proposalPath = Join-Path $repoRoot 'supabase\proposals\202612090001_fase97_catalogo_cotizaciones_propuesta.sql'
if (-not (Test-Path -LiteralPath $PsqlPath)) {
  $cmd = Get-Command psql -ErrorAction SilentlyContinue
  if ($null -eq $cmd) { throw 'No se encontró psql de PostgreSQL 17. Pase -PsqlPath.' }
  $PsqlPath = $cmd.Source
}
if ($HostName -notin @('127.0.0.1','localhost','::1')) { throw 'Por seguridad, el harness solo acepta loopback local.' }
function Invoke-Psql([string]$Database,[string[]]$ExtraArgs=@()) {
  $psqlArgs = @('-X','-w','-h',$HostName,'-p',"$Port",'-U',$UserName,'-d',$Database,'-v','ON_ERROR_STOP=1') + $ExtraArgs
  & $PsqlPath @psqlArgs
  if ($LASTEXITCODE -ne 0) { throw "psql falló para la base local '$Database' (código $LASTEXITCODE)." }
}
function Invoke-File([string]$Database,[string]$File) { Invoke-Psql $Database @('-f',$File) }
$version = (& $PsqlPath -X -w -h $HostName -p $Port -U $UserName -d postgres -A -t -c "SELECT current_setting('server_version_num')::int" 2>$null).Trim()
if ($LASTEXITCODE -ne 0 -or [int]$version -lt 170000 -or [int]$version -ge 180000) { throw 'El servidor local debe ser PostgreSQL 17.x. No se ejecutaron cambios.' }
$actualDataDirectory = (& $PsqlPath -X -w -h $HostName -p $Port -U $UserName -d postgres -A -t -c 'SHOW data_directory' 2>$null).Trim()
if ($LASTEXITCODE -ne 0) { throw 'No se pudo verificar el directorio de datos del clúster. No se ejecutaron cambios.' }
$expectedDataPath = [System.IO.Path]::GetFullPath($ExpectedDataDirectory).TrimEnd('\','/')
$actualDataPath = [System.IO.Path]::GetFullPath($actualDataDirectory).TrimEnd('\','/')
if (-not [string]::Equals($expectedDataPath,$actualDataPath,[StringComparison]::OrdinalIgnoreCase)) {
  throw 'El clúster no coincide con -ExpectedDataDirectory. No se crearán bases en un clúster local no verificado.'
}
foreach ($db in @($mainDb,$rollbackDb)) {
  $exists = (& $PsqlPath -X -w -h $HostName -p $Port -U $UserName -d postgres -A -t -c "SELECT 1 FROM pg_database WHERE datname='$db'" 2>$null).Trim()
  if ($LASTEXITCODE -ne 0) { throw 'No se pudo consultar el catálogo local de bases.' }
  if ($exists -eq '1') { throw "La base '$db' ya existe. No se modifica ni se elimina; renómbrela/elimínela manualmente si es una base de prueba previa." }
}
if (Test-Path -LiteralPath (Join-Path $testRoot '.proposal-rollback-generated.sql')) { throw 'Existe un archivo de rollback temporal anterior; inspecciónelo y retírelo manualmente antes de volver a ejecutar.' }
foreach ($db in @($mainDb,$rollbackDb)) { Invoke-Psql postgres @('-c',"CREATE DATABASE $db") }
$migrations = @(
 '202611180001_core.sql','202611180002_documents.sql','202611180003_fabrication.sql',
 '202611180004_evidences.sql','202611180005_audit_notifications_reports.sql',
 '202611180006_rls_baseline.sql','202611260001_hoja_corta_fisica.sql'
)
foreach ($db in @($mainDb,$rollbackDb)) {
  Invoke-File $db (Join-Path $testRoot 'bootstrap.sql')
  foreach ($migration in $migrations) { Invoke-File $db (Join-Path $repoRoot "supabase\migrations\$migration") }
}
$functionNames = [regex]::Matches((Get-Content -LiteralPath $proposalPath -Raw),'(?im)^CREATE OR REPLACE FUNCTION public\.([a-z_][a-z0-9_]*)') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
$functionNameSql = ($functionNames | ForEach-Object { "'$_'" }) -join ','
$triggerBefore = (& $PsqlPath -X -w -h $HostName -p $Port -U $UserName -d $rollbackDb -A -t -c "SELECT md5(pg_get_triggerdef(t.oid)) FROM pg_trigger t WHERE t.tgrelid='public.auditoria'::regclass AND t.tgname='auditoria_generar_notificacion' AND NOT t.tgisinternal" 2>$null).Trim()
$notifierBefore = (& $PsqlPath -X -w -h $HostName -p $Port -U $UserName -d $rollbackDb -A -t -c "SELECT md5(pg_get_functiondef('public.notificar_evento_auditado()'::regprocedure))" 2>$null).Trim()
if ($LASTEXITCODE -ne 0 -or -not $triggerBefore -or -not $notifierBefore) { throw 'No se pudo guardar la huella previa del trigger/función compartidos; no se probará rollback.' }
Invoke-File $mainDb (Join-Path $testRoot 'preserve-existing-modules.sql')
Invoke-File $mainDb (Join-Path $repoRoot 'supabase\proposals\202612090001_fase97_catalogo_cotizaciones_propuesta.sql')
$seedNotifications = (& $PsqlPath -X -w -h $HostName -p $Port -U $UserName -d $mainDb -A -t -c "SELECT (SELECT count(*) FROM public.notificaciones)=(SELECT notification_count FROM fase972_test.notifications_before)" 2>$null).Trim()
if ($LASTEXITCODE -ne 0 -or $seedNotifications -ne 't') { throw 'La siembra de permisos generó notificaciones inesperadas.' }
Write-Host 'PASS: siembra de permisos sin notificaciones.'
Invoke-File $mainDb (Join-Path $testRoot 'integration.sql')

# Falla intencional después del DDL y antes del COMMIT: confirma que la propuesta es atómica.
$proposal = Get-Content -LiteralPath $proposalPath -Raw
$lastCommit = $proposal.LastIndexOf('COMMIT;', [StringComparison]::OrdinalIgnoreCase)
if ($lastCommit -lt 0) { throw 'No se encontró COMMIT en la propuesta.' }
$rollbackSql = $proposal.Substring(0,$lastCommit) + "DO `$`$ BEGIN RAISE EXCEPTION 'FASE972_ROLLBACK_SENTINEL'; END `$`$;`r`n" + $proposal.Substring($lastCommit)
$rollbackFile = Join-Path $testRoot '.proposal-rollback-generated.sql'
Set-Content -LiteralPath $rollbackFile -Value $rollbackSql -Encoding utf8
try {
  $output = & $PsqlPath -X -w -h $HostName -p $Port -U $UserName -d $rollbackDb -v ON_ERROR_STOP=1 -f $rollbackFile 2>&1
  $rollbackExit = $LASTEXITCODE
  if ($rollbackExit -eq 0 -or (($output | Out-String) -notmatch 'FASE972_ROLLBACK_SENTINEL')) { throw 'La falla inyectada no fue la que detuvo la transacción; no se puede afirmar el test de rollback.' }
} finally { Remove-Item -LiteralPath $rollbackFile -ErrorAction SilentlyContinue }
$rollbackCounts = (& $PsqlPath -X -w -h $HostName -p $Port -U $UserName -d $rollbackDb -A -t -c "SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','v','m') AND (c.relname LIKE 'catalogo_%' OR c.relname LIKE 'cotizacion%'))::text||'|'||(SELECT count(*) FROM public.permisos WHERE modulo IN ('catalogo','cotizaciones'))::text||'|'||(SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY(ARRAY[$functionNameSql]))::text" 2>$null).Trim()
$triggerAfterRollback = (& $PsqlPath -X -w -h $HostName -p $Port -U $UserName -d $rollbackDb -A -t -c "SELECT md5(pg_get_triggerdef(t.oid)) FROM pg_trigger t WHERE t.tgrelid='public.auditoria'::regclass AND t.tgname='auditoria_generar_notificacion' AND NOT t.tgisinternal" 2>$null).Trim()
$notifierAfterRollback = (& $PsqlPath -X -w -h $HostName -p $Port -U $UserName -d $rollbackDb -A -t -c "SELECT md5(pg_get_functiondef('public.notificar_evento_auditado()'::regprocedure))" 2>$null).Trim()
if ($LASTEXITCODE -ne 0 -or $rollbackCounts -ne '0|0|0' -or $triggerAfterRollback -ne $triggerBefore -or $notifierAfterRollback -ne $notifierBefore) { throw 'El rollback no restauró objetos, permisos, trigger o función previa.' }
Write-Host 'PASS: rollback transaccional de la propuesta.'

# Dos sesiones al mismo tiempo: clave de idempotencia y actualización optimista.
$logA=Join-Path $testRoot '.session-a.log'; $logB=Join-Path $testRoot '.session-b.log'
Remove-Item -LiteralPath $logA,$logB,"$logA.err","$logB.err" -ErrorAction SilentlyContinue
try {
  $common=@('-X','-w','-h',$HostName,'-p',"$Port",'-U',$UserName,'-d',$mainDb,'-v','ON_ERROR_STOP=1')
  $fileA='"'+(Join-Path $testRoot 'concurrent-create-a.sql')+'"'; $fileB='"'+(Join-Path $testRoot 'concurrent-create-b.sql')+'"'
  $a=Start-Process -FilePath $PsqlPath -ArgumentList ($common+@('-f',$fileA)) -PassThru -NoNewWindow -RedirectStandardOutput $logA -RedirectStandardError "$logA.err"
  $b=Start-Process -FilePath $PsqlPath -ArgumentList ($common+@('-f',$fileB)) -PassThru -NoNewWindow -RedirectStandardOutput $logB -RedirectStandardError "$logB.err"
  $a.WaitForExit(); $b.WaitForExit()
  $folioCheck=(& $PsqlPath @common -A -t -c "SELECT count(*)::text||'|'||count(DISTINCT folio)::text FROM public.cotizaciones WHERE clave_idempotencia IN ('30000000-0000-0000-0000-000000000097','30000000-0000-0000-0000-000000000098')" 2>$null).Trim()
  if ($LASTEXITCODE -ne 0 -or $folioCheck -ne '2|2' -or $a.ExitCode -ne 0 -or $b.ExitCode -ne 0) { throw 'Los folios concurrentes no son únicos.' }
  Write-Host 'PASS: dos sesiones concurrentes recibieron folios distintos.'
  $fileSame='"'+(Join-Path $testRoot 'concurrent-create.sql')+'"'
  $a=Start-Process -FilePath $PsqlPath -ArgumentList ($common+@('-f',$fileSame)) -PassThru -NoNewWindow -RedirectStandardOutput $logA -RedirectStandardError "$logA.err"
  $b=Start-Process -FilePath $PsqlPath -ArgumentList ($common+@('-f',$fileSame)) -PassThru -NoNewWindow -RedirectStandardOutput $logB -RedirectStandardError "$logB.err"
  $a.WaitForExit(); $b.WaitForExit()
  $count=(& $PsqlPath @common -A -t -c "SELECT count(*) FROM public.cotizaciones WHERE clave_idempotencia='30000000-0000-0000-0000-000000000099'" 2>$null).Trim()
  if ($LASTEXITCODE -ne 0 -or $count -ne '1' -or $a.ExitCode -ne 0 -or $b.ExitCode -ne 0) { throw 'La creación concurrente idempotente no convergió en un folio.' }
  Write-Host 'PASS: reintentos simultáneos con la misma clave generaron un registro.'
  $a=Start-Process -FilePath $PsqlPath -ArgumentList ($common+@('-f',(Join-Path $testRoot 'concurrent-save.sql'))) -PassThru -NoNewWindow -RedirectStandardOutput $logA -RedirectStandardError "$logA.err"
  $b=Start-Process -FilePath $PsqlPath -ArgumentList ($common+@('-f',(Join-Path $testRoot 'concurrent-save.sql'))) -PassThru -NoNewWindow -RedirectStandardOutput $logB -RedirectStandardError "$logB.err"
  $a.WaitForExit(); $b.WaitForExit()
  $versionNow=(& $PsqlPath @common -A -t -c "SELECT r.version_borrador FROM public.cotizacion_revisiones r JOIN public.cotizaciones q ON q.id=r.cotizacion_id WHERE q.clave_idempotencia='30000000-0000-0000-0000-000000000099' AND r.numero_revision=1" 2>$null).Trim()
  $exitCodes=@($a.ExitCode,$b.ExitCode); $successes=@($exitCodes | Where-Object { $_ -eq 0 }).Count
  if ($LASTEXITCODE -ne 0 -or $versionNow -ne '2' -or $successes -ne 1) { throw 'La edición optimista concurrente no rechazó exactamente una versión obsoleta.' }
  Write-Host 'PASS: control optimista concurrente (una actualización aceptada, una rechazada).'
} finally {
  Remove-Item -LiteralPath $logA,$logB,"$logA.err","$logB.err" -ErrorAction SilentlyContinue
}
Write-Host "PASS: pruebas locales listas en '$mainDb' y '$rollbackDb'. Bases conservadas para inspección; el script no las elimina."
