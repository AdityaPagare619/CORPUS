# corpus-sh.ps1 — CORPUS shell hook for PowerShell. no external runtime. no network. Background append to ~/.corpus/queue.jsonl.
# Strips secrets. Only captures allowlisted commands.
# Dot-source:  . .\corpus-sh.ps1
# Then call:   Corpus-Capture -Command $cmd -Output $out -ExitCode $LASTEXITCODE

$script:CorpusHome = if ($env:CORPUS_HOME) { $env:CORPUS_HOME } else { Join-Path $HOME ".corpus" }
$script:CorpusQueue = Join-Path $script:CorpusHome "queue.jsonl"

$script:CorpusAllowlist = @(
  'hdfs','hive','spark-submit','python','python3','pytest',
  'mysql','psql','javac','java','git','docker','awk','grep'
)

function Corpus-StripSecrets([string]$Text) {
  if ($null -eq $Text) { return '' }
  $t = $Text
  $t = $t -replace 'AKIA[0-9A-Za-z]{16}', '[REDACTED:aws_key]'
  $t = $t -replace '(gh[pousr]_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,})', '[REDACTED:github]'
  $t = $t -replace 'sk-[A-Za-z0-9_-]{20,}', '[REDACTED:openai]'
  $t = $t -replace 'AIza[0-9A-Za-z_-]{30,}', '[REDACTED:gemini]'
  $t = $t -replace '(Bearer\s+)[0-9A-Za-z._-]+', '$1[REDACTED:bearer]'
  $t = $t -replace '(([A-Za-z0-9_]*(PASSWORD|TOKEN|KEY|SECRET)[A-Za-z0-9_]*)\s*=\s*)("[^"]*"|''[^'']*''|[^\s"'']+)', '$1[REDACTED:env_secret]'
  return $t
}

function Corpus-JsonEscape([string]$Text) {
  if ($null -eq $Text) { return '' }
  $bs = [char]92
  $q  = [char]34
  $t = $Text.Replace([string]$bs, ([string]$bs + [string]$bs))   # \ -> \\
  $t = $t.Replace([string]$q, ([string]$bs + [string]$q))        # " -> \"
  $t = $t.Replace("`t", ([string]$bs + 't'))
  $t = $t.Replace("`r", ([string]$bs + 'r'))
  $t = $t.Replace("`n", ([string]$bs + 'n'))
  return $t
}

function Corpus-Capture {
  param([string]$Command, [string]$Output = '', [int]$ExitCode = 0)

  $first = ($Command.Trim() -split '\s+',2)[0]
  if ($script:CorpusAllowlist -notcontains $first) { return }

  if (-not (Test-Path $script:CorpusHome)) { New-Item -ItemType Directory -Path $script:CorpusHome -Force | Out-Null }

  $safeCmd = Corpus-StripSecrets $Command
  $safeOut = Corpus-StripSecrets $Output
  $evidence = if ($ExitCode -eq 0) { 'proof' } else { 'none' }
  $ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()

  $escCmd = Corpus-JsonEscape $safeCmd
  $escOut = Corpus-JsonEscape $safeOut
  $nl = [string][char]92 + 'n'   # literal \n inside JSON string
  $text = "$escCmd$nl$escOut"
  $q = [string][char]34

  $line = '{"kind":"log","title":"shell","text":"TEXT","source":"shell","evidence":"EV","meta":{"exitCode":EXIT,"redactionsCount":0,"capturedAtUnix":TS}}'
  $line = $line.Replace('TEXT', $text).Replace('EV', $evidence).Replace('EXIT', "$ExitCode").Replace('TS', "$ts")

  $job = { param($q2, $l) Add-Content -Path $q2 -Value $l -Encoding utf8 }
  Start-Job -ScriptBlock $job -ArgumentList $script:CorpusQueue, $line | Out-Null
}
