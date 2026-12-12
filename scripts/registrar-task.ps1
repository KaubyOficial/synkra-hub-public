<#
  registrar-task.ps1 - registra (ou refaz) a tarefa agendada SynkraAutopilot (Epico 02, story 02.1).

  O daemon do autopilot roda sempre que o PC estiver ligado, sem janela, e NAO e filho de nenhuma
  sessao do Claude Code (NFR4). Mesmo esquema do TokenWatchdog:
    gatilho  no logon do usuario
    acao     pythonw.exe -m autopilot daemon   (cwd = synkra-hub)
    limites  ExecutionTimeLimit PT0S (sem as 72 h padrao) - IgnoreNew - reinicio em falha 1 min x3
    energia  roda na bateria e nao para quando sai da tomada

  Idempotente: rodar de novo apaga e recria a tarefa com os mesmos parametros.
  Seguro: se estado\controle.json nao existe, ele nasce com "pausado": true -> o daemon sobe, sonda,
  mas NAO dispara nada ate alguem rodar `python -m autopilot retomar`.

  Uso (PowerShell, sem admin):
    powershell -NoProfile -File scripts\registrar-task.ps1            # registra e inicia
    powershell -NoProfile -File scripts\registrar-task.ps1 -SemIniciar
    powershell -NoProfile -File scripts\registrar-task.ps1 -Remover   # para a tarefa e apaga
#>
[CmdletBinding()]
param(
  [switch]$Remover,
  [switch]$SemIniciar
)
$ErrorActionPreference = 'Stop'

$nome = 'SynkraAutopilot'
$hub = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$estado = Join-Path $hub 'estado'

$existe = Get-ScheduledTask -TaskName $nome -ErrorAction SilentlyContinue
if ($existe) {
  Stop-ScheduledTask -TaskName $nome -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $nome -Confirm:$false
  Write-Output "tarefa $nome antiga removida"
}
if ($Remover) {
  Write-Output "ok: $nome removida (o daemon que estiver no ar sai com: python -m autopilot parar)"
  exit 0
}

# o Python do sistema (o mesmo do comando); pythonw = sem console
$py = (Get-Command python.exe -ErrorAction SilentlyContinue).Source
if (-not $py) { throw 'python.exe nao achado no PATH' }
$pyw = Join-Path (Split-Path -Parent $py) 'pythonw.exe'
if (-not (Test-Path $pyw)) { throw "pythonw.exe nao achado ao lado de $py" }
$versao = & $py -c "import sys; print(sys.version_info[:2] >= (3, 14))"
if ($versao -ne 'True') { throw "$py nao e o Python 3.14+ do comando" }

# controle.json: nasce PAUSADO (reiniciar o PC nunca liga o disparo sozinho)
New-Item -ItemType Directory -Force -Path $estado | Out-Null
$controle = Join-Path $estado 'controle.json'
if (-not (Test-Path $controle)) {
  $agora = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
  $json = '{"pausado": true, "por": "registrar-task.ps1 (nasce pausado)", "quando": "' + $agora + '"}'
  [System.IO.File]::WriteAllText($controle, $json, (New-Object System.Text.UTF8Encoding($false)))
  Write-Output "controle.json criado PAUSADO"
} else {
  Write-Output "controle.json mantido: $([System.IO.File]::ReadAllText($controle))"
}

$acao = New-ScheduledTaskAction -Execute $pyw -Argument '-m autopilot daemon' -WorkingDirectory $hub
$gatilho = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$config = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
$quem = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $nome -Action $acao -Trigger $gatilho -Settings $config -Principal $quem `
  -Description 'Synkra Hub autopilot: o orquestrador dos canais (docs/autopilot). Para: python -m autopilot parar' | Out-Null
Write-Output "tarefa $nome registrada: $pyw -m autopilot daemon (cwd $hub)"

if (-not $SemIniciar) {
  Start-ScheduledTask -TaskName $nome
  Start-Sleep -Seconds 4
  $i = Get-ScheduledTaskInfo -TaskName $nome
  Write-Output ("iniciada: estado {0} - ultimo resultado 0x{1:X}" -f (Get-ScheduledTask -TaskName $nome).State, $i.LastTaskResult)
}
