#!/usr/bin/env bash
# One-command start for the julia-studyfox web app (macOS and Linux, Bash 3.2+).
# Runs the app as a background service that survives closing the terminal; see ./start-gizmo.sh -h.
set -euo pipefail

START_VERSION="2.2.0"
# DAZ_APP_PORT exists for tests; browser data lives per address, so keep the default for real use.
APP_PORT="${DAZ_APP_PORT:-5173}"
PORT_TRIES=10
APP_URL="http://localhost:${APP_PORT}"

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$repo_root"

script_cmd="./start-gizmo.sh"
# shellcheck source=scripts/lib/setup.sh
source scripts/lib/setup.sh

service_main="scripts/dev-service/main.ts"
service_log="data/.run/service/service.log"
debug=0
verbose=0
force_install=0
show_help=0
full_help=0
foreground=0
prepare_only=0
skip_alias=0
bootstrap_ran=0
subcommand=""
sub_args=()
dev_args=()

print_help() {
  printf 'Usage: ./start-gizmo.sh [command] [options] [-- vite-options]\n\n'
  printf '%sjulia-studyfox start %s: bootstrap when needed, then run the web app as a background service%s\n\n' \
    "$c_cyan" "$START_VERSION" "$c_reset"
  printf '%sQUICK START%s\n' "$c_bold" "$c_reset"
  printf '  ./start-gizmo.sh                   # check tools, install deps if they changed, run in the background, open %s\n' "$APP_URL"
  printf '  ./start-gizmo.sh status            # is it running, pending restarts, new card files\n'
  printf '  ./start-gizmo.sh restart           # restart the dev server and report each step and the result\n'
  printf '  ./start-gizmo.sh restart --service # relaunch the whole service after its scripts changed\n'
  printf '  ./start-gizmo.sh logs -f           # follow the service log\n'
  printf '  ./start-gizmo.sh stop              # stop the service\n'
  printf '  ./start-gizmo.sh stop && ./start-gizmo.sh # clean stop, then fresh start\n'
  printf '  ./start-gizmo.sh --foreground      # run attached to this terminal (Ctrl+C stops it)\n'
  printf '  ./start-gizmo.sh -- --no-open      # start without opening a browser\n\n'
  printf '%sCOMMANDS%s\n' "$c_bold" "$c_reset"
  printf '  status | stop | logs [-f] [-n N] [--errors] | skip (cancel a restart countdown)\n'
  printf '  restart [--no-wait] [--service]    dev server now, waits and reports (--no-wait returns at once)\n\n'
  printf '%sOPTIONS%s\n' "$c_bold" "$c_reset"
  printf '  --foreground    Do not detach; the service stops with this terminal command\n'
  printf '  --install       Run npm install even when dependencies look current\n'
  printf '  --no-alias      Do not add or fix the gizmo, studyfox or sf shell aliases\n'
  printf '  --verbose       Log every watched file decision to %s\n' "$service_log"
  printf '  -v, --version   Print the script version\n'
  printf '  -h, --help      Show this help (add --full for the full guide)\n'
  printf '  -debug, debug   Debug report on stderr at the end (paths, Node, service state, port owner, log tail);\n'
  printf '                  a new service also logs timings, HTTP and state changes\n'
  if [[ $full_help -eq 0 ]]; then
    printf '\n%sRun ./start-gizmo.sh -h --full for details, troubleshooting, privacy and exit status.%s\n' \
      "$c_dim" "$c_reset"
    return
  fi
  printf '\n%sDETAILS%s\n' "$c_bold" "$c_reset"
  printf '  Node comes from .nvmrc. If the active Node major differs, nvm selects it and installs it\n'
  printf '  when missing. npm install runs only when node_modules is missing or a package.json,\n'
  printf '  package-lock.json, the Node major or the platform changed since the last bootstrap.\n'
  printf '  The fingerprint lives in %s.\n' "$stamp_file"
  printf '  Before opening the browser the script checks that the address really serves julia-studyfox.\n'
  printf '  A running service that does not (old version, crashed dev server) is stopped and restarted.\n'
  printf '  When port %s is taken by something else, the next free port is used with a warning:\n' "$APP_PORT"
  printf '  browser data (IndexedDB) is per address, so the app on another port starts empty.\n'
  printf '  Every start reports the gizmo, studyfox and sf aliases: all good, added, fixed or left alone.\n'
  printf '  The service runs in its own session, so closing the terminal does not stop it. It watches\n'
  printf '  the repository: source edits hot-reload through Vite; a changed package.json, lockfile or\n'
  printf '  Vite/TypeScript config restarts the dev server (running npm install first when needed).\n'
  printf '  Before a restart the web UI shows a 60 second notice with Restart now and Skip buttons\n'
  printf '  (or use ./start-gizmo.sh restart and ./start-gizmo.sh skip). With no UI tab open it restarts right away.\n'
  printf '  ./start-gizmo.sh restart prints what runs and what is pending, each step with its time (stopping,\n'
  printf '  npm install, starting), then checks that the address serves the app: ✓ or ✗ with the log tail.\n'
  printf '  After a restart the web UI shows a short "restarted" notice with a Refresh page button.\n'
  printf '  status checks the address really serves the app and lists what needs attention. stop reports each\n'
  printf '  step, forces a service that ignores SIGTERM for 20 s (DAZ_STOP_TIMEOUT_SECONDS) and checks the port is free.\n'
  printf '  logs --errors shows only the lines that look like problems since the service started.\n'
  printf '  When the app does not start, the log is diagnosed and only a fix that can work is tried: the next port\n'
  printf '  when the port is taken, npm install once when packages are missing, one retry for a crash. Otherwise it\n'
  printf '  stops with the reason, what to do and the log lines with errors first.\n'
  printf '  New or changed files in data/bundles and data/backups are detected, counted (decks and\n'
  printf '  cards only) and announced in the web UI; nothing is imported without your confirmation.\n'
  printf '  Changes to ./start-gizmo.sh, .nvmrc or scripts/dev-service need a service relaunch: the web UI notice\n'
  printf '  offers Restart service, Later (1 hour) and Dismiss, or run ./start-gizmo.sh restart --service. The new\n'
  printf '  code must load first, otherwise the old service keeps running; output goes to data/.run/service/relaunch.log.\n'
  printf '  Environment: DAZ_SERVICE_COUNTDOWN_SECONDS (default 60), DAZ_RESTART_TIMEOUT_SECONDS (default 180,\n'
  printf '  how long restart waits), BROWSER=none (no browser).\n'
  printf '  Development tooling (Playwright browsers for tests and the exporter) is not part of ./start-gizmo.sh;\n'
  printf '  when its versioned marker is missing, stale or incomplete, ./start-gizmo.sh offers to run ./bootstrap.\n'
  printf '  DAZ_BOOTSTRAP_PROMPT=never suppresses that offer; always forces it for automation tests. The\n'
  printf '  --prepare path used by service restarts never prompts.\n'
  printf '\n%sLOGS%s\n' "$c_bold" "$c_reset"
  printf '  %s (rotated at 5 MB, 3 kept): lifecycle, restarts and their reasons,\n' "$service_log"
  printf '  detected card files, Vite output. --verbose adds each file decision; -debug adds timings,\n'
  printf '  HTTP requests and state changes. Failures say to re-run with -debug.\n'
  printf '\n%sTROUBLESHOOTING%s\n' "$c_bold" "$c_reset"
  printf '  "Node 26.x is required": install nvm (https://github.com/nvm-sh/nvm), then re-run.\n'
  printf '  Fresh start: ./start-gizmo.sh stop && ./start-gizmo.sh (or add -- --no-open).\n'
  printf '  Inspect first: ./start-gizmo.sh status, ./start-gizmo.sh logs --errors,\n'
  printf '  ./start-gizmo.sh logs -n 100, then ./start-gizmo.sh -debug.\n'
  printf '  Alias missing: run ./start-gizmo.sh directly; reload with source ~/.zshrc and use\n'
  printf '  command -v studyfox. Fix any earlier missing-file error reported while ~/.zshrc is loading.\n'
  printf '  "port %s is busy": inspect the owner with lsof -nP -iTCP:%s -sTCP:LISTEN.\n' \
    "$APP_PORT" "$APP_PORT"
  printf '  If it is a stale Vite/service PID, run kill <PID>; wait, then recheck. kill -9 <PID>\n'
  printf '  is only a last resort after SIGTERM; never kill a PID without checking its command and port.\n'
  printf '  Set BROWSER=none to skip opening a browser; check ./start-gizmo.sh logs for launch errors.\n'
  printf '  Broken dependencies: ./start-gizmo.sh stop, then ./start-gizmo.sh --install, or delete node_modules and re-run.\n'
  printf '  Dev server keeps crashing: ./start-gizmo.sh logs -n 100; the service retries with backoff, then waits\n'
  printf '  for the next file change or ./start-gizmo.sh restart.\n'
  printf '\n%sPRIVACY%s\n' "$c_bold" "$c_reset"
  printf '  The script reads only git metadata and file names/dates; it never prints card content,\n'
  printf '  tokens or cookies; logs hold file names, counts and hashes only. The service listens on\n'
  printf '  127.0.0.1 and accepts only local pages. ./start-gizmo.sh uses npm/nvm only; if you accept the optional\n'
  printf '  bootstrap offer, ./bootstrap may download Playwright browsers and Linux system libraries.\n'
  printf '\n%sEXIT STATUS%s\n' "$c_bold" "$c_reset"
  printf '  0 ok (or Vite exit status in --foreground)\n  1 failure (missing tools, install failure, no working port, app check failed)\n  3 status: not running\n'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h | --help) show_help=1 ;;
    --full) full_help=1 ;;
    -debug | --debug | debug) debug=1 ;;
    --verbose) verbose=1 ;;
    --foreground) foreground=1 ;;
    --prepare) prepare_only=1 ;;
    --install) force_install=1 ;;
    --no-alias) skip_alias=1 ;;
    status | stop | restart | skip | logs)
      if [[ -z "$subcommand" && ${#dev_args[@]} -eq 0 ]]; then
        subcommand="$1"
      else
        dev_args+=("$1")
      fi
      ;;
    -v | --version)
      printf 'julia-studyfox start %s\n' "$START_VERSION"
      exit 0
      ;;
    --)
      shift
      dev_args=("$@")
      break
      ;;
    *)
      if [[ -n "$subcommand" ]]; then
        sub_args+=("$1")
      elif [[ "$1" == start && ${#dev_args[@]} -eq 0 ]]; then
        : # `gizmo start` means the default: start the app.
      elif [[ "$1" != -* ]] && { [[ ${#dev_args[@]} -eq 0 ]] || [[ "${dev_args[$((${#dev_args[@]} - 1))]}" != -* ]]; }; then
        # Vite would read a bare word as the folder to serve, and every page would be a 404.
        die "unknown command: $1 (commands: status, stop, restart, skip, logs; Vite options start with - or go after --)"
      else
        dev_args+=("$1")
      fi
      ;;
  esac
  shift
done

if [[ $show_help -eq 1 || $full_help -eq 1 ]]; then
  print_help
  exit 0
fi

# With -debug, every exit (success, failure, subcommand) ends with a report on stderr: what ran, where, and the
# service's own view. Only paths, pids, versions and log lines; never card content or secrets.
debug_report() {
  local code=$? state_file="data/.run/service/service.json" relaunch_log="data/.run/service/relaunch.log"
  [[ $debug -eq 1 ]] || return 0
  {
    printf '\n%s>>> Debug report%s (exit %s after %ss)\n' "$e_dim" "$e_reset" "$code" "$SECONDS"
    printf '  %-14s %s\n' "Repository" "$repo_root" "Script" "$START_VERSION, bash $BASH_VERSION, shell ${SHELL:-unknown}"
    printf '  %-14s %s\n' "Command" "${subcommand:-start}${sub_args[*]:+ ${sub_args[*]}}${dev_args[*]:+ -- ${dev_args[*]}}"
    printf '  %-14s %s\n' "Node" "$(command -v node || printf 'not on PATH') ($(node --version 2>/dev/null || printf '?'))"
    printf '  %-14s %s\n' ".nvmrc" "$(cat .nvmrc 2>/dev/null || printf 'missing')"
    printf '  %-14s %s\n' "Install stamp" "$stamp_file ($([[ -f "$stamp_file" ]] && printf 'present' || printf 'missing'))"
    if [[ -f "$state_file" ]]; then
      printf '  %-14s %s\n' "Service state" "$(cat "$state_file")"
    else
      printf '  %-14s %s\n' "Service state" "none ($state_file missing: not running)"
    fi
    if command -v lsof >/dev/null 2>&1; then
      local owners
      owners="$(lsof -nP -iTCP:"$APP_PORT" -sTCP:LISTEN -Fpc 2>/dev/null |
        awk '/^p/ { pid = substr($0, 2) } /^c/ { printf "pid %s (%s) ", pid, substr($0, 2) }' || true)"
      printf '  %-14s %s\n' "Port $APP_PORT" "${owners:-free}"
    fi
    if [[ -f "$service_log" ]]; then
      printf '\n%s>>> Last 20 lines of %s%s\n' "$e_dim" "$service_log" "$e_reset"
      tail -n 20 "$service_log" | sed 's/^/  /'
    fi
    if [[ -f "$relaunch_log" ]]; then
      printf '\n%s>>> Last 10 lines of %s%s\n' "$e_dim" "$relaunch_log" "$e_reset"
      tail -n 10 "$relaunch_log" | sed 's/^/  /'
    fi
  } >&2
  return "$code"
}
trap debug_report EXIT

debug_log "repo: $repo_root"
debug_log "bash: $BASH_VERSION, shell: ${SHELL:-unknown}"

read_nvmrc

service_cmd() {
  local started=$SECONDS code=0
  DAZ_START_VERSION="$START_VERSION" node "$service_main" "$@" || code=$?
  debug_log "service $1 -> exit $code ($((SECONDS - started))s)"
  return "$code"
}

if [[ -n "$subcommand" ]]; then
  ensure_node
  if [[ $debug -eq 1 ]]; then sub_args+=(--debug); fi
  service_cmd "$subcommand" ${sub_args[@]+"${sub_args[@]}"}
  exit $?
fi

printf '%s%s julia-studyfox start %s%s %s(%s)%s\n' \
  "$c_bold" "$c_cyan" "$START_VERSION" "$c_reset" "$c_dim" "$repo_root" "$c_reset"

heading "Repository"
if command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  branch="$(git symbolic-ref --quiet --short HEAD 2>/dev/null || true)"
  commit="$(git log -1 --format='%h, %cr' 2>/dev/null || printf 'no commits')"
  [[ -n "$branch" ]] || branch="(detached HEAD)"
  info "Branch" "${c_bold}${branch}${c_reset}"
  info "Commit" "$commit"

  if upstream="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null)"; then
    counts="$(git rev-list --left-right --count "${upstream}...HEAD" 2>/dev/null || printf '0 0')"
    read -r behind ahead <<<"$counts"
    if [[ "$behind" == 0 && "$ahead" == 0 ]]; then
      info "Upstream" "$upstream, up to date ${c_dim}(as of last fetch)${c_reset}"
    else
      info "Upstream" "$upstream, ${c_yellow}${ahead} ahead, ${behind} behind${c_reset} ${c_dim}(as of last fetch)${c_reset}"
    fi
  else
    info "Upstream" "${c_dim}none${c_reset}"
  fi

  staged=0 changed=0 untracked=0
  while IFS= read -r line; do
    case "$line" in
      '??'*) untracked=$((untracked + 1)) ;;
      *)
        if [[ "${line:0:1}" != " " ]]; then staged=$((staged + 1)); fi
        if [[ "${line:1:1}" != " " ]]; then changed=$((changed + 1)); fi
        ;;
    esac
  done < <(git status --porcelain 2>/dev/null)
  if [[ $((staged + changed + untracked)) -eq 0 ]]; then
    info "Worktree" "${c_green}clean${c_reset}"
  else
    info "Worktree" "${c_yellow}dirty${c_reset}: $staged staged, $changed modified, $untracked untracked"
  fi
else
  warn "not a git checkout (or git is not installed)"
fi

heading "Requirements"
info "System" "$(uname -s) $(uname -m)"
ensure_node
info "Node" "$node_version ${c_dim}($(command -v node))${c_reset}"
info "npm" "$(npm --version)"
app_version="$(node -p 'require("./package.json").version' 2>/dev/null || printf 'unknown')"
info "App version" "$app_version"

bootstrap_prompt_mode() {
  case "${DAZ_BOOTSTRAP_PROMPT:-auto}" in
    auto)
      [[ -t 0 && -t 1 && -z "${CI:-}" ]]
      ;;
    always) return 0 ;;
    never) return 1 ;;
    *) die "DAZ_BOOTSTRAP_PROMPT must be auto, always or never" ;;
  esac
}

offer_bootstrap() {
  local state state_kind reason answer
  local bootstrap_args=()
  [[ $prepare_only -eq 0 ]] || return 0
  state="$(bootstrap_marker_state)"
  state_kind="${state%%|*}"
  reason="${state#*|}"
  [[ "$state_kind" != "ready" ]] || return 0

  heading "Development tools"
  warn "bootstrap $state_kind: $reason"
  info "Includes" "Chromium, Firefox and WebKit for tests and the Gizmo exporter"
  if ! bootstrap_prompt_mode; then
    info "Later" "./bootstrap ${c_dim}(DAZ_BOOTSTRAP_PROMPT=never or no terminal; app start continues)${c_reset}"
    return 0
  fi

  prompt "Run ./bootstrap now? Firefox and WebKit downloads may be several hundred MB [Y/n] (Enter = Yes)"
  IFS= read -r answer || answer=n
  case "$answer" in
    '' | [yY] | [yY][eE][sS]) ;;
    *) info "Skipped" "run ./bootstrap when you want browser tests or cross-browser checks"; return 0 ;;
  esac

  if [[ $debug -eq 1 ]]; then bootstrap_args+=(--debug); fi
  if [[ $force_install -eq 1 ]]; then bootstrap_args+=(--install); fi
  if [[ $skip_alias -eq 1 ]]; then bootstrap_args+=(--no-alias); fi
  ./bootstrap ${bootstrap_args[@]+"${bootstrap_args[@]}"} ||
    die "developer bootstrap failed; app start stopped"
  force_install=0
  bootstrap_ran=1
}

offer_bootstrap

# ./bootstrap prints the same section, so it is not repeated right after it.
if [[ $prepare_only -eq 0 && $bootstrap_ran -eq 0 ]]; then
  heading "Shell alias"
  if [[ $skip_alias -eq 1 ]]; then
    info "Skipped" "--no-alias"
  else
    ensure_alias
  fi
fi

# Opens a URL in the default browser. Only called for an address that passed the app check.
open_browser() {
  [[ "${BROWSER:-}" != "none" ]] || return 0
  case "$(uname -s)" in
    Darwin) browser_opener=open ;;
    Linux) browser_opener=xdg-open ;;
    *) browser_opener='' ;;
  esac
  if [[ -z "$browser_opener" ]] || ! command -v "$browser_opener" >/dev/null 2>&1 ||
    ! "$browser_opener" "$1"; then
    printf '  Could not open %s in the default browser.\n' "$1" >&2
    debug_log "browser opener: ${browser_opener:-unavailable}"
  fi
}

# Exit 0 when nothing listens on the port.
port_free() {
  node -e '
const server = require("node:net").createServer();
server.once("error", () => process.exit(1));
server.listen(Number(process.argv[1]), "localhost", () => server.close(() => process.exit(0)));
' "$1"
}

# "pid 123 (node)" for the process listening on a port, when lsof can tell.
port_owner() {
  command -v lsof >/dev/null 2>&1 || return 0
  lsof -nP -iTCP:"$1" -sTCP:LISTEN -Fpc 2>/dev/null |
    awk '/^p/ { pid = substr($0, 2) } /^c/ { printf "pid %s (%s)", pid, substr($0, 2); exit }'
}

# Sets chosen_port to the first free port from $1 on, reporting each busy one.
choose_port() {
  local port=$1 last=$(($1 + PORT_TRIES - 1)) owner what
  while [[ $port -le $last ]]; do
    if port_free "$port"; then
      chosen_port=$port
      return 0
    fi
    owner="$(port_owner "$port")"
    if service_cmd probe "http://localhost:$port" >/dev/null 2>&1; then
      what="julia-studyfox from another process or checkout"
    else
      what="another program"
    fi
    warn "port $port is busy: $what${owner:+, $owner}"
    port=$((port + 1))
  done
  return 1
}

if [[ $prepare_only -eq 0 ]] && service_cmd status --quiet; then
  if health="$(service_cmd health)"; then
    service_cmd status
    info "Stop" "./start-gizmo.sh stop"
    if [[ $force_install -eq 1 ]]; then
      warn "--install ignored: run ./start-gizmo.sh stop first, then ./start-gizmo.sh --install"
    fi
    if [[ ${#dev_args[@]} -eq 0 ]]; then open_browser "$health"; fi
    exit 0
  fi
  heading "Running service"
  warn "a service is running but the app is not working: $health"
  step "stopping it and starting a fresh one"
  service_cmd stop >/dev/null || die "could not stop the old service; see ./start-gizmo.sh logs"
  ok "old service stopped"
fi

heading "Dependencies"
install_reason="$(deps_install_reason)"
if [[ -n "$install_reason" ]]; then
  install_deps "$install_reason"
else
  ok "dependencies are current ${c_dim}(skipped npm install; use --install to force)${c_reset}"
fi

if [[ $prepare_only -eq 1 ]]; then
  exit 0
fi

heading "Data"
latest_backup="$(
  # shellcheck disable=SC2016 # JavaScript template literals, not shell expansions.
  node -e '
const { readdirSync, statSync } = require("node:fs");
const dir = "data/backups";
let latest;
try {
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json") || name.endsWith(".manifest.json")) continue;
    const mtime = statSync(`${dir}/${name}`).mtimeMs;
    if (!latest || mtime > latest.mtime) latest = { name, mtime };
  }
} catch {}
if (latest) process.stdout.write(`${latest.name}\t${Math.floor((Date.now() - latest.mtime) / 86400000)}`);
'
)"
if [[ -z "$latest_backup" ]]; then
  warn "no backup in data/backups yet (Settings → Export backup)"
else
  backup_name="${latest_backup%%$'\t'*}"
  backup_age="${latest_backup##*$'\t'}"
  if [[ "$backup_age" -gt 7 ]]; then
    warn "latest backup $backup_name is ${backup_age} days old (Settings → Export backup)"
  else
    ok "latest backup $backup_name (${backup_age} days old)"
  fi
fi

heading "Web app"
# Options the script handles itself; everything else goes to Vite unchanged.
user_port=0
want_open=1
open_path=""
vite_args=()
i=0
while [[ $i -lt ${#dev_args[@]} ]]; do
  arg="${dev_args[$i]}"
  case "$arg" in
    --port | --port=*) user_port=1; vite_args+=("$arg") ;;
    --no-open) want_open=0 ;;
    --open=*) open_path="${arg#--open=}" ;;
    --open)
      next="${dev_args[$((i + 1))]:-}"
      if [[ -n "$next" && "$next" != -* ]]; then
        open_path="$next"
        i=$((i + 1))
      fi
      ;;
    *) vite_args+=("$arg") ;;
  esac
  i=$((i + 1))
done
if [[ ${#vite_args[@]} -gt 0 ]]; then info "Vite options" "${vite_args[*]}"; fi

# Picks the port from $1 on and explains a fallback; sets port.
pick_port() {
  choose_port "$1" ||
    die "ports $1-$(($1 + PORT_TRIES - 1)) are all busy; stop what uses $APP_PORT (see: lsof -iTCP:$APP_PORT) and re-run"
  port=$chosen_port
  if [[ $port -ne $APP_PORT ]]; then
    warn "using port $port instead of $APP_PORT"
    info "Your data" "decks and progress are stored per address, so http://localhost:$port starts empty;"
    info "" "free port $APP_PORT and re-run to get back to them, or move them with Settings → Export/Import backup"
  fi
}
port=""
if [[ $user_port -eq 0 ]]; then pick_port "$APP_PORT"; fi

service_flags=()
if [[ $verbose -eq 1 ]]; then service_flags+=(--verbose); fi
if [[ $debug -eq 1 ]]; then service_flags+=(--debug); fi

if [[ $foreground -eq 1 ]]; then
  # Attached: Vite opens the browser itself once it is listening.
  fg_args=()
  if [[ -n "$port" ]]; then fg_args+=(--port "$port"); fi
  if [[ $want_open -eq 1 ]]; then fg_args+=("--open${open_path:+=$open_path}"); else fg_args+=(--no-open); fi
  fg_args+=(${vite_args[@]+"${vite_args[@]}"})
  # Vite otherwise prefers a running Chromium browser over the macOS default.
  if [[ "$(uname -s)" == "Darwin" && -z "${BROWSER:-}" ]]; then
    export BROWSER=open
  fi
  info "URL" "${c_bold}${c_cyan}http://localhost:${port:-?}${c_reset}"
  info "Stop" "Ctrl+C"
  info "Log" "$service_log"
  debug_log "exec: node $service_main run --foreground ${service_flags[*]-} -- ${fg_args[*]}"
  printf '\n'
  DAZ_START_VERSION="$START_VERSION" exec node "$service_main" run --foreground \
    ${service_flags[@]+"${service_flags[@]}"} -- "${fg_args[@]}"
fi

# Background: start, then check the address really serves the app before opening a browser. A failed
# check stops that service and tries the next free port.
# Each failure is diagnosed from the log; only a fix that can work is tried: another port when the port is taken,
# npm install once when packages are missing, one plain retry for a crash or an unclear failure.
attempt=1
max_attempts=4
recovered_deps=0
retried_same=0
while :; do
  launch_args=()
  if [[ -n "$port" ]]; then launch_args+=(--port "$port"); fi
  launch_args+=(${vite_args[@]+"${vite_args[@]}"})
  debug_log "launch (attempt $attempt): node $service_main launch ${service_flags[*]-} -- ${launch_args[*]-}"
  step "starting the service in the background${port:+ on port $port}"
  problem=""
  if service_cmd launch ${service_flags[@]+"${service_flags[@]}"} -- ${launch_args[@]+"${launch_args[@]}"}; then
    step "checking the app answers before opening the browser"
    if app_url="$(service_cmd health --wait "${DAZ_HEALTH_WAIT:-20}")"; then break; fi
    problem="$app_url"
  else
    problem="the service did not start"
  fi
  warn "${port:+port $port: }$problem"
  service_cmd stop --quiet >/dev/null 2>&1 || true
  kind="$(service_cmd diagnose --kind --problem "$problem" -- ${launch_args[@]+"${launch_args[@]}"} 2>/dev/null || printf 'unknown')"
  debug_log "attempt $attempt failed; kind: $kind"
  recovery=""
  if [[ $attempt -lt $max_attempts ]]; then
    case "$kind" in
      port) if [[ -n "$port" ]]; then recovery=port; fi ;;
      deps) if [[ $recovered_deps -eq 0 ]]; then recovery=deps; fi ;;
      startup | crash | unknown) if [[ $retried_same -eq 0 ]]; then recovery=same; fi ;;
    esac
  fi
  case "$recovery" in
    port)
      step "auto-recovery: the port is taken; trying the next one"
      pick_port $((port + 1))
      ;;
    deps)
      step "auto-recovery: the dev server could not find a package; reinstalling dependencies, then retrying"
      recovered_deps=1
      install_deps "auto-recovery"
      ;;
    same)
      step "auto-recovery: retrying once${port:+ on port $port}"
      retried_same=1
      ;;
    *)
      service_cmd diagnose --problem "$problem" -- ${launch_args[@]+"${launch_args[@]}"} || true
      if [[ $attempt -gt 1 ]]; then
        die "the app did not start after $attempt attempts; the reason and log lines are above"
      fi
      die "the app did not start; the reason and log lines are above (auto-recovery cannot fix this one)"
      ;;
  esac
  attempt=$((attempt + 1))
done

ok "app is working at ${c_bold}${c_cyan}${app_url}${c_reset}"
ok "running in the background; closing this terminal will not stop it"
info "Stop" "./start-gizmo.sh stop"
info "Status" "./start-gizmo.sh status"
info "Logs" "./start-gizmo.sh logs -f   ${c_dim}($service_log)${c_reset}"
if [[ $want_open -eq 1 ]]; then
  open_browser "${app_url}${open_path}"
else
  info "Browser" "not opened (--no-open)"
fi
