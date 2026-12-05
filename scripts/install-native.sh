#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077
PATH=/usr/sbin:/usr/bin:/sbin:/bin

release_tag=__DOCA_RELEASE_TAG__
program=/opt/doca
config_dir=/etc/doca
config_file=$config_dir/doca.env
state_dir=/var/lib/doca
unit=doca.service
unit_file=/etc/systemd/system/$unit
listen_host=127.0.0.1
listen_port=39120

fail() {
  printf 'Doca: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'HELP'
Usage: doca-install.sh [--origin URL] [--locale CODE] [--archive FILE]
                       [--admin-login NAME --admin-password-file FILE]

Installs and starts Doca on Debian 12 (amd64, arm64) with systemd.
The first install asks for the administrator, site language, database and
file storage. Providing an administrator password file selects unattended
setup with SQLite and local storage. Use --locale to set the site language.
The default origin is http://127.0.0.1:39120. For a reverse proxy, set the
browser-facing origin with --origin. With --archive, use the matching
release archive and its adjacent .sha256 file.
HELP
}

parse_options() {
  while (($#)); do
    case "$1" in
      --help|-h) usage; exit 0 ;;
      --origin|--locale|--archive|--admin-login|--admin-password-file)
        [[ $# -ge 2 && -n "$2" && "$2" != --* ]] || fail "$1 requires a value."
        case "$1" in
          --origin) requested_origin=$2 ;;
          --locale) requested_locale=$2 ;;
          --archive) local_archive=$2 ;;
          --admin-login) admin_login=$2 ;;
          --admin-password-file) password_file=$2 ;;
        esac
        shift 2 ;;
      *) fail "Unknown option $1. Use --help for usage." ;;
    esac
  done
  if [[ -n "$admin_login" && -z "$password_file" || -z "$admin_login" && -n "$password_file" ]]; then
    fail "Supply --admin-login and --admin-password-file together."
  fi
}

preflight() {
  [[ $EUID == 0 ]] || fail "Run this installer with sudo."
  [[ "$release_tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] \
    || fail "Use doca-install.sh from a Doca release."
  # /etc/os-release is the distro's shell-compatible identification file.
  [[ -r /etc/os-release ]] || fail "This release supports Debian 12."
  . /etc/os-release
  [[ "${ID:-}" == debian && "${VERSION_ID:-}" == 12 ]] \
    || fail "This release supports Debian 12."
  arch=$(dpkg --print-architecture)
  [[ "$arch" == amd64 || "$arch" == arm64 ]] || fail "Unsupported architecture: $arch."
  for tool in curl flock runuser sha256sum systemctl tar; do
    command -v "$tool" >/dev/null || fail "Required tool is missing: $tool."
  done
  systemctl show --property=Version --value >/dev/null || fail "A running systemd manager is required."
  exec 9>/run/lock/doca-install.lock
  flock -n 9 || fail "Another Doca installer is running."

  # Use the generated configuration even when invoked from a Doca shell.
  while IFS= read -r name; do
    case "$name" in
      DOCA_*|DOTENV_CONFIG_*|NODE_OPTIONS|NODE_PATH|TSX_TSCONFIG_PATH) unset "$name" ;;
    esac
  done < <(compgen -e)
}

read_admin_credentials() {
  if [[ -n "$password_file" ]]; then
    [[ -f "$password_file" && -r "$password_file" ]] || fail "Cannot read the administrator password file."
    IFS= read -r admin_password < "$password_file" || [[ -n "$admin_password" ]] \
      || fail "The administrator password file is empty."
  else
    if ! { exec 3<>/dev/tty; } 2>/dev/null; then
      fail "For a non-interactive install, provide --admin-login and --admin-password-file."
    fi
    printf 'Administrator login: ' >&3
    IFS= read -r admin_login <&3 || fail "Administrator setup was interrupted."
    printf 'Administrator password: ' >&3
    IFS= read -rs admin_password <&3 || fail "Administrator setup was interrupted."
    printf '\nConfirm password: ' >&3
    IFS= read -rs confirmation <&3 || fail "Administrator setup was interrupted."
    printf '\n' >&3
    exec 3>&-
    [[ "$admin_password" == "$confirmation" ]] || fail "Passwords differ."
    unset confirmation
  fi
  [[ "$admin_login" =~ ^[a-zA-Z0-9+][a-zA-Z0-9_.@+-]{2,159}$ ]] \
    || fail "Use a 3–160 character administrator login with letters, digits or ._@+-."
  [[ "${#admin_password}" -ge 12 && "${#admin_password}" -le 128 ]] \
    || fail "Use a password with 12–128 characters."
}

download() {
  curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --retry 2 --output "$2" "$1"
}

normalize_origin() {
  "$1" --input-type=module - "$2" <<'JS'
try {
  const url = new URL(process.argv[2]);
  if (!["http:", "https:"].includes(url.protocol) || url.username ||
      url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error();
  }
  console.log(url.origin);
} catch {
  console.error("Use an HTTP(S) origin without credentials, a path, query or fragment.");
  process.exitCode = 1;
}
JS
}

configure_site() (
  local stage=$1 origin=$requested_origin locale=$requested_locale database=sqlite storage=local
  local main_url= webhook_url= plugin_url= bucket= region= endpoint= path_style=no access= secret= token= choice
  cd "$stage/app"
  local -a setup=("$stage/bin/node" --import tsx apps/server/src/bootstrap/native-install.ts)
  if [[ -z "$password_file" ]]; then
    exec 3<>/dev/tty
    if [[ -z "$origin" ]]; then
      printf 'Site URL [http://127.0.0.1:39120]: ' >&3
      IFS= read -r origin <&3
    fi
    if [[ -z "$locale" ]]; then
      "${setup[@]}" locales >&3
      printf 'Site default language [zh]: ' >&3
      IFS= read -r locale <&3
    fi
    printf 'Database, SQLite (1) or PostgreSQL (2) [1]: ' >&3
    IFS= read -r choice <&3
    case "$choice" in
      ""|1) ;;
      2)
        database=postgres
        printf 'Use separate empty databases for the main site, Webhooks and optional plugins.\n' >&3
        printf 'PostgreSQL main database URL: ' >&3
        IFS= read -rs main_url <&3
        printf '\nPostgreSQL Webhook database URL: ' >&3
        IFS= read -rs webhook_url <&3
        printf '\nPostgreSQL shared plugin database URL [optional]: ' >&3
        IFS= read -rs plugin_url <&3
        printf '\n' >&3 ;;
      *) fail "Select database 1 or 2." ;;
    esac

    printf 'File storage, local disk (1) or S3-compatible (2) [1]: ' >&3
    IFS= read -r choice <&3
    case "$choice" in
      ""|1) ;;
      2)
        storage=s3
        printf 'Private S3 bucket: ' >&3
        IFS= read -r bucket <&3
        printf 'S3 region [us-east-1]: ' >&3
        IFS= read -r region <&3
        printf 'Custom S3 endpoint [optional]: ' >&3
        IFS= read -r endpoint <&3
        if [[ -n "$endpoint" ]]; then path_style=yes; fi
        printf 'Use path-style addressing [yes/no, %s]: ' "$path_style" >&3
        IFS= read -r choice <&3
        case "$choice" in
          "") ;;
          y|yes) path_style=yes ;;
          n|no) path_style=no ;;
          *) fail "Enter yes or no for path-style addressing." ;;
        esac
        printf 'S3 access key ID: ' >&3
        IFS= read -rs access <&3
        printf '\nS3 secret access key: ' >&3
        IFS= read -rs secret <&3
        printf '\nS3 session token [optional]: ' >&3
        IFS= read -rs token <&3
        printf '\n' >&3 ;;
      *) fail "Select storage 1 or 2." ;;
    esac
    exec 3>&-
  fi

  DOCA_SETUP_ORIGIN="$origin" DOCA_SETUP_LOCALE="${locale:-zh}" \
  DOCA_SETUP_DATABASE="$database" DOCA_SETUP_STORAGE="$storage" \
  DOCA_SETUP_POSTGRES_URL="$main_url" DOCA_SETUP_WEBHOOK_URL="$webhook_url" DOCA_SETUP_PLUGIN_URL="$plugin_url" \
  DOCA_SETUP_S3_BUCKET="$bucket" DOCA_SETUP_S3_REGION="${region:-us-east-1}" DOCA_SETUP_S3_ENDPOINT="$endpoint" \
  DOCA_SETUP_S3_PATH_STYLE="$path_style" DOCA_SETUP_S3_ACCESS_KEY="$access" \
  DOCA_SETUP_S3_SECRET="$secret" DOCA_SETUP_S3_SESSION_TOKEN="$token" \
    "${setup[@]}" configure > "$stage/.initial-env"
)

stage_installation() {
  local archive="doca-linux-$arch-$release_tag.tar.gz" url stage digest name received
  for path in "$config_dir" "$state_dir" "$unit_file"; do
    [[ ! -e "$path" && ! -L "$path" ]] || fail "Existing path $path requires review."
  done
  local load_state
  load_state=$(systemctl show --property=LoadState --value "$unit") || fail "Cannot check the systemd unit."
  [[ "$load_state" == not-found ]] || fail "An existing $unit requires review."
  if getent passwd doca >/dev/null || getent group doca >/dev/null; then
    fail "An existing doca system account or group requires review."
  fi

  read_admin_credentials
  work=$(mktemp -d /opt/.doca-install.XXXXXXXX)
  trap 'rm -rf -- "$work"' EXIT
  if [[ -n "$local_archive" ]]; then
    cp -- "$local_archive" "$work/$archive"
    cp -- "$local_archive.sha256" "$work/$archive.sha256"
  else
    url="https://github.com/workhold/doca/releases/download/$release_tag/$archive"
    download "$url.sha256" "$work/$archive.sha256"
    printf 'Downloading Doca %s for linux/%s...\n' "$release_tag" "$arch"
    download "$url" "$work/$archive"
  fi
  read -r digest name < "$work/$archive.sha256" || fail "Cannot read the release checksum."
  [[ "$digest" =~ ^[a-f0-9]{64}$ && "$name" == "$archive" ]] \
    || fail "The checksum does not describe the requested release archive."
  received=$(sha256sum "$work/$archive")
  [[ "${received%% *}" == "$digest" ]] || fail "Release archive checksum mismatch."

  stage=$work/program
  install -d -m 0755 "$stage"
  (umask 022; tar -xzf "$work/$archive" -C "$stage" --no-same-owner --no-same-permissions)
  [[ -x "$stage/bin/node" && -f "$stage/app/apps/web/dist/index.html" \
    && -f "$stage/doca.service" && -f "$stage/pdf-requirements.txt" ]] \
    || fail "The release archive is missing runtime files."
  [[ $("$stage/bin/node" -p 'require(process.argv[1]).version' "$stage/app/package.json") == "${release_tag#v}" ]] \
    || fail "The runtime version does not match the installer."
  "$stage/bin/node" -e '
    const net = require("node:net");
    const server = net.createServer();
    server.on("error", () => {
      console.error("The Doca listen address is unavailable.");
      process.exitCode = 1;
    });
    server.listen(Number(process.argv[2]), process.argv[1], () => server.close());
  ' "$listen_host" "$listen_port"

  configure_site "$stage"
  digest=$(sha256sum "$stage/.initial-env")
  printf '%s\n' "${digest%% *}" > "$stage/.configuration-sha256"
  printf '%s\n' "$release_tag" > "$stage/.native-release"
  mv -T -- "$stage" "$program"
}

prepare_site() {
  local loaded_config configured_origin requested stored_locale digest
  [[ ! -L "$config_dir" && ! -L "$config_file" && ! -L "$state_dir" ]] \
    || fail "The configuration or data path requires review."
  if [[ -f "$config_file" ]]; then
    loaded_config=$config_file
  elif [[ -f "$program/.initial-env" && ! -e "$state_dir" ]]; then
    loaded_config=$program/.initial-env
  else
    fail "The site configuration is unavailable. Restore $config_file before retrying."
  fi
  digest=$(sha256sum "$loaded_config")
  [[ "${digest%% *}" == "$(cat "$program/.configuration-sha256")" ]] \
    || fail "Site configuration has changed. Manage the existing service with systemctl."
  configured_origin=$("$program/bin/node" --env-file="$loaded_config" -p 'new URL(process.env.DOCA_ORIGIN).origin')
  if [[ -n "$requested_origin" ]]; then
    requested=$(normalize_origin "$program/bin/node" "$requested_origin") || fail "Invalid site origin."
    [[ "$requested" == "$configured_origin" ]] || fail "This installation already uses $configured_origin."
  fi
  if [[ -n "$requested_locale" ]]; then
    stored_locale=$("$program/bin/node" --env-file="$loaded_config" -p 'process.env.DOCA_INSTALL_LOCALE')
    [[ "$requested_locale" == "$stored_locale" ]] || fail "This installation was created with language $stored_locale."
  fi
  site_origin=$configured_origin

  if ! id -u doca >/dev/null 2>&1; then
    useradd --system --user-group --home-dir "$state_dir" --shell /usr/sbin/nologin doca
  fi
  if [[ ! -f "$config_file" ]]; then
    install -d -m 0750 -o root -g doca "$config_dir"
    local pending_config
    pending_config=$(mktemp "$config_dir/.doca-env.XXXXXXXX")
    install -m 0640 -o root -g doca "$program/.initial-env" "$pending_config"
    mv -T -- "$pending_config" "$config_file"
  fi
  rm -f -- "$program/.initial-env"
  if [[ ! -e "$state_dir" ]]; then
    install -d -m 0750 -o doca -g doca "$state_dir"
  fi
  [[ -d "$state_dir" && $(stat -c %u "$state_dir") == "$(id -u doca)" ]] \
    || fail "The site directory is not owned by the doca service user."
}

install_renderers() {
  if [[ -f "$program/.renderers-ready" ]]; then return; fi
  apt-get -o Acquire::Retries=3 update 9>&-
  DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
    python3 python3-venv libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 \
    fonts-noto-cjk fonts-liberation \
    libreoffice-writer libreoffice-calc libreoffice-impress libreoffice-math 9>&-
  (
    umask 022
    python3 -m venv "$program/python"
    "$program/python/bin/python" -m pip install --no-cache-dir -r "$program/pdf-requirements.txt"
    "$program/python/bin/python" -c 'import weasyprint'
    /usr/bin/soffice --headless --version
  )
  touch "$program/.renderers-ready"
}

bootstrap_site() (
  cd "$program/app" || exit 1
  export DOCA_BOOTSTRAP_LOGIN="$admin_login" DOCA_BOOTSTRAP_PASSWORD="$admin_password"
  runuser -u doca -- "$program/bin/node" --env-file="$config_file" --import tsx \
    apps/server/src/bootstrap/native-install.ts bootstrap
)

initialize_admin() {
  if [[ -f "$program/.site-initialized" ]]; then return; fi
  if bootstrap_site; then
    touch "$program/.site-initialized"
    return
  else
    [[ $? == 3 ]] || fail "Site initialization failed."
  fi
  read_admin_credentials
  bootstrap_site
  touch "$program/.site-initialized"
}

start_service() {
  if [[ -e "$unit_file" || -L "$unit_file" ]]; then
    [[ ! -L "$unit_file" ]] && cmp -s -- "$program/$unit" "$unit_file" \
      || fail "Existing $unit_file requires review."
  else
    install -m 0644 "$program/$unit" "$unit_file"
  fi
  systemctl daemon-reload
  systemctl start "$unit" 9>&- || fail "Service start failed. See: sudo journalctl -u $unit"
  local host="${site_origin#*://}" response attempt
  for ((attempt=0; attempt<60; attempt++)); do
    if response=$(curl -q --noproxy '*' --fail --silent --max-time 2 \
        --header "Host: $host" "http://$listen_host:$listen_port/health") &&
      "$program/bin/node" -e '
        try {
          const health = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
          process.exitCode = Number(health.status !== "ok" || health.version !== process.argv[1]);
        } catch { process.exitCode = 1; }
      ' "${release_tag#v}" <<< "$response" &&
      systemctl is-active --quiet "$unit"; then
      systemctl enable "$unit"
      printf '\nDoca %s is running and enabled at boot.\nOpen %s\n' "$release_tag" "$site_origin"
      printf 'Status: sudo systemctl status %s\nLogs:   sudo journalctl -u %s -f\n' "$unit" "$unit"
      return
    fi
    sleep 1
  done
  fail "Service health verification failed. See: sudo journalctl -u $unit"
}

main() {
  local requested_origin= requested_locale= local_archive= admin_login= password_file= admin_password=
  parse_options "$@"
  preflight
  if [[ -e "$program" || -L "$program" ]]; then
    [[ -d "$program" && ! -L "$program" && -f "$program/.native-release" ]] \
      || fail "Existing path $program requires review."
    [[ $(cat "$program/.native-release") == "$release_tag" ]] \
      || fail "This installer can only resume the same native release."
  else
    stage_installation
  fi
  prepare_site
  install_renderers
  initialize_admin
  unset admin_password
  start_service
}

main "$@"
