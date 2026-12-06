#!/bin/sh
# Starts openHammy and tells you where to open it.
#
#   ./start.sh            start (or update) the containers, wait until openHammy answers, then print its
#                         address and a QR code of it, so a phone can scan it
#   ./start.sh --build    the same, building the image from this repository (before the first release). It keeps
#                         a COMPOSE_FILE set in the environment or in .env (compose.local.yaml or compose.tls.yaml, for
#                         example) and adds the build file
#   ./start.sh --quiet    the same with Docker's progress hidden (shown only if something fails), and only the address
#                         and what you have to act on printed: no QR code, no explanations. For scripts and agents
#   ./start.sh --tailscale  also say how Tailscale on this computer (outside Docker) could serve openHammy to phones.
#                         Without it, that is only mentioned when it already does
#
# It runs "docker compose up -d" and nothing else that changes anything. When this folder is a git clone, it
# also asks the clone's own remote (git fetch, a few seconds at most, silent when offline) whether the clone
# is behind, and prints the git pull command if so. It never pulls or updates anything by itself. It then asks the Tailscale
# container for its real address, and when something is wrong it says what and how to fix it: Tailscale
# not signed in, a folder Docker cannot see (Colima), a folder spelled with the wrong capital letters.
# The host needs nothing but Docker: the QR code is drawn by the openHammy container, and nothing is
# downloaded. "docker compose up -d" stays the manual way; this only adds the message at the end.
#
# POSIX sh: works with the sh of macOS and of Linux (dash, busybox).
#
# Three setups, chosen by COMPOSE_FILE (in .env, or the environment): compose.yaml (the default: the app and a
# Tailscale container), compose.local.yaml (the app alone, on this computer only) and compose.tls.yaml (the app
# alone, with a certificate of your own).
#
# Settings for tests and slow machines (environment):
#   OPENHAMMY_START_WAIT   seconds to wait for openHammy, and again for Tailscale (default 120 and 60)
#   OPENHAMMY_START_POLL   whole seconds between two looks (default 2)
#   OPENHAMMY_START_FETCH_TIMEOUT   whole seconds to give "git fetch" when looking for a newer version of
#                          these files (default 5)

set -u

WAIT_APP=${OPENHAMMY_START_WAIT:-120}
WAIT_TAILSCALE=${OPENHAMMY_START_WAIT:-60}
POLL=${OPENHAMMY_START_POLL:-2}
FETCH_TIMEOUT=${OPENHAMMY_START_FETCH_TIMEOUT:-5}
# Where Tailscale's container keeps the socket the tailscale command talks to.
SOCKET=/tmp/tailscaled.sock

# ---- Printing ----

say() { printf '%s\n' "$@"; }
# Explanations and encouragement: left out with --quiet. Problems and the address itself are not.
info() { [ "$quiet" = 1 ] || printf '%s\n' "$@"; }
# Every message below is a few lines on standard error, set apart from Docker's own output.
problem() {
  printf '\n' >&2
  printf '%s\n' "$@" >&2
}

# A path as one word a shell reads back unchanged.
quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

usage() {
  say 'Usage: ./start.sh [--build] [--quiet] [--tailscale]' \
    '' \
    'Starts openHammy with Docker Compose, waits until it answers, and prints the address to open it at' \
    'and a QR code of that address. Run it from this folder.' \
    '' \
    '  --build      build the image from this repository instead of pulling the release image' \
    '  --quiet, -q  hide Docker'"'"'s progress and print only the address (and anything that needs your action)' \
    '  --tailscale  say how Tailscale on this computer, outside Docker, could serve openHammy to your phone'
}

build=0
quiet=0
ask_tailscale=0
for argument in "$@"; do
  case $argument in
    --build) build=1 ;;
    -q | --quiet) quiet=1 ;;
    --tailscale) ask_tailscale=1 ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      printf 'Unknown option: %s\n\n' "$argument" >&2
      usage >&2
      exit 2
      ;;
  esac
done

# ---- Where we are ----

# The folder this script is in, spelled the way it was reached (symbolic links not resolved).
folder=$(CDPATH='' cd -- "$(dirname -- "$0")" 2>/dev/null && pwd) || {
  problem "Cannot find the folder this script is in."
  exit 1
}
cd -- "$folder" || exit 1

# The path as the disk spells it: each name is looked up in its parent folder, ignoring capitals. On a
# Mac, /volumes/mydisk and /Volumes/MyDisk open the same folder, but Docker's Linux machine tells them apart.
# A name that cannot be looked up is kept as it was.
real_case_path() {
  rc_rest=${1#/}
  rc_parent=/
  rc_out=
  while [ -n "$rc_rest" ]; do
    rc_part=${rc_rest%%/*}
    case $rc_rest in
      */*) rc_rest=${rc_rest#*/} ;;
      *) rc_rest= ;;
    esac
    [ -n "$rc_part" ] || continue
    rc_names=$(ls -A "$rc_parent" 2>/dev/null)
    rc_name=
    if printf '%s\n' "$rc_names" | grep -Fx -- "$rc_part" >/dev/null 2>&1; then
      rc_name=$rc_part
    else
      rc_name=$(printf '%s\n' "$rc_names" | grep -Fix -- "$rc_part" 2>/dev/null | head -n 1)
    fi
    [ -n "$rc_name" ] || rc_name=$rc_part
    rc_out="$rc_out/$rc_name"
    rc_parent=$rc_out
  done
  printf '%s\n' "${rc_out:-/}"
}

# ---- Docker ----

if ! command -v docker >/dev/null 2>&1; then
  problem 'Docker is not installed (the "docker" command was not found).' \
    'Install Docker, then run this again. docs/install.md has the steps, including a section for the Mac.'
  exit 1
fi

compose_v1=0
if docker compose version >/dev/null 2>&1; then
  :
elif command -v docker-compose >/dev/null 2>&1; then
  compose_v1=1
else
  problem 'Docker Compose was not found: "docker compose" does not work and there is no "docker-compose".' \
    'On a Mac with Colima, Docker cannot find the Compose plugin: see "On a Mac" in docs/install.md.'
  exit 1
fi

compose() {
  if [ "$compose_v1" = 1 ]; then docker-compose "$@"; else docker compose "$@"; fi
}

# The value of a setting in .env (Docker Compose reads that file itself, this shell does not): the last
# line that sets it, without quotes. Empty when the file or the setting is missing.
dotenv_value() {
  [ -f .env ] || return 0
  sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" .env | tail -n 1 | tr -d '\r' | sed "s/[[:space:]]*\$//; s/^\"\(.*\)\"\$/\1/; s/^'\(.*\)'\$/\1/"
}

# --build adds compose.build.yaml to the compose files in use. Those are COMPOSE_FILE from the environment, else
# from .env, else compose.yaml. So a setup that sets COMPOSE_FILE=compose.local.yaml or compose.tls.yaml keeps it
# with --build.
if [ "$build" = 1 ]; then
  files=${COMPOSE_FILE:-}
  [ -n "$files" ] || files=$(dotenv_value COMPOSE_FILE)
  case ":${files:-compose.yaml}:" in
    *:compose.build.yaml:*) COMPOSE_FILE=${files:-compose.yaml} ;;
    *) COMPOSE_FILE=${files:-compose.yaml}:compose.build.yaml ;;
  esac
  export COMPOSE_FILE
fi

if ! docker info >/dev/null 2>&1; then
  problem 'Docker is installed but not running, or this user may not use it.' \
    'Start Docker Desktop or OrbStack, or run "colima start", and try again. On Linux, "docker info" shows the reason.'
  exit 1
fi

# Building the image from this repository needs BuildKit: the Dockerfile uses --platform=$BUILDPLATFORM, which
# Docker's old builder cannot read. BuildKit comes as the "buildx" plugin, which Docker Desktop and OrbStack
# have, and Colima with Homebrew's docker command does not. Without it the build stops with
# 'failed to parse platform : "" is an invalid OS component', which says nothing about buildx.
if [ "$build" = 1 ] && ! docker buildx version >/dev/null 2>&1; then
  problem 'Building the image needs Docker BuildKit (the "buildx" plugin), and this Docker does not have it.' \
    'Without it the build fails with: failed to parse platform : "" is an invalid OS component.' \
    '' \
    'On a Mac with Homebrew (Colima):' \
    '  brew install docker-buildx' \
    '  ~/.docker/config.json probably has this line already from setting up Compose; buildx sits in the same' \
    '  folder, so the same line covers it. Only if the line is missing, add it (keep one, do not add a second):' \
    '    "cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]' \
    'On Linux: install the docker-buildx-plugin package (docs.docker.com/engine/install).' \
    'Docker Desktop and OrbStack include it already.' \
    '' \
    'Then run ./start.sh --build again. "On a Mac" in docs/install.md has the same steps.'
  exit 1
fi

# ---- Things that go wrong before anything starts ----

# A folder spelled with the wrong capitals. Docker's Linux machine shares the folder by its exact name, so
# Docker would find nothing under the other spelling, make empty folders there, and Tailscale would stop
# on an unhelpful "is a directory" error. Saying so here costs one second.
real_folder=$(real_case_path "$folder")
if [ "$real_folder" != "$folder" ]; then
  problem "This folder is spelled differently from how the disk has it:" \
    "  you are in    $folder" \
    "  the disk has  $real_folder" \
    "Your computer opens both, but Docker's Linux machine (Colima in particular) tells capital letters apart," \
    "and would not find openHammy's files here. Go to the exact spelling and run this again:" \
    "" \
    "  cd $(quote "$real_folder") && ./start.sh$([ "$build" = 1 ] && printf ' --build')"
  exit 1
fi

if [ ! -f compose.yaml ]; then
  problem "compose.yaml is not in this folder. Run ./start.sh from the docker folder of the openHammy clone."
  exit 1
fi
if [ -d serve.json ]; then
  problem "serve.json in this folder is an empty folder, not a file. An earlier start where Docker could not see" \
    "this folder left it behind. Delete it and get the file back, then run this again:" \
    "" \
    "  rmdir serve.json && git checkout -- serve.json"
  exit 1
fi
if [ ! -f serve.json ]; then
  problem "serve.json is missing from this folder. Get it back from the clone, then run this again:" \
    "" \
    "  git checkout -- serve.json"
  exit 1
fi

# ---- A clone that is behind ----

# "docker compose pull" updates the image only. This script, compose.yaml, serve.json and the docs come with
# the git clone, so a newer version of them needs "git pull". Says so when the clone is behind its upstream.
# Changes nothing, and says nothing when this is not a clone, when git is missing, when there is no upstream
# branch, or when the remote cannot be reached within a few seconds (offline).
git_fetch() {
  if [ -z "${GIT_SSH_COMMAND:-}${GIT_SSH:-}" ] && [ -z "$(git config core.sshCommand 2>/dev/null)" ]; then
    GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=$FETCH_TIMEOUT"
    export GIT_SSH_COMMAND
  fi
  GIT_TERMINAL_PROMPT=0 git fetch --quiet </dev/null >/dev/null 2>&1 &
  gf_pid=$!
  gf_left=$FETCH_TIMEOUT
  while kill -0 "$gf_pid" 2>/dev/null; do
    if [ "$gf_left" -le 0 ]; then
      kill "$gf_pid" 2>/dev/null
      wait "$gf_pid" 2>/dev/null
      return 1
    fi
    sleep 1
    gf_left=$((gf_left - 1))
  done
  wait "$gf_pid"
}

warn_if_clone_is_behind() {
  command -v git >/dev/null 2>&1 || return 0
  wb_top=$(git rev-parse --show-toplevel 2>/dev/null) || return 0
  [ -n "$wb_top" ] || return 0
  wb_upstream=$(git rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' 2>/dev/null) || return 0
  git_fetch || return 0
  wb_behind=$(git rev-list --count 'HEAD..@{upstream}' 2>/dev/null) || return 0
  case $wb_behind in
    '' | 0 | *[!0-9]*) return 0 ;;
  esac
  problem "A newer version of these files is available: this copy is $wb_behind commit(s) behind $wb_upstream." \
    "Updating the image does not update them (this script, compose.yaml, the docs). To update, from anywhere:" \
    "" \
    "  git -C $(quote "$wb_top") pull" \
    "" \
    "then run ./start.sh again (docs/update.md). Nothing was changed; starting with what you have now."
}
warn_if_clone_is_behind

# ---- Start ----

# Which setup is in use: the one with a Tailscale container (compose.yaml), or the app alone (compose.local.yaml, compose.tls.yaml).
services=$(compose config --services 2>/dev/null)
has_tailscale_service=1
printf '%s\n' "$services" | grep -Fx tailscale >/dev/null 2>&1 || has_tailscale_service=0
has_data_owner=1
printf '%s\n' "$services" | grep -Fx data-owner >/dev/null 2>&1 || has_data_owner=0

# The data folder on this computer, when .env or the environment names it plainly (or the default, ./openhammy-data).
# Empty when it is written some other way (a ~ or a variable), which this does not try to expand.
data_folder=${OPENHAMMY_DATA:-}
[ -n "$data_folder" ] || data_folder=$(dotenv_value OPENHAMMY_DATA)
[ -n "$data_folder" ] || data_folder=./openhammy-data
case $data_folder in
  *'$'* | '~'*) data_folder= ;;
esac

# Without the Tailscale container there is no helper to hand the data folder to the app, which runs as an ordinary
# user: the folder has to be there, and be yours, before Docker is asked to mount it. (Docker would make a missing
# one, owned by root on Linux, and the app could not write to it.)
made_data_folder=0
if [ "$has_tailscale_service" = 0 ] && [ -n "$data_folder" ] && [ ! -e "$data_folder" ]; then
  mkdir -p -- "$data_folder" 2>/dev/null && made_data_folder=1
fi
# With no helper at all (compose.local.yaml), the app runs as OPENHAMMY_UID (1000 if unset), and on Linux that user
# has to own the folder. A folder this script has just made as root (sudo ./start.sh) is handed over; any other
# owner is for you to settle, so it stops and says how.
if [ "$has_tailscale_service" = 0 ] && [ "$has_data_owner" = 0 ] && [ -n "$data_folder" ] && [ -d "$data_folder" ] &&
  [ "$(uname -s 2>/dev/null)" = Linux ]; then
  app_uid=${OPENHAMMY_UID:-}
  [ -n "$app_uid" ] || app_uid=$(dotenv_value OPENHAMMY_UID)
  [ -n "$app_uid" ] || app_uid=1000
  app_gid=${OPENHAMMY_GID:-}
  [ -n "$app_gid" ] || app_gid=$(dotenv_value OPENHAMMY_GID)
  [ -n "$app_gid" ] || app_gid=1000
  # shellcheck disable=SC2012
  owner=$(ls -nd -- "$data_folder" | awk '{ print $3 ":" $4 }')
  if [ "${owner%%:*}" != "$app_uid" ] &&
    ! { [ "$made_data_folder" = 1 ] && [ "$(id -u)" = 0 ] && chown -- "$app_uid:$app_gid" "$data_folder" 2>/dev/null; }; then
    problem "openHammy runs as user $app_uid, but its data folder $data_folder belongs to user ${owner%%:*}, so it could not save anything." \
      "If that folder is yours (\"id -u\" prints ${owner%%:*}), put these two lines in .env:" \
      "" \
      "  OPENHAMMY_UID=${owner%%:*}" \
      "  OPENHAMMY_GID=${owner#*:}" \
      "" \
      "Or give the folder to the user the app runs as:" \
      "" \
      "  sudo chown -R $app_uid:$app_gid $(quote "$data_folder")" \
      "" \
      "Then run ./start.sh again."
    exit 1
  fi
fi

info 'Starting openHammy ...'
# What Docker prints while it works (pulling, building, starting) is kept back with --quiet and shown only when it fails.
quiet_log=
if [ "$quiet" = 1 ]; then
  quiet_log=$(mktemp "${TMPDIR:-/tmp}/openhammy-start.XXXXXX" 2>/dev/null) || quiet_log=
  [ -z "$quiet_log" ] || trap 'rm -f "$quiet_log"' EXIT
fi
start_containers() {
  if [ -n "$quiet_log" ]; then
    if [ "$build" = 1 ]; then compose up -d --build >"$quiet_log" 2>&1; else compose up -d >"$quiet_log" 2>&1; fi
    sc_status=$?
    [ "$sc_status" = 0 ] || cat "$quiet_log" >&2
    return "$sc_status"
  fi
  if [ "$build" = 1 ]; then compose up -d --build; else compose up -d; fi
}
if ! start_containers; then
  if [ "$build" = 1 ]; then
    problem 'Docker Compose could not start openHammy. Its message is above.' \
      'If it mentions a port, something else on this computer uses it. Put OPENHAMMY_PORT=8081 (or another free' \
      'port) in .env, or OPENHAMMY_TLS_PORT=8443 for the setup with its own certificate, and run this again:' \
      'see "Port 8080 is already in use" in docs/install.md.'
  else
    problem 'Docker Compose could not start openHammy. Its message is above.' \
      'If it says "denied", "not found" or "manifest unknown", there is no release image to download: openHammy has' \
      'not published one yet, or this computer cannot reach it. Build the image from the files you cloned instead:' \
      '' \
      '  ./start.sh --build' \
      '' \
      'If it mentions a port, something else on this computer uses it. Put OPENHAMMY_PORT=8081 (or another free' \
      'port) in .env, or OPENHAMMY_TLS_PORT=8443 for the setup with its own certificate, and run this again:' \
      'see "Port 8080 is already in use" in docs/install.md.'
  fi
  exit 1
fi

# ---- Asking the containers ----

# Runs a command in the Tailscale container. Silent and false when the container is not running.
in_tailscale() { compose exec -T tailscale "$@" 2>/dev/null; }

# Runs the tailscale command in its container.
tailscale_in_container() { in_tailscale tailscale "--socket=$SOCKET" "$@"; }

# The value of a top-level string in the JSON that "tailscale status --json" prints (the first one).
json_string() { sed -n 's/^[[:space:]]*"'"$1"'":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1; }

# The machine's own full name, with its trailing dot taken off.
self_name() {
  awk '/^[[:space:]]*"Self":/ { inside = 1 } inside && /"DNSName":/ { print; exit }' |
    sed 's/.*"DNSName":[[:space:]]*"\([^"]*\)".*/\1/; s/\.$//'
}

# Docker's own word for the container: running, restarting, exited, ... Empty when there is none.
container_state() {
  cs_id=$(compose ps -q "$1" 2>/dev/null | head -n 1)
  [ -n "$cs_id" ] || return 0
  docker inspect --format '{{.State.Status}}' "$cs_id" 2>/dev/null
}

# True when openHammy answers on its own health address. This is the command of the image's healthcheck,
# run now instead of waiting for Docker's next round (up to half a minute).
app_answers() {
  compose exec -T openhammy node -e "const s=process.env.TLS_CERT?'https':'http';if(s==='https')process.env.NODE_TLS_REJECT_UNAUTHORIZED='0';fetch(s+'://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))" >/dev/null 2>&1
}

# True when the Tailscale container reports that serve.json is a folder. Only when it cannot be asked (it
# is not running), true when its log says so.
serve_json_is_a_folder() {
  case $(in_tailscale sh -c 'if [ -d /config/serve.json ]; then echo folder; else echo file; fi') in
    folder) return 0 ;;
    file) return 1 ;;
  esac
  compose logs --no-color --tail 50 tailscale 2>&1 | grep -E 'serve\.json.*(is a folder|is a directory)' >/dev/null 2>&1
}

explain_serve_json() {
  problem "Docker's Linux machine cannot see this folder, so it made an empty folder where serve.json should be" \
    "(and it is not saving openHammy's data to your disk either). This happens with Colima when the openHammy" \
    "folder is outside your home folder. Stop it, then either move the clone under your home folder, or share" \
    "its folder with Colima:" \
    "" \
    "  docker compose down" \
    "  colima stop; colima start --mount \$HOME:w --mount $(quote "$(dirname "$folder")"):w" \
    "" \
    "Keep --mount \$HOME:w in it: --mount replaces Colima's list of shared folders. Then run ./start.sh again." \
    "(If you use Docker Desktop or OrbStack, share this folder in their settings instead.)" \
    "More in \"On a Mac\" in docs/install.md."
}

# ---- Wait for openHammy ----

info 'Waiting for openHammy to answer ...'
waited=0
healthy=0
while :; do
  if app_answers; then
    healthy=1
    break
  fi
  if [ "$has_tailscale_service" = 1 ] && serve_json_is_a_folder; then
    explain_serve_json
    exit 1
  fi
  [ "$waited" -lt "$WAIT_APP" ] || break
  sleep "$POLL"
  waited=$((waited + POLL))
done

if [ "$healthy" != 1 ]; then
  problem "openHammy did not answer within $WAIT_APP seconds. The containers:"
  compose ps >&2
  printf '\nThe end of its log:\n' >&2
  compose logs --no-color --tail 20 openhammy >&2
  state=$(container_state tailscale)
  if [ "$has_tailscale_service" = 1 ] && { [ -z "$state" ] || [ "$state" != running ]; }; then
    problem "The Tailscale container is \"${state:-missing}\". openHammy shares its network and cannot run without it." \
      "Its log (docker compose logs tailscale) says why. The usual reason is a Tailscale key in .env that has" \
      "expired or was already used: make a new one (step 3c in docs/install.md) and run ./start.sh again."
    printf '\nThe end of the Tailscale log:\n' >&2
    compose logs --no-color --tail 20 tailscale >&2
  fi
  exit 1
fi

# ---- The address ----

# Prints the line a person (or a program) looks for. With --quiet it is the whole output, without the blank lines.
running_at() {
  if [ "$quiet" = 1 ]; then say "openHammy is running at $1"; else say '' "openHammy is running at $1" ''; fi
}

# Where this computer reaches openHammy itself: the port compose publishes on 127.0.0.1.
published_address() {
  pa=$(compose port "$1" 8080 2>/dev/null | head -n 1)
  [ -n "$pa" ] || pa=127.0.0.1:8080
  printf '%s\n' "$pa"
}

# Stops with a message unless openHammy itself answers at the address this computer will be told to open. Docker
# reports no clash when another program holds the port on a Colima Mac (only Colima's own log says the forward
# failed), so the app can be healthy inside while that address reaches something else or nothing. Skipped
# without curl. $1 is the compose service that publishes the port.
require_local_address() {
  rl_address=$(published_address "$1")
  command -v curl >/dev/null 2>&1 || return 0
  rl_tries=0
  while :; do
    case $(curl -s --max-time 3 "http://$rl_address/api/health" 2>/dev/null) in
      *'"ok":true'*) return 0 ;;
    esac
    rl_tries=$((rl_tries + 1))
    [ "$rl_tries" -lt 5 ] || break
    sleep "$POLL"
  done
  problem "openHammy is running, but http://$rl_address does not reach it: another program on this computer probably" \
    "uses port ${rl_address##*:}. Docker does not always say so (Colima does not). Put OPENHAMMY_PORT=8081 (or another" \
    "free port) in .env and run ./start.sh again; see \"Port 8080 is already in use\" in docs/install.md."
  exit 1
}

# Tailscale on this computer itself, outside Docker: the command to run it, or empty when there is none.
# The Mac app keeps its command inside the app. OPENHAMMY_HOST_TAILSCALE (a command, or empty for "none")
# replaces the search; the tests use it.
host_tailscale=
if [ "${OPENHAMMY_HOST_TAILSCALE+set}" = set ]; then
  host_tailscale=$OPENHAMMY_HOST_TAILSCALE
elif command -v tailscale >/dev/null 2>&1; then
  host_tailscale=tailscale
elif [ -x /Applications/Tailscale.app/Contents/MacOS/Tailscale ]; then
  host_tailscale=/Applications/Tailscale.app/Contents/MacOS/Tailscale
fi

# The QR code of an address, drawn by the openHammy container. An image from before the code existed
# cannot draw it; the address above is then all there is. Not drawn with --quiet.
show_qr() {
  [ "$quiet" = 1 ] && return 0
  if ! compose exec -T openhammy openhammy qr "$1" 2>/dev/null; then
    say '(No QR code: this version of openHammy cannot draw one. Update the image and run this again.)'
  fi
}

# The addresses in the container's OPENHAMMY_ORIGIN, one per line: a comma-separated list, as the server reads it.
origins() {
  compose exec -T openhammy printenv OPENHAMMY_ORIGIN 2>/dev/null | tr -d '\r' | tr ',' '\n' |
    sed 's/^[[:space:]]*//; s/[[:space:]]*$//; s:/$::' | grep -v '^$'
}

# What to do when the browser address is not yet set in .env (docs/install.md, step 3f).
check_origin() {
  if ! origins | grep -Fxi -- "$1" >/dev/null 2>&1; then
    say '' \
      "One more step: tell openHammy its own address. Put this line in .env (in this folder), then run ./start.sh again:" \
      "" \
      "  OPENHAMMY_ORIGIN=$1"
    info "" \
      "Current browsers work without it; older ones (before 2023) cannot sign in, and Strava needs it." \
      "More in step 3f of docs/install.md."
  fi
}

# A command as it is typed: a path with a space or other odd character in it is quoted, a plain word is not.
typed() {
  case $1 in
    *[!A-Za-z0-9_./-]*) quote "$1" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

# Tailscale is already running on this computer (outside Docker): it can serve openHammy itself. When it already
# serves it, this says the address (that is where the app is, whoever asks). How to set it up is said only when
# asked for: with --tailscale, or by the caller ($1 is "ask") when a Tailscale key was set and did not work.
# $2 is the compose service that publishes the port.
suggest_host_tailscale() {
  [ -n "$host_tailscale" ] || return 0
  sh_json=$("$host_tailscale" status --json 2>/dev/null)
  [ "$(printf '%s\n' "$sh_json" | json_string BackendState)" = Running ] || return 0
  sh_name=$(printf '%s\n' "$sh_json" | self_name)
  [ -n "$sh_name" ] || return 0
  sh_port=$(published_address "$2")
  sh_port=${sh_port##*:}
  sh_serving=$("$host_tailscale" serve status 2>/dev/null)
  if printf '%s\n' "$sh_serving" | grep -F ":$sh_port" >/dev/null 2>&1; then
    if [ "$quiet" = 1 ]; then
      say "openHammy is also at https://$sh_name (Tailscale on this computer)"
    else
      say '' "Tailscale on this computer already serves openHammy. Open it on your phone at:" "" "  openHammy is running at https://$sh_name" ""
      show_qr "https://$sh_name"
    fi
    check_origin "https://$sh_name"
  elif [ "${1:-}" = ask ] || [ "$ask_tailscale" = 1 ]; then
    sh_command=$(typed "$host_tailscale")
    say '' \
      "Tailscale is already on this computer, so it can serve openHammy without the Tailscale container:" \
      "" \
      "  $sh_command serve --bg $sh_port" \
      "" \
      "Serve keeps one setting for this computer's HTTPS address: this command replaces whatever it points at now." \
      "Run \"$sh_command serve status\" first to see it." \
      "" \
      "Then open https://$sh_name on your phone (HTTPS certificates must be enabled: step 3b in docs/install.md)," \
      "and run ./start.sh again for a QR code. More in \"If Tailscale is already on this computer\" in docs/install.md."
    case $host_tailscale in
      /*) info "(On a Mac the Tailscale app keeps its command inside the app, which is why the whole path is written out.)" ;;
    esac
  fi
}

# Without a Tailscale container: the app alone, either on this computer only (compose.local.yaml, which publishes
# port 8080) or with a certificate of your own (compose.tls.yaml, whose address is whatever OPENHAMMY_ORIGIN says).
if [ "$has_tailscale_service" = 0 ]; then
  # The app answers, so it has written its database. If the folder on this computer has none, Docker's Linux machine
  # cannot see this folder and the data is going into the machine, not onto this disk (Colima, outside the home folder).
  if [ -n "$data_folder" ] && [ ! -e "$data_folder/openhammy.sqlite" ]; then
    problem "openHammy is running, but it is not saving to $data_folder on this computer: the database is not there." \
      "Docker's Linux machine cannot see this folder, so the data is going into the machine instead. This happens with" \
      "Colima when the openHammy folder is outside your home folder. Stop it, then either move the clone under your" \
      "home folder, or share its folder with Colima:" \
      "" \
      "  docker compose down" \
      "  colima stop; colima start --mount \$HOME:w --mount $(quote "$(dirname "$folder")"):w" \
      "" \
      "Keep --mount \$HOME:w in it: --mount replaces Colima's list of shared folders. Then run ./start.sh again." \
      "(If you use Docker Desktop or OrbStack, share this folder in their settings instead.)" \
      "More in \"On a Mac\" in docs/install.md."
    exit 1
  fi
  if compose port openhammy 8080 >/dev/null 2>&1; then
    require_local_address openhammy
    local_url="http://$(published_address openhammy)"
    running_at "$local_url"
    info "That address works on this computer only, which is all you need to use it here (Chrome or Edge, for riding)." \
      "Using it on other devices too? Add Tailscale: run \"docker compose down\", then remove COMPOSE_FILE from .env and" \
      "see step 3 of docs/install.md."
    suggest_host_tailscale '' openhammy
    exit 0
  fi
  origin=$(origins | head -n 1)
  if [ -n "$origin" ]; then
    running_at "$origin"
    show_qr "$origin"
  else
    say '' "openHammy is running. This setup has no Tailscale container, so there is no address to look up." \
      "Open it at the name of this computer on port 443 (docs/https.md), and set OPENHAMMY_ORIGIN in .env to that address."
  fi
  exit 0
fi

require_local_address tailscale
local_url="http://$(published_address tailscale)"

# Without a Tailscale key the container only holds the network: openHammy answers on this computer alone.
# The variable is read by the shell inside the container, not by this one.
# shellcheck disable=SC2016
key=$(in_tailscale sh -c 'if [ -n "$TS_AUTHKEY" ]; then echo key; else echo nokey; fi')
if [ "$key" = nokey ]; then
  if serve_json_is_a_folder; then
    say '' "openHammy is running at $local_url (on this computer only), but not from this folder."
    explain_serve_json
    exit 1
  fi
  running_at "$local_url"
  info "That address works on this computer only, which is all you need to use it here (Chrome or Edge, for riding)." \
    "Using it on other devices too? Add a Tailscale key: put it in .env (TS_AUTHKEY, step 3c in docs/install.md)" \
    "and run ./start.sh again."
  suggest_host_tailscale '' tailscale
  exit 0
fi

# ---- Wait for Tailscale ----

waited=0
state=
while :; do
  state=$(tailscale_in_container status --json | json_string BackendState)
  [ "$state" = Running ] && break
  [ "$waited" -lt "$WAIT_TAILSCALE" ] || break
  sleep "$POLL"
  waited=$((waited + POLL))
done

if [ "$state" != Running ]; then
  container=$(container_state tailscale)
  say '' "openHammy is running at $local_url (on this computer only), but Tailscale is not ready."
  if serve_json_is_a_folder; then
    explain_serve_json
  elif [ "$container" != running ]; then
    problem "The Tailscale container is \"${container:-missing}\", not running. If it keeps restarting, the key in .env has expired" \
      "or was already used: make a new one (step 3c in docs/install.md), put it in .env and run ./start.sh again."
    printf '\nThe end of the Tailscale log:\n' >&2
    compose logs --no-color --tail 15 tailscale >&2
  elif [ "$state" = NeedsLogin ] || [ "$state" = NoState ]; then
    problem "Tailscale is not signed in. The key in .env (TS_AUTHKEY) is probably expired or was already used." \
      "Make a new key (step 3c in docs/install.md), put it in .env, and run ./start.sh again."
  elif [ "$state" = NeedsMachineAuth ]; then
    problem "Tailscale is signed in, but your tailnet wants someone to approve the machine \"openhammy\"." \
      "Open the Machines page of the Tailscale admin console and approve it."
  else
    problem "Tailscale says: ${state:-nothing (it is not answering)}. docker compose logs tailscale shows more."
    printf '\nThe end of the Tailscale log:\n' >&2
    compose logs --no-color --tail 15 tailscale >&2
  fi
  suggest_host_tailscale ask tailscale
  exit 1
fi

status_json=$(tailscale_in_container status --json)
name=$(printf '%s\n' "$status_json" | self_name)
if [ -z "$name" ]; then
  problem "Tailscale is running but did not give its machine name. Look for \"openhammy\" on the Machines page of the" \
    "admin console, and open https://openhammy.<your-tailnet>.ts.net."
  exit 1
fi
url="https://$name"

running_at "$url"
show_qr "$url"
info '' 'Scan the code with the phone camera, with Tailscale switched on in the phone.' \
  'The first visit can take up to half a minute while Tailscale gets the HTTPS certificate.'

if printf '%s\n' "$status_json" | grep -E '"CertDomains":[[:space:]]*null' >/dev/null 2>&1; then
  say '' "Tailscale has no HTTPS certificates for your tailnet yet, so this address will not open until you press" \
    "Enable HTTPS on the DNS page of the admin console (step 3b in docs/install.md)."
fi
check_origin "$url"
