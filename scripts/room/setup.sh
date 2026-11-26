#!/usr/bin/env bash
# Agent room: setup. Makes sure the room's tools are on this machine. Run it by hand, from a platform's session-start hook, or from CI:
#   bash scripts/room/setup.sh
#
# Prints exactly one plain-text line per step: "room: <tool> ready|skipped|failed".
#   ready    the tool is there at the pinned version (already, or installed now)
#   skipped  a prerequisite is missing (no npm, no python3, no git), so nothing was tried
#   failed   the install ran and the tool is still not usable (or the step timed out)
# It is idempotent (run it as often as you like) and every step is guarded with `timeout`; the script always exits 0 so a bad
# network never blocks a session from starting. Details go to the log file only.
#
# The last step, `map`, is the Graphify code map of this repo. It prints "room: map ready|building|skipped":
#   ready     graphify-out/.room-meta.json names the commit HEAD is on (and graph.json is there)
#   building  a background build was just started, or one is already running (lock file graphify-out/.building)
#   skipped   graphify is not installed, or git cannot name HEAD
# The build (about a minute, AST only, no model) runs in the background so the script never waits for it; it logs to
# /tmp/room-map-build.log. Nothing under graphify-out/ is committed (it is in .gitignore). scripts/room/map-read.mjs
# tells an agent "still building" while the lock is held and the graph is not there yet.
#
# Ruflo (npm ruflo@3.80.8) is the room's task framework. It is an MCP server (`npx ruflo@3.80.8 mcp start`) or a CLI (`ruflo`).
#
# Every install runs with a scrubbed environment (SCRUB, below): npm and pip run the install scripts of the packages they fetch, and those
# must not see the session's keys (API keys, tokens...). What is kept is PATH, HOME, the locale, TMPDIR, the proxy and certificate
# variables, and npm's and pip's own settings (npm_config_*, NPM_CONFIG_*, PIP_*) unless the name says it holds a credential or the value
# is a URL with a password in it. The version checks (`ruflo --version`, `pip show`) run scrubbed too.

RUFLO_VERSION="3.80.8"
GRAPHIFY_VERSION="0.9.120"   # PyPI graphifyy
STEP_TIMEOUT=100            # seconds, for every step
MAP_TIMEOUT=600             # seconds, for the background map build
MAP_LOG=/tmp/room-map-build.log
MAP_DIR="graphify-out"      # relative to the repo root; written by `graphify extract`
MAP_LOCK="$MAP_DIR/.building"
MAP_META="$MAP_DIR/.room-meta.json"

cd "$(dirname "${BASH_SOURCE[0]}")/../.." 2>/dev/null || true
REPO="$(pwd)"
SELF="$REPO/scripts/room/setup.sh"

LOG="${TMPDIR:-/tmp}/room-setup.log"
# The background map job (`--build-map`, started by step_map) is this same script run again; it must not wipe the
# hook's log, so only a normal run truncates it. The job writes only to $MAP_LOG.
if [ "${1:-}" != "--build-map" ]; then
  : >"$LOG" 2>/dev/null || LOG=/dev/null
fi

# The command prefix that runs a program with only the variables an installer needs: `"${SCRUB[@]}" npm install ...`.
build_scrub() {
  local name value
  SCRUB=(env -i)
  while IFS= read -r name; do
    case "$name" in
      PATH | HOME | LANG | LC_* | TMPDIR | TERM) ;;
      HTTPS_PROXY | HTTP_PROXY | NO_PROXY | ALL_PROXY | https_proxy | http_proxy | no_proxy | all_proxy) ;;
      NODE_EXTRA_CA_CERTS | SSL_CERT_FILE | SSL_CERT_DIR | REQUESTS_CA_BUNDLE | CURL_CA_BUNDLE) ;;
      npm_config_* | NPM_CONFIG_* | PIP_*)
        # Their own settings (cache, proxy, certificates), but never one that holds a credential.
        case "$name" in
          *[Tt][Oo][Kk][Ee][Nn]* | *[Aa][Uu][Tt][Hh]* | *[Pp][Aa][Ss][Ss]* | *[Ss][Ee][Cc][Rr][Ee][Tt]* | *[Kk][Ee][Yy]* | *[Cc][Rr][Ee][Dd]*) continue ;;
        esac
        ;;
      *) continue ;;
    esac
    value="${!name}"
    case "$value" in *://*:*@*) continue ;; esac   # a URL with a password in it
    SCRUB+=("$name=$value")
  done < <(compgen -e)
}
build_scrub

say() { printf 'room: %s %s\n' "$1" "$2"; }
have() { command -v "$1" >/dev/null 2>&1; }
# True when the tool's --version output contains the pinned version.
reports() { # <tool> <version>
  have "$1" && timeout "$STEP_TIMEOUT" "${SCRUB[@]}" "$1" --version 2>/dev/null | grep -qF "$2"
}

ruflo_ready() {
  say ruflo ready
}

step_ruflo() {
  if reports ruflo "$RUFLO_VERSION"; then ruflo_ready; return; fi
  if ! have npm; then say ruflo skipped; return; fi
  timeout "$STEP_TIMEOUT" "${SCRUB[@]}" npm install -g "ruflo@${RUFLO_VERSION}" >>"$LOG" 2>&1
  if reports ruflo "$RUFLO_VERSION"; then ruflo_ready; else say ruflo failed; fi
}

graphify_ok() {
  "${SCRUB[@]}" python3 -m pip show graphifyy 2>/dev/null | grep -qx "Version: ${GRAPHIFY_VERSION}" && have graphify
}

step_graphify() {
  if ! have python3; then say graphify skipped; return; fi
  if graphify_ok; then say graphify ready; return; fi
  timeout "$STEP_TIMEOUT" "${SCRUB[@]}" python3 -m pip install --user "graphifyy==${GRAPHIFY_VERSION}" >>"$LOG" 2>&1
  if ! graphify_ok && grep -q 'externally-managed-environment' "$LOG" 2>/dev/null; then
    # A user-level install only; nothing under /usr is touched.
    timeout "$STEP_TIMEOUT" "${SCRUB[@]}" python3 -m pip install --user --break-system-packages \
      "graphifyy==${GRAPHIFY_VERSION}" >>"$LOG" 2>&1
  fi
  if graphify_ok; then say graphify ready; else say graphify failed; fi
}

# --- map: the Graphify code map, built in the background ---

# Where graphify is: on PATH, else the user-level install dir. Prints nothing when it is not there.
find_graphify() {
  if have graphify; then command -v graphify; return; fi
  [ -x "$HOME/.local/bin/graphify" ] && printf '%s\n' "$HOME/.local/bin/graphify"
}

# Names of the exported variables that hold an AI-provider key (or the Google credentials file). This is the same
# rule as `aiKeyFreeEnv` in scripts/room/map-read.mjs; keep the two in step.
ai_key_names() {
  compgen -e | grep -Ei -e '(^|_)(GEMINI|GOOGLE|GROQ|OPENROUTER|OPENAI|ANTHROPIC|MISTRAL|COHERE|DEEPSEEK|XAI|TOGETHER|FIREWORKS)_?API_KEY$' \
    -e '^GOOGLE_APPLICATION_CREDENTIALS$'
}

# True when the lock file names a process that is still alive (a lock left by a dead build does not count).
map_building() {
  local pid
  pid="$(cat "$MAP_LOCK" 2>/dev/null)" || return 1
  case "$pid" in '' | *[!0-9]*) return 1 ;; esac
  kill -0 "$pid" 2>/dev/null
}

# The commit graphify-out/.room-meta.json says the map was built from (empty when there is no usable meta file).
map_commit() {
  sed -n 's/.*"commit" *: *"\([0-9a-fA-F]*\)".*/\1/p' "$MAP_META" 2>/dev/null | head -n 1
}

# The background job: `bash setup.sh --build-map <sha>`. Builds, records the meta file on success, always drops the lock.
build_map() { # <sha>
  local sha="$1" bin name stamp
  local -a unset_keys=()
  mkdir -p "$MAP_DIR" || return 1
  printf '%s\n' "$$" >"$MAP_LOCK"   # our own pid (the starter wrote one too, in case this process is not the one it launched)
  trap 'rm -f "$MAP_LOCK"' EXIT
  bin="$(find_graphify)" || true
  [ -n "$bin" ] || return 1
  # Graphify picks a model backend from any API key it finds, and falls back to a local model CLI when it finds none; --code-only never
  # calls one. Three layers: --code-only, the AI keys removed, and GRAPHIFY_BACKEND=none (Graphify's own switch that turns every model
  # backend off, so that fallback cannot happen either; graphifyy 0.9.120, llm.py `_graphify_backend_setting`). Keep map-read.mjs in step.
  while IFS= read -r name; do unset_keys+=(-u "$name"); done < <(ai_key_names)
  printf '%s map build started for %s\n' "$(date -u +%FT%TZ)" "$sha" >>"$MAP_LOG"
  if timeout "$MAP_TIMEOUT" env "${unset_keys[@]}" GRAPHIFY_BACKEND=none "$bin" extract "$REPO" --code-only >>"$MAP_LOG" 2>&1 && [ -s "$MAP_DIR/graph.json" ]; then
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf '{"commit":"%s","builtAt":"%s"}\n' "$sha" "$stamp" >"$MAP_META.tmp" && mv -f "$MAP_META.tmp" "$MAP_META"
    printf '%s map build finished for %s\n' "$stamp" "$sha" >>"$MAP_LOG"
  else
    printf '%s map build failed for %s\n' "$(date -u +%FT%TZ)" "$sha" >>"$MAP_LOG"
  fi
  rm -f "$MAP_META.tmp"
}

step_map() {
  local head
  if [ -z "$(find_graphify)" ]; then say map skipped; return; fi
  head="$(git -C "$REPO" rev-parse HEAD 2>/dev/null)" || head=""
  if [ -z "$head" ]; then say map skipped; return; fi
  if [ "$(map_commit)" = "$head" ] && [ -s "$MAP_DIR/graph.json" ]; then say map ready; return; fi
  if map_building; then say map building; return; fi
  # Start the build and return at once: detached from this shell's session, no input, all output to the log.
  mkdir -p "$MAP_DIR" 2>/dev/null
  : >"$MAP_LOG" 2>/dev/null || true
  if have setsid; then
    setsid nohup bash "$SELF" --build-map "$head" </dev/null >>"$MAP_LOG" 2>&1 &
  else
    nohup bash "$SELF" --build-map "$head" </dev/null >>"$MAP_LOG" 2>&1 &
  fi
  printf '%s\n' "$!" >"$MAP_LOCK" 2>/dev/null   # so the next session sees "building" even in the first instant
  disown 2>/dev/null || true
  say map building
}

# The pre-push guard: scripts/room/hooks/pre-push copied into this checkout's hooks folder (the path git names, never assumed),
# mode 755. Prints "room: guard ready|skipped|failed". It is skipped when core.hooksPath is set, because git would then never read the file.
step_guard() {
  local src="$REPO/scripts/room/hooks/pre-push" dir
  if [ ! -f "$src" ]; then say guard skipped; return; fi
  if [ -n "$(git -C "$REPO" config --get core.hooksPath 2>/dev/null)" ]; then
    echo "room: core.hooksPath is set, so git would not read the pre-push guard; unset it" >&2
    say guard skipped
    return
  fi
  dir="$(git -C "$REPO" rev-parse --git-path hooks 2>/dev/null)" || dir=""
  if [ -z "$dir" ]; then say guard skipped; return; fi
  case "$dir" in /*) ;; *) dir="$REPO/$dir" ;; esac
  if mkdir -p "$dir" && cp "$src" "$dir/pre-push" && chmod 755 "$dir/pre-push"; then say guard ready; else say guard failed; fi
}

if [ "${1:-}" = "--build-map" ]; then
  build_map "${2:-}"
  exit 0
fi

step_guard
step_ruflo
step_graphify
step_map

exit 0
