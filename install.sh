#!/bin/sh
# One-command installer and updater for openHammy.
#
#   curl -fsSL https://raw.githubusercontent.com/openhammy/openHammy/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/openhammy/openHammy/main/install.sh | sh -s -- --update
#
# Interactive use reads prompts from /dev/tty (not piped stdin), so curling into sh works safely.
# With no terminal (or --non-interactive / --yes), it defaults to local mode on this computer only.
#
# Options:
#   --mode local|tailscale|tls   setup mode (default: local)
#   --dir PATH                   install folder (default: ~/openhammy)
#   --port PORT                  host port on 127.0.0.1 (default: 8080)
#   --update                     update an existing install while keeping .env and openhammy-data
#   --build                      build the image from source instead of checking for a release image
#   --non-interactive, --yes     do not prompt; use defaults or fail with exit 3 if a key is missing
#   --ts-authkey-file PATH       read TS_AUTHKEY from a file (never pass a key as a CLI argument)
#   -h, --help                   show this help
#
# Exit codes:
#   0  openHammy is running and healthy (or --help / tls instructions shown)
#   1  Docker, download, update or startup failure
#   2  missing required tool or invalid option
#   3  non-interactive run missing required input (such as Tailscale without TS_AUTHKEY)
#   4  chosen port is already in use
#
# Environment overrides (used by tests):
#   OPENHAMMY_INSTALL_REPO       git URL (default: https://github.com/openhammy/openHammy.git)
#   OPENHAMMY_INSTALL_TARBALL    tarball URL when git is missing
#   OPENHAMMY_INSTALL_IMAGE      release image to inspect with docker manifest inspect
#
# POSIX sh: works with macOS /bin/sh, dash, and busybox sh. Wrapped in main() so a partial
# download piped into sh never runs half a script.

set -u

main() {
  REPO_URL=${OPENHAMMY_INSTALL_REPO:-https://github.com/openhammy/openHammy.git}
  TARBALL_URL=${OPENHAMMY_INSTALL_TARBALL:-https://github.com/openhammy/openHammy/archive/refs/heads/main.tar.gz}
  RELEASE_IMAGE=${OPENHAMMY_INSTALL_IMAGE:-ghcr.io/openhammy/openhammy:1}
  TAILSCALE_SOCKET=/tmp/tailscaled.sock
  DEFAULT_DIR="${HOME:-.}/openhammy"
  DEFAULT_PORT=8080

  mode=
  mode_given=0
  install_dir=
  dir_given=0
  port=
  port_given=0
  do_update=0
  force_build=0
  non_interactive=0
  ts_authkey_file=
  compose_v1=0
  use_build=0
  interactive=0
  env_tmp=
  dl_tmp=
  REPLY_TTY=
  REPLY_SECRET=

  # Invoked indirectly via trap cleanup EXIT.
  # shellcheck disable=SC2329
  cleanup() {
    [ -n "${env_tmp:-}" ] && rm -f "$env_tmp" 2>/dev/null || true
    [ -n "${dl_tmp:-}" ] && rm -rf "$dl_tmp" 2>/dev/null || true
  }
  trap cleanup EXIT

  say() { printf '%s\n' "$@"; }
  err() { printf '%s\n' "$@" >&2; }

  usage() {
    say 'Usage: install.sh [options]' \
      '' \
      'One-command installer and updater for openHammy.' \
      '' \
      '  --mode local|tailscale|tls   setup mode (default: local)' \
      '  --dir PATH                   install folder (default: ~/openhammy)' \
      '  --port PORT                  host port on 127.0.0.1 (default: 8080)' \
      '  --update                     update an existing install (keeps .env and openhammy-data)' \
      '  --build                      build the image from source instead of checking the release image' \
      '  --non-interactive, --yes     do not prompt; use defaults or exit 3 if input is missing' \
      '  --ts-authkey-file PATH       read TS_AUTHKEY from a file (never pass a key as an argument)' \
      '  -h, --help                   show this help' \
      '' \
      'Exit codes: 0 healthy, 1 docker/start error, 2 missing tool or bad flag, 3 missing input, 4 busy port.'
  }

  # Read one line from /dev/tty (never from piped stdin).
  prompt_tty() {
    pt_label=$1
    pt_default=${2:-}
    REPLY_TTY=
    if [ -n "$pt_default" ]; then
      printf '%s [%s]: ' "$pt_label" "$pt_default" >/dev/tty
    else
      printf '%s: ' "$pt_label" >/dev/tty
    fi
    if IFS= read -r REPLY_TTY </dev/tty; then
      REPLY_TTY=$(printf '%s' "$REPLY_TTY" | tr -d '\r')
    else
      REPLY_TTY=
    fi
    [ -n "$REPLY_TTY" ] || REPLY_TTY=$pt_default
  }

  # Read a secret from /dev/tty with echo turned off and guaranteed restore on exit/interrupt.
  prompt_secret_tty() {
    ps_label=$1
    REPLY_SECRET=
    ps_saved_stty=$(stty -g </dev/tty 2>/dev/null) || ps_saved_stty=
    restore_tty() {
      if [ -n "${ps_saved_stty:-}" ]; then
        stty "$ps_saved_stty" </dev/tty 2>/dev/null || true
      else
        stty echo </dev/tty 2>/dev/null || true
      fi
    }
    if ! stty -echo </dev/tty 2>/dev/null; then
      err 'ERROR: Cannot disable terminal echo to read TS_AUTHKEY safely.' \
        'Add TS_AUTHKEY=tskey-auth-... to docker/.env (chmod 600) or use --ts-authkey-file PATH.'
      return 3
    fi
    trap 'restore_tty; cleanup; exit 130' INT TERM HUP
    printf '%s: ' "$ps_label" >/dev/tty
    if IFS= read -r REPLY_SECRET </dev/tty; then
      REPLY_SECRET=$(printf '%s' "$REPLY_SECRET" | tr -d '\r')
    else
      REPLY_SECRET=
    fi
    restore_tty
    printf '\n' >/dev/tty
    trap cleanup EXIT
    trap - INT TERM HUP
    return 0
  }

  # Parse CLI arguments. Reject secret-looking flags explicitly.
  while [ "$#" -gt 0 ]; do
    case $1 in
      --mode)
        [ "$#" -ge 2 ] || { err 'ERROR: --mode requires a value (local, tailscale, or tls).'; exit 2; }
        mode=$2; mode_given=1; shift 2 ;;
      --mode=*)
        mode=${1#*=}; mode_given=1; shift ;;
      --dir)
        [ "$#" -ge 2 ] || { err 'ERROR: --dir requires a folder path.'; exit 2; }
        install_dir=$2; dir_given=1; shift 2 ;;
      --dir=*)
        install_dir=${1#*=}; dir_given=1; shift ;;
      --port)
        [ "$#" -ge 2 ] || { err 'ERROR: --port requires a port number.'; exit 2; }
        port=$2; port_given=1; shift 2 ;;
      --port=*)
        port=${1#*=}; port_given=1; shift ;;
      --update)
        do_update=1; shift ;;
      --build)
        force_build=1; shift ;;
      --non-interactive | --yes | -y)
        non_interactive=1; shift ;;
      --ts-authkey-file)
        [ "$#" -ge 2 ] || { err 'ERROR: --ts-authkey-file requires a file path.'; exit 2; }
        ts_authkey_file=$2; shift 2 ;;
      --ts-authkey-file=*)
        ts_authkey_file=${1#*=}; shift ;;
      --ts-key | --ts-key=* | --ts-authkey | --ts-authkey=*)
        err 'ERROR: Never pass TS_AUTHKEY as a command-line argument.' \
          'Use the hidden prompt, put it in docker/.env (chmod 600), or pass --ts-authkey-file PATH.'
        exit 2 ;;
      -h | --help)
        usage; exit 0 ;;
      *)
        err "ERROR: Unknown option: $1" ''
        usage >&2
        exit 2 ;;
    esac
  done

  if [ "$mode_given" = 1 ]; then
    case $mode in
      local | tailscale | tls) ;;
      *) err "ERROR: Invalid mode '$mode'. Choose local, tailscale, or tls."; exit 2 ;;
    esac
  fi

  validate_port() {
    case $1 in
      '' | *[!0-9]*) return 1 ;;
    esac
    [ "$1" -ge 1 ] && [ "$1" -le 65535 ] 2>/dev/null
  }

  if [ "$port_given" = 1 ] && ! validate_port "$port"; then
    err "ERROR: Invalid port '$port'. Choose a number between 1 and 65535."
    exit 2
  fi

  # Determine whether /dev/tty is usable for interactive prompts.
  if [ "$non_interactive" = 0 ] && [ -r /dev/tty ] && [ -w /dev/tty ] && ( : </dev/tty ) 2>/dev/null; then
    interactive=1
  else
    interactive=0
  fi

  say 'openHammy installer' 'Checking host tools ...'

  # --- Docker checks ---
  if ! command -v docker >/dev/null 2>&1; then
    err '  docker      NOT FOUND' '' \
      'Docker is required to run openHammy. Nothing was changed.' \
      '  Mac:     Install Docker Desktop or OrbStack, or: brew install colima docker docker-compose docker-buildx' \
      '  Linux:   https://docs.docker.com/engine/install/' \
      '  Windows: Install Docker Desktop, then run this inside WSL2 Ubuntu or Git Bash.' \
      'Start Docker and run this command again.'
    exit 2
  fi
  docker_ver=$(docker --version 2>/dev/null | awk '{print $3}' | tr -d ',')
  say "  docker      found${docker_ver:+ ($docker_ver)}"

  if docker compose version >/dev/null 2>&1; then
    compose_v1=0
    compose_ver=$(docker compose version --short 2>/dev/null | tr -d 'v')
    say "  compose     found${compose_ver:+ ($compose_ver)}"
  elif command -v docker-compose >/dev/null 2>&1; then
    compose_v1=1
    compose_ver=$(docker-compose --version 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i~/[0-9]+\.[0-9]+/){print $i; exit}}' | tr -d ',v')
    say "  compose     found standalone docker-compose${compose_ver:+ ($compose_ver)}"
  else
    err '  compose     NOT FOUND' '' \
      'Docker Compose is required to run openHammy. Nothing was changed.' \
      'On a Mac with Homebrew (Colima):' \
      '  brew install docker-compose' \
      '  Add this line to ~/.docker/config.json (keep one, do not add a second):' \
      '    "cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]' \
      'On Linux: install the docker-compose-plugin package (https://docs.docker.com/engine/install/).'
    exit 2
  fi

  compose() {
    if [ "$compose_v1" = 1 ]; then docker-compose "$@"; else docker compose "$@"; fi
  }

  if ! docker info >/dev/null 2>&1; then
    err '' 'Docker is installed but not running, or this user cannot use it.' \
      'Start Docker Desktop or OrbStack, or run "colima start", and run this command again.'
    exit 1
  fi

  # Decide whether we pull a published release image or build from source.
  if [ "$force_build" = 1 ]; then
    use_build=1
    say '  release     --build requested; will build from source (needs buildx)'
  elif docker manifest inspect "$RELEASE_IMAGE" >/dev/null 2>&1; then
    use_build=0
    say "  release     found $RELEASE_IMAGE"
  else
    use_build=1
    say '  release     none published yet; will build from source (needs buildx)'
  fi

  if [ "$use_build" = 1 ]; then
    if docker buildx version >/dev/null 2>&1; then
      buildx_ver=$(docker buildx version 2>/dev/null | awk '{print $2}' | tr -d 'v')
      say "  buildx      found${buildx_ver:+ ($buildx_ver)}"
    else
      err '  buildx      NOT FOUND' '' \
        'Building openHammy from source needs Docker BuildKit (the "buildx" plugin).' \
        'On a Mac with Homebrew (Colima):' \
        '  brew install docker-buildx' \
        '  ~/.docker/config.json probably has this line already from setting up Compose; only if missing, add:' \
        '    "cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]' \
        'On Linux: install the docker-buildx-plugin package (https://docs.docker.com/engine/install/).' \
        'Docker Desktop and OrbStack include it already.'
      exit 2
    fi
  fi

  has_git=0
  if command -v git >/dev/null 2>&1; then
    has_git=1
    git_ver=$(git --version 2>/dev/null | awk '{print $3}')
    say "  git         found${git_ver:+ ($git_ver)}"
  else
    say '  git         not found (will use source tarball download)'
  fi

  # --- Helpers for .env, ports, and downloading ---

  dotenv_get() {
    dg_file=$1
    dg_key=$2
    [ -f "$dg_file" ] || return 0
    awk -v k="$dg_key" '
      {
        line = $0
        sub(/\r$/, "", line)
        trimmed = line
        sub(/^[[:space:]]+/, "", trimmed)
        if (index(trimmed, k "=") == 1) {
          val = substr(trimmed, length(k) + 2)
          sub(/[[:space:]]+$/, "", val)
          if ((substr(val, 1, 1) == "\"" && substr(val, length(val), 1) == "\"") ||
              (substr(val, 1, 1) == "\047" && substr(val, length(val), 1) == "\047")) {
            val = substr(val, 2, length(val) - 2)
          }
          last = val
          found = 1
        }
      }
      END { if (found) print last }
    ' "$dg_file"
  }

  # Atomically write KEY=VALUE into docker/.env with umask 077 and mode 0600.
  # Never uses sed on the value so special characters in keys survive unchanged.
  dotenv_set() {
    ds_file=$1
    ds_key=$2
    ds_val=$3
    ds_dir=$(dirname "$ds_file")
    mkdir -p "$ds_dir" || return 1
    env_tmp="${ds_file}.tmp.$$"
    (
      umask 077 &&
      : > "$env_tmp" &&
      chmod 600 "$env_tmp" &&
      if [ -f "$ds_file" ]; then
        awk -v k="$ds_key" '
          {
            line = $0
            sub(/\r$/, "", line)
            trimmed = line
            sub(/^[[:space:]]+/, "", trimmed)
            if (index(trimmed, k "=") == 1) next
            print line
          }
        ' "$ds_file" > "$env_tmp"
      fi &&
      printf '%s=%s\n' "$ds_key" "$ds_val" >> "$env_tmp"
    ) || { rm -f "$env_tmp" 2>/dev/null || true; env_tmp=; return 1; }
    chmod 600 "$env_tmp" || { rm -f "$env_tmp" 2>/dev/null || true; env_tmp=; return 1; }
    mv -f "$env_tmp" "$ds_file" || { rm -f "$env_tmp" 2>/dev/null || true; env_tmp=; return 1; }
    env_tmp=
    chmod 600 "$ds_file"
  }

  dotenv_unset() {
    du_file=$1
    du_key=$2
    [ -f "$du_file" ] || return 0
    env_tmp="${du_file}.tmp.$$"
    (
      umask 077 &&
      awk -v k="$du_key" '
        {
          line = $0
          sub(/\r$/, "", line)
          trimmed = line
          sub(/^[[:space:]]+/, "", trimmed)
          if (index(trimmed, k "=") == 1) next
          print line
        }
      ' "$du_file" > "$env_tmp"
    ) || { rm -f "$env_tmp" 2>/dev/null || true; env_tmp=; return 1; }
    chmod 600 "$env_tmp" || { rm -f "$env_tmp" 2>/dev/null || true; env_tmp=; return 1; }
    mv -f "$env_tmp" "$du_file" || { rm -f "$env_tmp" 2>/dev/null || true; env_tmp=; return 1; }
    env_tmp=
    chmod 600 "$du_file"
  }

  ensure_env_file() {
    ee_file=$1
    ee_example=$2
    if [ ! -f "$ee_file" ]; then
      env_tmp="${ee_file}.tmp.$$"
      (
        umask 077 &&
        if [ -f "$ee_example" ]; then
          cp "$ee_example" "$env_tmp"
        else
          : > "$env_tmp"
        fi &&
        chmod 600 "$env_tmp"
      ) || { rm -f "$env_tmp" 2>/dev/null || true; env_tmp=; return 1; }
      mv -f "$env_tmp" "$ee_file" || { rm -f "$env_tmp" 2>/dev/null || true; env_tmp=; return 1; }
      env_tmp=
    fi
    chmod 600 "$ee_file"
  }

  is_port_busy() {
    ipb_port=$1
    if command -v lsof >/dev/null 2>&1; then
      lsof -nP -iTCP:"$ipb_port" -sTCP:LISTEN >/dev/null 2>&1 && return 0
      return 1
    fi
    if command -v ss >/dev/null 2>&1; then
      ss -ltn 2>/dev/null | awk '{print $4}' | grep -E "[:.]${ipb_port}\$" >/dev/null 2>&1 && return 0
      return 1
    fi
    if command -v nc >/dev/null 2>&1; then
      nc -z 127.0.0.1 "$ipb_port" >/dev/null 2>&1 && return 0
      return 1
    fi
    return 1
  }

  read_key_file() {
    rkf_path=$1
    if [ ! -f "$rkf_path" ] || [ ! -r "$rkf_path" ]; then
      err "ERROR: Cannot read --ts-authkey-file '$rkf_path'."
      exit 2
    fi
    REPLY_SECRET=$(awk '
      {
        line = $0
        sub(/\r$/, "", line)
        sub(/^[[:space:]]+/, "", line)
        sub(/[[:space:]]+$/, "", line)
        if (line != "") { print line; exit }
      }
    ' "$rkf_path")
    if [ -z "$REPLY_SECRET" ]; then
      err "ERROR: --ts-authkey-file '$rkf_path' is empty."
      exit 3
    fi
  }

  download_tarball() {
    dt_dest=$1
    if command -v curl >/dev/null 2>&1; then
      curl -fsSL "$TARBALL_URL" -o "$dt_dest"
    elif command -v wget >/dev/null 2>&1; then
      wget -qO "$dt_dest" "$TARBALL_URL"
    else
      err 'ERROR: Neither git nor curl/wget is available to download openHammy.'
      exit 2
    fi
  }

  # Copy extracted/cloned repo tree into $2 without overwriting docker/.env, openhammy-data, or certs.
  copy_tree_preserving_state() {
    ct_src=$1
    ct_dest=$2
    rm -rf "$ct_src/docker/.env" "$ct_src/docker/openhammy-data" "$ct_src/docker/certs"
    mkdir -p "$ct_dest" || return 1
    cp -R "$ct_src"/. "$ct_dest"/ || return 1
  }

  fetch_source_fresh() {
    fs_dir=$1
    dl_tmp=$(mktemp -d "${TMPDIR:-/tmp}/openhammy-dl.XXXXXX") || {
      err 'ERROR: Could not create temporary directory for download.'
      exit 1
    }
    if [ "$has_git" = 1 ]; then
      say '' "Downloading openHammy to $fs_dir ..."
      git clone --depth 1 "$REPO_URL" "$dl_tmp/repo" || {
        err "ERROR: Could not clone $REPO_URL."
        exit 1
      }
      copy_tree_preserving_state "$dl_tmp/repo" "$fs_dir" || {
        err "ERROR: Could not copy repository files into $fs_dir."
        exit 1
      }
      rm -rf "$dl_tmp"
      dl_tmp=
      return 0
    fi
    if ! command -v tar >/dev/null 2>&1; then
      err 'ERROR: tar is required to extract openHammy when git is not installed.'
      exit 2
    fi
    say '' "Downloading openHammy tarball to $fs_dir ..."
    download_tarball "$dl_tmp/openhammy.tar.gz" || {
      err "ERROR: Could not download $TARBALL_URL."
      exit 1
    }
    mkdir -p "$dl_tmp/extract" || exit 1
    tar -xzf "$dl_tmp/openhammy.tar.gz" -C "$dl_tmp/extract" || {
      err 'ERROR: Could not extract downloaded tarball.'
      exit 1
    }
    fs_top=$(find "$dl_tmp/extract" -mindepth 1 -maxdepth 1 -type d | head -n 1)
    if [ -z "$fs_top" ] || [ ! -f "$fs_top/docker/compose.yaml" ]; then
      err 'ERROR: Downloaded archive does not contain docker/compose.yaml.'
      exit 1
    fi
    copy_tree_preserving_state "$fs_top" "$fs_dir" || {
      err "ERROR: Could not copy extracted files into $fs_dir."
      exit 1
    }
    rm -rf "$dl_tmp"
    dl_tmp=
  }

  refresh_source_update() {
    rs_dir=$1
    if [ -d "$rs_dir/.git" ] && [ "$has_git" = 1 ]; then
      say 'Pulling latest files (git pull --ff-only) ...'
      git -C "$rs_dir" pull --ff-only || {
        err "ERROR: git pull --ff-only failed in $rs_dir. Resolve local changes and try again."
        exit 1
      }
      return 0
    fi
    if ! command -v tar >/dev/null 2>&1; then
      err 'ERROR: tar is required to update openHammy without git.'
      exit 2
    fi
    say 'Refreshing files from source tarball (preserving .env, openhammy-data, and certs) ...'
    dl_tmp=$(mktemp -d "${TMPDIR:-/tmp}/openhammy-dl.XXXXXX") || {
      err 'ERROR: Could not create temporary directory for download.'
      exit 1
    }
    download_tarball "$dl_tmp/openhammy.tar.gz" || {
      err "ERROR: Could not download $TARBALL_URL."
      exit 1
    }
    mkdir -p "$dl_tmp/extract" || exit 1
    tar -xzf "$dl_tmp/openhammy.tar.gz" -C "$dl_tmp/extract" || {
      err 'ERROR: Could not extract downloaded tarball.'
      exit 1
    }
    rs_top=$(find "$dl_tmp/extract" -mindepth 1 -maxdepth 1 -type d | head -n 1)
    if [ -z "$rs_top" ] || [ ! -f "$rs_top/docker/compose.yaml" ]; then
      err 'ERROR: Downloaded archive does not contain docker/compose.yaml.'
      exit 1
    fi
    copy_tree_preserving_state "$rs_top" "$rs_dir" || {
      err "ERROR: Could not copy updated files into $rs_dir."
      exit 1
    }
    rm -rf "$dl_tmp"
    dl_tmp=
  }

  run_update() {
    ru_dir=$1
    ru_docker="$ru_dir/docker"
    ru_env="$ru_docker/.env"
    ru_example="$ru_docker/.env.example"
    say '' "Updating openHammy in $ru_dir ..."
    if [ -f "$ru_env" ]; then
      say "Preserved $ru_env and openhammy-data."
    fi
    # Update repository files first so compose pull reads the newest compose.yaml (docs/update.md).
    refresh_source_update "$ru_dir"
    ensure_env_file "$ru_env" "$ru_example" || {
      err "ERROR: Could not ensure $ru_env."
      exit 1
    }
    if [ "$use_build" = 1 ]; then
      say 'Source-build mode: skipping docker compose pull (no published image yet).'
    else
      say 'Pulling latest image (docker compose pull) ...'
      (cd "$ru_docker" && compose pull) || {
        err 'ERROR: docker compose pull failed.'
        exit 1
      }
    fi
    say 'Rebuilding and restarting openHammy ...'
    if ! run_start "$ru_docker"; then
      exit 1
    fi
  }

  run_start() {
    rs_docker=$1
    shift_build=
    [ "$use_build" = 1 ] && shift_build='--build'
    shift_quiet=
    [ "$interactive" = 0 ] && shift_quiet='--quiet'
    # shellcheck disable=SC2086
    sh "$rs_docker/start.sh" $shift_build $shift_quiet
  }

  detect_tailscale_origin() {
    dto_docker=$1
    dto_json=$(cd "$dto_docker" && compose exec -T tailscale tailscale "--socket=$TAILSCALE_SOCKET" status --json 2>/dev/null) || return 1
    dto_name=$(printf '%s\n' "$dto_json" | awk '/^[[:space:]]*"Self":/ { inside = 1 } inside && /"DNSName":/ { print; exit }' |
      sed 's/.*"DNSName":[[:space:]]*"\([^"]*\)".*/\1/; s/\.$//')
    [ -n "$dto_name" ] || return 1
    printf 'https://%s\n' "$dto_name"
  }

  apply_linux_uid_gid() {
    al_env=$1
    [ "$(uname -s 2>/dev/null)" = Linux ] || return 0
    al_uid=$(id -u 2>/dev/null) || return 0
    al_gid=$(id -g 2>/dev/null) || return 0
    # Never write UID/GID 0 so the container stays non-root (user 1000).
    if [ "$al_uid" != 0 ] && [ "$al_uid" != 1000 ] && [ -z "$(dotenv_get "$al_env" OPENHAMMY_UID)" ]; then
      dotenv_set "$al_env" OPENHAMMY_UID "$al_uid" || return 1
    fi
    if [ "$al_uid" != 0 ] && [ "$al_gid" != 1000 ] && [ -z "$(dotenv_get "$al_env" OPENHAMMY_GID)" ]; then
      dotenv_set "$al_env" OPENHAMMY_GID "$al_gid" || return 1
    fi
  }

  print_tls_steps() {
    pt_docker=$1
    say '' \
      'Advanced HTTPS certificate setup (docs/https.md):' \
      "  1. Put openhammy.crt and openhammy.key in $pt_docker/certs/." \
      "  2. Set OPENHAMMY_ORIGIN=https://<your-host> and COMPOSE_FILE=compose.tls.yaml in $pt_docker/.env." \
      "  3. Run: sh $pt_docker/start.sh$([ "$use_build" = 1 ] && printf ' --build')"
  }

  show_next_steps() {
    sn_dir=$1
    sn_mode=$2
    sn_port=$3
    say '' \
      'Next steps:'
    if [ "$sn_mode" = tailscale ]; then
      say '  1. Open the https:// address above and choose your household password (first visitor sets it).' \
        '  2. On Tailscale Machines, open openhammy > ... > Disable Key Expiry.' \
        "  3. Back up $sn_dir/docker/openhammy-data."
    else
      say "  1. Open http://127.0.0.1:$sn_port in Chrome or Edge and choose your household password." \
        "  2. Back up $sn_dir/docker/openhammy-data."
    fi
    say 'Update later: curl -fsSL https://raw.githubusercontent.com/openhammy/openHammy/main/install.sh | sh -s -- --update' \
      "Stop:         cd $sn_dir/docker && docker compose stop"
  }

  # --- Choose install directory ---
  if [ "$dir_given" = 0 ]; then
    if [ "$interactive" = 1 ]; then
      say '' 'Where should openHammy be installed?' "  Default: $DEFAULT_DIR"
      prompt_tty '  Folder [Enter for default]' "$DEFAULT_DIR"
      install_dir=$REPLY_TTY
    else
      install_dir=$DEFAULT_DIR
    fi
  fi
  [ -n "$install_dir" ] || install_dir=$DEFAULT_DIR

  docker_dir="$install_dir/docker"
  env_file="$docker_dir/.env"
  env_example="$docker_dir/.env.example"

  existing=0
  if [ -f "$docker_dir/compose.yaml" ] && [ -f "$env_file" ]; then
    existing=1
  fi

  # --- Handle --update ---
  if [ "$do_update" = 1 ]; then
    if [ ! -f "$docker_dir/compose.yaml" ]; then
      err "ERROR: No existing openHammy install found at $install_dir." \
        'Run install.sh without --update to install it first.'
      exit 1
    fi
    run_update "$install_dir"
    exit 0
  fi

  # --- Handle existing install (second run) ---
  configure_existing=0
  if [ "$existing" = 1 ]; then
    if [ "$mode_given" = 1 ] || [ "$port_given" = 1 ] || [ -n "$ts_authkey_file" ]; then
      configure_existing=1
    elif [ "$interactive" = 1 ]; then
      say '' "Found existing install at $install_dir (keeps .env and openhammy-data intact)." \
        '  1) Start and show address (keep current settings)  [default]' \
        '  2) Update openHammy' \
        '  3) Change setup (port or Tailscale)'
      prompt_tty '  Choice' '1'
      case $REPLY_TTY in
        1 | '')
          run_start "$docker_dir" || exit 1
          exit 0 ;;
        2)
          run_update "$install_dir"
          exit 0 ;;
        3)
          configure_existing=1 ;;
        *)
          err "ERROR: Invalid choice '$REPLY_TTY'."
          exit 2 ;;
      esac
    else
      say '' "Found existing install at $install_dir (keeps .env and openhammy-data intact)."
      run_start "$docker_dir" || exit 1
      exit 0
    fi
  fi

  # Remember previous mode/compose file when reconfiguring an existing install.
  prev_compose_file=
  prev_mode=
  if [ "$existing" = 1 ]; then
    prev_compose_file=$(dotenv_get "$env_file" COMPOSE_FILE)
    case $prev_compose_file in
      compose.local.yaml) prev_mode=local ;;
      compose.tls.yaml) prev_mode=tls ;;
      *)
        if [ -n "$(dotenv_get "$env_file" TS_AUTHKEY)" ]; then
          prev_mode=tailscale
        else
          prev_mode=local
        fi ;;
    esac
  fi

  # --- Choose mode ---
  if [ "$mode_given" = 0 ]; then
    if [ "$existing" = 1 ] && { [ "$interactive" = 0 ] || [ -n "$ts_authkey_file" ]; }; then
      if [ -n "$ts_authkey_file" ]; then
        mode=tailscale
      else
        mode=$prev_mode
      fi
    elif [ "$interactive" = 1 ]; then
      say '' 'How do you want to use openHammy?' \
        '  1) This computer only (no account, no keys, Chrome or Edge)  [default]' \
        '  2) Also on phones and other devices (Tailscale, free account)' \
        '  3) Advanced: own HTTPS certificate (prints docs/https.md steps)'
      prompt_tty '  Choice' '1'
      case $REPLY_TTY in
        1 | '') mode=local ;;
        2) mode=tailscale ;;
        3) mode=tls ;;
        *) err "ERROR: Invalid choice '$REPLY_TTY'."; exit 2 ;;
      esac
    else
      mode=local
    fi
  fi

  if [ "$mode" = tls ]; then
    print_tls_steps "$docker_dir"
    exit 0
  fi

  # --- Choose port ---
  if [ "$port_given" = 0 ]; then
    current_port=
    [ -f "$env_file" ] && current_port=$(dotenv_get "$env_file" OPENHAMMY_PORT)
    if [ "$interactive" = 1 ]; then
      prompt_tty 'Port on this computer' "${current_port:-$DEFAULT_PORT}"
      port=$REPLY_TTY
      if ! validate_port "$port"; then
        err "ERROR: Invalid port '$port'. Choose a number between 1 and 65535."
        exit 2
      fi
    else
      port=${current_port:-$DEFAULT_PORT}
    fi
  fi

  # Check port availability for fresh installs or when switching to a different port.
  check_port=1
  if [ "$existing" = 1 ]; then
    old_port=$(dotenv_get "$env_file" OPENHAMMY_PORT)
    [ -n "$old_port" ] || old_port=$DEFAULT_PORT
    if [ "$port" = "$old_port" ]; then
      check_port=0
    fi
  fi
  if [ "$check_port" = 1 ] && is_port_busy "$port"; then
    err "ERROR: Port $port is already in use on this computer." \
      'Choose a free port with --port <port> (nothing was changed).'
    exit 4
  fi
  [ "$check_port" = 1 ] && say "  Port $port is free."

  # --- Resolve Tailscale key before downloading or modifying anything ---
  existing_ts_key=
  [ -f "$env_file" ] && existing_ts_key=$(dotenv_get "$env_file" TS_AUTHKEY)
  new_ts_key=

  if [ "$mode" = tailscale ]; then
    if [ -n "$ts_authkey_file" ]; then
      read_key_file "$ts_authkey_file"
      new_ts_key=$REPLY_SECRET
      REPLY_SECRET=
    elif [ -n "$existing_ts_key" ]; then
      say '  Keeping existing TS_AUTHKEY from .env.'
    elif [ "$interactive" = 1 ]; then
      say '' \
        'Tailscale setup (one-off auth key):' \
        '  1. In https://login.tailscale.com/admin/dns, enable MagicDNS and HTTPS.' \
        '  2. In Settings > Keys, generate an auth key (Reusable off, Ephemeral off).' \
        '  3. Paste it below. Nothing is shown, logged, or sent anywhere except' \
        "     $env_file (mode 0600)." \
        '  Leave blank to start on this computer only and add Tailscale later.'
      prompt_secret_tty '  TS_AUTHKEY (hidden)' || exit $?
      new_ts_key=$REPLY_SECRET
      REPLY_SECRET=
      if [ -z "$new_ts_key" ]; then
        say '  No key entered; switching to local mode (this computer only).'
        mode=local
      fi
    else
      err 'ERROR: Tailscale mode needs TS_AUTHKEY, and no terminal is available to ask safely.' \
        "Add TS_AUTHKEY=tskey-auth-... to $env_file (chmod 600), or pass --ts-authkey-file PATH, then run again."
      exit 3
    fi
  fi

  # --- Download repository if not already present ---
  if [ "$existing" = 0 ] && [ ! -f "$docker_dir/compose.yaml" ]; then
    fetch_source_fresh "$install_dir"
  fi

  # --- Stop previous stack when switching compose files (docker/compose.local.yaml rule) ---
  prev_compose_effective=${prev_compose_file:-compose.yaml}
  case $mode in
    local) target_compose_file=compose.local.yaml ;;
    tailscale) target_compose_file=compose.yaml ;;
    tls) target_compose_file=compose.tls.yaml ;;
  esac
  if [ "$existing" = 1 ] && [ "$prev_compose_effective" != "$target_compose_file" ]; then
    say "Switching from $prev_compose_effective to $target_compose_file: stopping previous containers ..."
    (
      cd "$docker_dir" || exit 1
      if [ -n "$prev_compose_file" ]; then
        COMPOSE_FILE=$prev_compose_file compose down
      else
        compose down
      fi
    ) || {
      err 'ERROR: Could not stop existing containers before switching modes.'
      exit 1
    }
  fi

  # --- Write docker/.env atomically with mode 0600 ---
  ensure_env_file "$env_file" "$env_example" || {
    err "ERROR: Could not create $env_file."
    exit 1
  }

  if [ "$mode" = local ]; then
    dotenv_set "$env_file" COMPOSE_FILE compose.local.yaml || exit 1
    dotenv_set "$env_file" OPENHAMMY_PORT "$port" || exit 1
    apply_linux_uid_gid "$env_file" || exit 1
    say "Wrote $env_file (mode 0600, COMPOSE_FILE=compose.local.yaml)."
  elif [ "$mode" = tailscale ]; then
    # Remove COMPOSE_FILE override so compose.yaml (with Tailscale) is used.
    dotenv_unset "$env_file" COMPOSE_FILE || exit 1
    dotenv_set "$env_file" OPENHAMMY_PORT "$port" || exit 1
    if [ -n "$new_ts_key" ]; then
      dotenv_set "$env_file" TS_AUTHKEY "$new_ts_key" || exit 1
      new_ts_key=
    fi
    say "Wrote $env_file (mode 0600)."
  fi

  # --- Start openHammy via docker/start.sh ---
  if [ "$use_build" = 1 ]; then
    say 'Building and starting openHammy (first run takes a few minutes) ...'
  else
    say 'Starting openHammy ...'
  fi

  if ! run_start "$docker_dir"; then
    exit 1
  fi

  # --- Auto-detect and write OPENHAMMY_ORIGIN in Tailscale mode ---
  if [ "$mode" = tailscale ]; then
    detected_origin=$(detect_tailscale_origin "$docker_dir" || true)
    if [ -n "$detected_origin" ]; then
      current_origin=$(dotenv_get "$env_file" OPENHAMMY_ORIGIN)
      if [ "$current_origin" != "$detected_origin" ]; then
        say "Detected Tailscale address: $detected_origin"
        dotenv_set "$env_file" OPENHAMMY_ORIGIN "$detected_origin" || exit 1
        say 'Updated OPENHAMMY_ORIGIN in .env (mode 0600) and reloading openHammy.'
        run_start "$docker_dir" || exit 1
      fi
    fi
  fi

  if [ "$interactive" = 1 ]; then
    show_next_steps "$install_dir" "$mode" "$port"
  elif [ "$configure_existing" = 1 ]; then
    show_next_steps "$install_dir" "$mode" "$port"
  fi
  exit 0
}

main "$@"
