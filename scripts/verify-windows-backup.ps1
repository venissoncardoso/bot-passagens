# PowerShell 7 no Windows. A chave nunca é passada na linha de comando.
param(
    [Parameter(Mandatory)][string]$Archive,
    [Parameter(Mandatory)][string]$KeyFile,
    [string]$Destination
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Execute no perfil do Windows que protegeu esta chave.' }
$source = (Resolve-Path -LiteralPath $Archive).Path
if ([IO.Path]::GetExtension($source) -cne '.radar') { throw 'Selecione um pacote .radar.' }
$options = [Diagnostics.ProcessStartInfo]::new()
$options.FileName = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$options.UseShellExecute = $false
$options.CreateNoWindow = $true
$options.ArgumentList.Add((Join-Path $PSScriptRoot '../src/verify-backup.js'))
$options.ArgumentList.Add($source)
if ($Destination) {
    $options.ArgumentList.Add($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination))
} else {
    $options.ArgumentList.Add('--drill')
}
$protected = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $KeyFile).Path)
$bytes = [Security.Cryptography.ProtectedData]::Unprotect($protected,$null,'CurrentUser')
try {
    $options.Environment['BACKUP_KEY_HEX'] = [Text.Encoding]::ASCII.GetString($bytes)
    $child = [Diagnostics.Process]::Start($options)
    $child.WaitForExit()
    if ($child.ExitCode -ne 0) { throw 'A verificação do backup falhou.' }
} finally {
    [Array]::Clear($bytes,0,$bytes.Length)
    [void]$options.Environment.Remove('BACKUP_KEY_HEX')
    if ($child) { $child.Dispose() }
}
