#!/usr/bin/env bash
# ChromaType Bash Corpus: CI release script, conditionals, loops, quoting, expansions, & pipes
set -euo pipefail

readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export NODE_ENV="production"
export CHROMATYPE_THEME="${CHROMATYPE_THEME:-default}"

DEFAULT_PORT=4173
MAX_RETRIES=3
LANGUAGES=("typescript" "json" "html" "python" "css" "sql" "bash")

log_info() {
  local level="$1"
  local message="$2"
  printf '[%s] %s\n' "$level" "$message" >&2
}

check_dependency() {
  local bin_name="$1"
  if ! command -v "$bin_name" >/dev/null 2>&1; then
    log_info "ERROR" "Missing required binary: ${bin_name}"
    return 1
  fi
  return 0
}

build_all_fonts() {
  local out_dir="${1:-dist}"
  local count=0
  mkdir -p "$out_dir"

  for lang in "${LANGUAGES[@]}"; do
    # Inline comment with apostrophe: don't break on "quotes" or $VAR
    if [[ "$lang" == "typescript" || "$lang" == "json" ]]; then
      log_info "INFO" "Compiling core language: $lang"
    elif [[ -n "$lang" ]]; then
      log_info "INFO" "Compiling extended language: ${lang}"
    else
      continue
    fi
    count=$((count + 1))
  done

  echo "Total languages queued: ${count} of ${#LANGUAGES[@]}"
}

resolve_mode() {
  local mode="${1:-release}"
  case "$mode" in
    dev|development)
      echo "http://127.0.0.1:${DEFAULT_PORT}"
      ;;
    ci|test)
      pnpm run preflight && pnpm run benchmark --all
      ;;
    release)
      pnpm run build && pnpm run build:font
      ;;
    *)
      log_info "WARN" "Unknown mode: $mode (falling back to help)"
      return 2
      ;;
  esac
}

run_with_retry() {
  local attempt=1
  while [[ $attempt -le $MAX_RETRIES ]]; do
    if "$@"; then
      return 0
    fi
    log_info "WARN" "Attempt ${attempt}/${MAX_RETRIES} failed; retrying..."
    sleep 1
    attempt=$((attempt + 1))
  done
  return 1
}

# Quoting, escapes, non-comment hashes, pipes, redirects, and flags
LITERAL_SINGLE='no expansion for $USER or ${HOME} or # hash'
DOUBLE_INTERP="hello $USER from ${HOME:-/tmp} with \"escaped\" quotes # not a comment"
STRIPPED_PREFIX="${SCRIPT_DIR#*/code/}"
STRIPPED_SUFFIX="${SCRIPT_DIR%%/*}"
ARRAY_LEN="${#LANGUAGES[@]}"
HEX_COLOR="#1a1b26"

grep --color=never -E '^(export|readonly)' "$0" | sort -u | head -n 10 > /tmp/vars.txt
find ./dist -maxdepth 1 -name '*.woff2' -print0 | xargs -0 ls -lh 2>&1 || true

# Process substitution, subshell, and background jobs
diff -u <(printf '%s\n' "${LANGUAGES[@]}") <(printf '%s\n' "typescript" "json") || true
if [ -f "package.json" ] && [ ! -d "missing_dir" ]; then
  node --version
fi

main() {
  check_dependency "node" || exit 1
  check_dependency "pnpm" || exit 1
  build_all_fonts "${1:-dist}"
  resolve_mode "${2:-ci}"
}

main "$@"
