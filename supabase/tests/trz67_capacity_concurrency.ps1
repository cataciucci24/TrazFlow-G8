param([Parameter(Mandatory = $true)][string]$Database)
$ErrorActionPreference = 'Stop'
if ($Database -notmatch '^trazflow_trz67_[a-zA-Z0-9_]+$') { throw 'Use una base aislada trazflow_trz67_*.' }
$container = 'supabase_db_TrazFlow-G8'
$company = [guid]::NewGuid().ToString()
$manager = [guid]::NewGuid().ToString()
$location = [guid]::NewGuid().ToString()
function Sql([string]$statement) {
  $result = docker exec $container psql -X -q -v ON_ERROR_STOP=1 -U postgres -d $Database -At -c $statement 2>&1
  if ($LASTEXITCODE -ne 0) { throw ($result -join "`n") }
  return ($result -join "`n")
}
Sql "insert into auth.users(id,email) values ('$manager','$manager@test.local'); insert into public.companies(id,name) values ('$company','TRZ67 concurrency'); insert into public.users(id,company_id,name,email,role) values ('$manager','$company','Manager','$manager@test.local','logistics_manager'); insert into public.warehouses(company_id,code,name,layout) values ('$company','RACE','Race',jsonb_build_array(jsonb_build_object('label','Sector'))); insert into public.warehouse_locations(id,company_id,warehouse_code,code,aisle) values ('$location','$company','RACE','RACE','A');" | Out-Null
function Start-Session([string]$statement) {
  Start-Job -ArgumentList $container,$Database,$statement -ScriptBlock {
    param($container,$database,$sql)
    $output = docker exec $container psql -X -q -v ON_ERROR_STOP=1 -U postgres -d $database -At -c $sql 2>&1
    [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = ($output -join "`n") }
  }
}
$prefix = "set role authenticated; select set_config('request.jwt.claim.sub','$manager',false);"
$first = Start-Session "$prefix begin; select public.update_location_capacity('$location',4,null); select pg_sleep(4); commit;"
Start-Sleep -Seconds 1
$second = Start-Session "$prefix select public.update_location_capacity('$location',5,null);"
$a = $first | Wait-Job | Receive-Job
$b = $second | Wait-Job | Receive-Job
if ($a.ExitCode -ne 0 -or $b.ExitCode -eq 0 -or $b.Output -notmatch 'capacidad cambio') { throw "Concurrencia: $($a.Output) / $($b.Output)" }
if ((Sql "select capacity=4 from public.warehouse_locations where id='$location';").Trim() -ne 't') { throw 'Capacidad final incorrecta.' }
Write-Output 'PASS: dos sesiones, valor esperado NULL y conflicto concurrente.'
$first = Start-Session "$prefix begin; select * from public.generate_warehouse_locations('RACE',jsonb_build_array(jsonb_build_object('label','Sector')),jsonb_build_array(jsonb_build_object('code','GENERATED','aisle','B','capacity',2))); select pg_sleep(4); commit;"
Start-Sleep -Seconds 1
$second = Start-Session "$prefix update public.warehouses set layout=jsonb_build_array(jsonb_build_object('label','A'),jsonb_build_object('label','B')) where company_id='$company' and code='RACE';"
$a = $first | Wait-Job | Receive-Job
$b = $second | Wait-Job | Receive-Job
if ($a.ExitCode -ne 0 -or $b.ExitCode -eq 0 -or $b.Output -notmatch 'cantidad de niveles') { throw "Bloqueo del generador: $($a.Output) / $($b.Output)" }
if ((Sql "select capacity=2 from public.warehouse_locations where company_id='$company' and code='GENERATED';").Trim() -ne 't') { throw 'Generacion concurrente incorrecta.' }
Write-Output 'PASS: generador bloquea cambios de cantidad de niveles.'
