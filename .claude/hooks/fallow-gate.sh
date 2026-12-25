#!/usr/bin/env bash
set -euo pipefail

# Adapted from fallow setup-hooks to prefer the project CLI.
# Installer version: 2.96.0
# Requires bash and jq. On Windows run via git-bash or WSL.
# Blocks Claude Code git commit and git push when fallow audit returns verdict fail.
# Runtime errors fail open with a single stderr notice so skips stay visible.
#
# The project configuration requires Fallow 4. Set FALLOW_GATE_MIN_VERSION
# to override the default floor or to an empty string to disable it.
# Floor comparison uses `sort -V`; GNU and BSD agree on plain semver but
# diverge on prereleases (BSD sorts `2.48.0-alpha.1` ABOVE `2.48.0`, GNU below).
# If you set a prerelease floor explicitly, verify the behavior on the target OS.

if ! command -v jq >/dev/null 2>&1; then
  echo "fallow-gate: jq not on PATH, skipping audit." >&2
  exit 0
fi

INPUT="$(cat)"
CMD="$(jq -r '.tool_input.command // empty' <<<"$INPUT")"

if ! printf '%s\n' "$CMD" | grep -Eq '(^|[[:space:];|&()])git[[:space:]]+(commit|push)([[:space:]]|$)'; then
  exit 0
fi

# Audit from the project root even when the command starts in a subdirectory.
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
MIN_VERSION="${FALLOW_GATE_MIN_VERSION-4.0.0}"
RUNNER=()
BIN_DESC=""

select_fallow() {
  local output name lower
  output=$("$@" --version 2>/dev/null) || return 1
  read -r name VERSION _ <<<"$output"
  [[ "$name" == fallow && -n "$VERSION" ]] || return 1
  BIN_DESC="$*"
  if [[ -n "$MIN_VERSION" ]]; then
    lower=$(printf '%s\n%s\n' "$MIN_VERSION" "$VERSION" | sort -V | head -n1)
    [[ "$lower" == "$MIN_VERSION" ]] || return 1
  fi
  RUNNER=("$@")
}

if [[ -x node_modules/.bin/fallow ]]; then
  select_fallow node_modules/.bin/fallow || true
fi
if (( ! ${#RUNNER[@]} )) && command -v fallow >/dev/null 2>&1; then
  select_fallow "$(command -v fallow)" || true
fi
if (( ! ${#RUNNER[@]} )) && [[ -z "$BIN_DESC" ]] && command -v npx >/dev/null 2>&1; then
  select_fallow npx --no-install fallow || true
fi
if (( ! ${#RUNNER[@]} )); then
  if [[ -n "$BIN_DESC" ]]; then
    echo "fallow-gate: blocked: need Fallow $MIN_VERSION or newer. Run bun install --frozen-lockfile or update Fallow on PATH." >&2
    exit 2
  fi
  echo "fallow-gate: no working Fallow found, skipping audit." >&2
  exit 0
fi

TMP_JSON="$(mktemp)"
TMP_ERR="$(mktemp)"
cleanup() {
  rm -f "$TMP_JSON" "$TMP_ERR"
}
trap cleanup EXIT

if "${RUNNER[@]}" audit --format json --quiet --explain --gate-marker agent >"$TMP_JSON" 2>"$TMP_ERR"; then
  STATUS=0
else
  STATUS=$?
fi

VERDICT="$(jq -r '.verdict // empty' <"$TMP_JSON" 2>/dev/null || true)"
IS_ERROR="$(jq -r '.error // false' <"$TMP_JSON" 2>/dev/null || echo false)"

if [ "$VERDICT" = "fail" ]; then
  echo "fallow-gate: blocked by fallow ${VERSION:-unknown} at $BIN_DESC" >&2
  cat "$TMP_JSON" >&2
  exit 2
fi

if [ "$STATUS" -eq 2 ] || [ "$IS_ERROR" = "true" ]; then
  MSG="$(jq -r '.message // empty' <"$TMP_JSON" 2>/dev/null || true)"
  if [ -n "$MSG" ]; then
    echo "fallow-gate: fallow audit runtime error ($MSG), skipping." >&2
  else
    echo "fallow-gate: fallow audit runtime error, skipping." >&2
  fi
  exit 0
fi

if [ "$STATUS" -ne 0 ]; then
  ERR_LINE="$(sed -n '1p' "$TMP_ERR" 2>/dev/null || true)"
  if [ -n "$ERR_LINE" ]; then
    echo "fallow-gate: fallow audit exited $STATUS ($ERR_LINE), skipping." >&2
  else
    echo "fallow-gate: fallow audit exited $STATUS, skipping." >&2
  fi
  exit 0
fi

exit 0
