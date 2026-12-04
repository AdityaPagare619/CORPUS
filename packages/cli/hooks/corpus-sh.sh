#!/bin/sh
# corpus-sh.sh — CORPUS shell hook. no external runtime. no network. Background append to ~/.corpus/queue.jsonl.
# Strips secrets. Only captures allowlisted commands. Safe to source from bash/zsh/sh.
# Source:  . /path/to/corpus-sh.sh
# Capture: call `corpus_capture "$cmd" "$output" "$exit_code"` from PROMPT_COMMAND / precmd, or manually.

CORPUS_HOME="${CORPUS_HOME:-$HOME/.corpus}"
CORPUS_QUEUE="$CORPUS_HOME/queue.jsonl"

# --- allowlisted commands (leading word) ---
corpus_allowlist() {
  case "$1" in
    hdfs|hive|spark-submit|python|python3|pytest|mysql|psql|javac|java|git|docker|awk|grep) return 0 ;;
    *) return 1 ;;
  esac
}

# --- strip secrets from stdin -> stdout (sed; no external runtime) ---
corpus_strip_secrets() {
  sed -E \
    -e 's/AKIA[0-9A-Za-z]{16}/[REDACTED:aws_key]/g' \
    -e 's/(gh[pousr]_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,})/[REDACTED:github]/g' \
    -e 's/sk-[A-Za-z0-9_-]{20,}/[REDACTED:openai]/g' \
    -e 's/AIza[0-9A-Za-z_-]{30,}/[REDACTED:gemini]/g' \
    -e 's/(Bearer[[:space:]]+)[0-9A-Za-z._-]+/\1[REDACTED:bearer]/g' \
    -e 's/(([A-Za-z0-9_]*(PASSWORD|TOKEN|KEY|SECRET)[A-Za-z0-9_]*)[[:space:]]*=[[:space:]]*)("[^"]*"|'"'"'[^'"'"']*'"'"'|[^[:space:]"'"'"']+)/\1[REDACTED:env_secret]/g'
}

# --- minimal JSON string escape (no external runtime) ---
corpus_json_escape() {
  # escape backslash, quote, tab/CR, then join lines with literal \n
  printf '%s' "$1" \
    | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/\\t/g' -e 's/\r/\\r/g' \
    | awk 'BEGIN{ORS="";RS="\n"} { if(NR>1) printf "\\n"; printf "%s", $0 }'
}

corpus_capture() {
  cmd="$1"; output="$2"; code="${3:-0}"

  # allowlist on leading word
  first=$(printf '%s' "$cmd" | sed -E 's/^[[:space:]]*([A-Za-z0-9_./-]+).*/\1/')
  corpus_allowlist "$first" || return 0

  mkdir -p "$CORPUS_HOME" 2>/dev/null

  safe_cmd=$(printf '%s' "$cmd" | corpus_strip_secrets)
  safe_out=$(printf '%s' "$output" | corpus_strip_secrets)

  evidence="none"
  [ "$code" = "0" ] && evidence="proof"

  ts=$(date +%s 2>/dev/null || echo 0)

  esc_cmd=$(corpus_json_escape "$safe_cmd")
  esc_out=$(corpus_json_escape "$safe_out")

  # Strict NormalizedItem only: no extra top-level `ts` (server assigns time).
  # The daemon adds a deterministic idemKey when draining.
  line="{\"kind\":\"log\",\"title\":\"shell\",\"text\":\"$esc_cmd\\n$esc_out\",\"source\":\"shell\",\"evidence\":\"$evidence\",\"meta\":{\"exitCode\":$code,\"redactionsCount\":0,\"capturedAtUnix\":$ts}}"

  # background append (non-blocking), no external runtime, no network
  ( printf '%s\n' "$line" >> "$CORPUS_QUEUE" ) &
}

# bash: capture last command + output via a DEBUG trap is complex; provide manual hook.
# Minimal PROMPT_COMMAND integration for bash:
corpus_prompt_command() {
  rc=$?
  cmd=$(history 1 2>/dev/null | sed -E 's/^[[:space:]]*[0-9]+[[:space:]]+//')
  [ -n "$cmd" ] && corpus_capture "$cmd" "" "$rc"
}
