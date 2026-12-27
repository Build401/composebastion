#!/bin/sh

set -eu
umask 077

RELEASE_REF="${COMPOSEBASTION_RELEASE_REF:-v1.3.0}"
IMAGE_VERSION="${COMPOSEBASTION_IMAGE_VERSION:-1.3.0}"
INSTALL_DIRECTORY="${COMPOSEBASTION_INSTALL_DIR:-${HOME:?HOME is required}/composebastion}"
HTTP_PORT_WAS_SET=0
HTTP_BIND_WAS_SET=0
SECURE_COOKIES_WAS_SET=0
[ "${COMPOSEBASTION_HTTP_PORT+x}" = x ] && HTTP_PORT_WAS_SET=1
[ "${COMPOSEBASTION_HTTP_BIND_ADDRESS+x}" = x ] && HTTP_BIND_WAS_SET=1
[ "${COMPOSEBASTION_SECURE_COOKIES+x}" = x ] && SECURE_COOKIES_WAS_SET=1
HTTP_PORT_VALUE="${COMPOSEBASTION_HTTP_PORT:-8080}"
HTTP_BIND_VALUE="${COMPOSEBASTION_HTTP_BIND_ADDRESS:-0.0.0.0}"
SECURE_COOKIES_VALUE="${COMPOSEBASTION_SECURE_COOKIES:-false}"
START_TIMEOUT_SECONDS="${COMPOSEBASTION_START_TIMEOUT_SECONDS:-180}"
DOWNLOAD_BASE="${COMPOSEBASTION_DOWNLOAD_BASE:-https://github.com/Build401/composebastion/releases/download/$RELEASE_REF}"
INSTALLER_URL="https://github.com/Build401/composebastion/releases/download/$RELEASE_REF/composebastion-install.sh"
COMPOSE_FILE="docker-compose.image.yml"
ENVIRONMENT_ASSET="composebastion.env.example"
STATE_FILE=".composebastion-install-state"

fail() {
  printf 'ComposeBastion installation failed: %s\n' "$1" >&2
  if [ -f "$INSTALL_DIRECTORY/.env" ]; then
    printf '\nThe generated configuration was preserved. Retry safely with:\n  curl -fsSL %s | COMPOSEBASTION_INSTALL_DIR='"'"'%s'"'"' sh\n' "$INSTALLER_URL" "$INSTALL_DIRECTORY" >&2
    printf 'Inspect the stack with:\n  cd %s && docker compose --env-file .env -f %s ps\n' "$INSTALL_DIRECTORY" "$COMPOSE_FILE" >&2
    printf 'Recent logs:\n  cd %s && docker compose --env-file .env -f %s logs --tail=100 app worker postgres\n' "$INSTALL_DIRECTORY" "$COMPOSE_FILE" >&2
  fi
  exit 1
}

valid_port() {
  case "$1" in ''|*[!0-9]*) return 1 ;; esac
  [ "$1" -ge 1 ] 2>/dev/null && [ "$1" -le 65535 ] 2>/dev/null
}

valid_integer() {
  case "$1" in ''|*[!0-9]*) return 1 ;; esac
  [ "$1" -ge 1 ] 2>/dev/null
}

valid_env_value() {
  case "$1" in ''|*[!A-Za-z0-9._:-]*) return 1 ;; esac
}

valid_ipv4_address() {
  address=$1
  previous_ifs=$IFS
  IFS=.
  # shellcheck disable=SC2086 # Intentional IPv4-octet splitting after the character allow-list.
  set -- $address
  IFS=$previous_ifs
  [ "$#" -eq 4 ] || return 1
  for octet do
    case "$octet" in ''|*[!0-9]*) return 1 ;; esac
    [ "$octet" -le 255 ] 2>/dev/null || return 1
  done
}

hash_file() {
  openssl dgst -sha256 "$1" | sed 's/^.*= //'
}

expected_hash() {
  expected=
  while read -r digest filename; do
    filename=${filename#\*}
    if [ "$filename" = "$1" ]; then expected=$digest; break; fi
  done < "$checksums_temporary"
  case "$expected" in ''|*[!0-9a-fA-F]*) return 1 ;; esac
  [ "${#expected}" -eq 64 ] || return 1
  printf '%s\n' "$expected"
}

verify_asset() {
  expected=$(expected_hash "$1") || fail "SHA256SUMS has no valid entry for $1."
  actual=$(hash_file "$2")
  [ "$actual" = "$expected" ] || fail "checksum verification failed for $1."
}

read_environment_value() {
  sed -n "s/^$1=//p" .env | tail -n 1
}

write_state() {
  state_temporary=$(mktemp "$INSTALL_DIRECTORY/$STATE_FILE.XXXXXX")
  printf 'release=%s\nimage=%s\nstage=%s\n' "$RELEASE_REF" "$IMAGE_VERSION" "$1" > "$state_temporary"
  chmod 600 "$state_temporary"
  mv "$state_temporary" "$STATE_FILE"
  current_stage=$1
}

if [ "$#" -ne 0 ]; then
  printf 'Usage: curl -fsSL %s | sh\n' "$INSTALLER_URL" >&2
  exit 64
fi

case "$SECURE_COOKIES_VALUE" in true|false) ;; *) printf '%s\n' 'COMPOSEBASTION_SECURE_COOKIES must be true or false.' >&2; exit 64 ;; esac
valid_port "$HTTP_PORT_VALUE" || { printf '%s\n' 'COMPOSEBASTION_HTTP_PORT must be an integer from 1 to 65535.' >&2; exit 64; }
valid_integer "$START_TIMEOUT_SECONDS" || { printf '%s\n' 'COMPOSEBASTION_START_TIMEOUT_SECONDS must be a positive integer.' >&2; exit 64; }
valid_env_value "$HTTP_BIND_VALUE" || { printf '%s\n' 'COMPOSEBASTION_HTTP_BIND_ADDRESS contains unsupported characters.' >&2; exit 64; }
valid_ipv4_address "$HTTP_BIND_VALUE" || { printf '%s\n' 'COMPOSEBASTION_HTTP_BIND_ADDRESS must be a valid IPv4 address.' >&2; exit 64; }

for required_command in docker curl openssl sed tail mktemp stat; do
  command -v "$required_command" >/dev/null 2>&1 || { printf 'Required command is not installed: %s\n' "$required_command" >&2; exit 1; }
done
docker compose version >/dev/null 2>&1 || fail 'Docker Compose v2 is required.'
docker info >/dev/null 2>&1 || fail 'the Docker daemon is unavailable or the current user cannot access it.'

mkdir -p "$INSTALL_DIRECTORY"
chmod 700 "$INSTALL_DIRECTORY"
cd "$INSTALL_DIRECTORY"

download_directory=$(mktemp -d "$INSTALL_DIRECTORY/.install-download.XXXXXX")
checksums_temporary="$download_directory/SHA256SUMS"
compose_temporary="$download_directory/$COMPOSE_FILE"
environment_template="$download_directory/$ENVIRONMENT_ASSET"
cleanup() { rm -rf -- "$download_directory"; }
trap cleanup EXIT HUP INT TERM

curl --fail --silent --show-error --location "$DOWNLOAD_BASE/SHA256SUMS" --output "$checksums_temporary" || fail 'could not download SHA256SUMS.'
curl --fail --silent --show-error --location "$DOWNLOAD_BASE/$COMPOSE_FILE" --output "$compose_temporary" || fail "could not download $COMPOSE_FILE."
curl --fail --silent --show-error --location "$DOWNLOAD_BASE/$ENVIRONMENT_ASSET" --output "$environment_template" || fail "could not download $ENVIRONMENT_ASSET."
verify_asset "$COMPOSE_FILE" "$compose_temporary"
verify_asset "$ENVIRONMENT_ASSET" "$environment_template"

current_stage=
managed_install=0
if [ -f "$STATE_FILE" ]; then
  state_release=$(sed -n 's/^release=//p' "$STATE_FILE" | tail -n 1)
  state_image=$(sed -n 's/^image=//p' "$STATE_FILE" | tail -n 1)
  current_stage=$(sed -n 's/^stage=//p' "$STATE_FILE" | tail -n 1)
  [ "$state_release" = "$RELEASE_REF" ] && [ "$state_image" = "$IMAGE_VERSION" ] || fail "this directory is managed by release ${state_release:-unknown} (${state_image:-unknown}); use the upgrade guide instead of the installer."
  case "$current_stage" in configured|pulled|started|ready) ;; *) fail 'the installer state file is invalid.' ;; esac
  managed_install=1
fi

if [ -f .env ]; then
  installed_version=$(read_environment_value COMPOSEBASTION_VERSION)
  [ "$installed_version" = "$IMAGE_VERSION" ] || fail "the existing environment uses version ${installed_version:-unknown}; use the upgrade guide instead of the installer."
  [ -f "$COMPOSE_FILE" ] || fail "$COMPOSE_FILE is missing from the existing installation; use the upgrade guide to repair it."
  [ "$(hash_file "$COMPOSE_FILE")" = "$(hash_file "$compose_temporary")" ] || fail "$COMPOSE_FILE was customized and will not be overwritten."
  if [ "$managed_install" -eq 0 ]; then
    write_state configured
    printf 'Adopted a matching partial v%s installation without replacing its secrets.\n' "$IMAGE_VERSION"
  fi
else
  [ "$managed_install" -eq 0 ] || fail '.env is missing from a managed installation; restore it from backup before continuing.'
  if [ -e "$COMPOSE_FILE" ] && [ "$(hash_file "$COMPOSE_FILE")" != "$(hash_file "$compose_temporary")" ]; then
    fail "$COMPOSE_FILE already exists and differs from the signed release asset."
  fi
  environment_temporary=$(mktemp "$INSTALL_DIRECTORY/.env.XXXXXX")
  app_secret=$(openssl rand -hex 48)
  postgres_password=$(openssl rand -hex 32)
  backup_directory="$INSTALL_DIRECTORY/backups"
  sed \
    -e "s|^APP_SECRET=.*|APP_SECRET=$app_secret|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$postgres_password|" \
    -e 's|^DATABASE_URL=.*|DATABASE_URL=|' \
    -e "s|^COMPOSEBASTION_VERSION=.*|COMPOSEBASTION_VERSION=$IMAGE_VERSION|" \
    -e "s|^COMPOSEBASTION_HTTP_PORT=.*|COMPOSEBASTION_HTTP_PORT=$HTTP_PORT_VALUE|" \
    -e "s|^COMPOSEBASTION_HTTP_BIND_ADDRESS=.*|COMPOSEBASTION_HTTP_BIND_ADDRESS=$HTTP_BIND_VALUE|" \
    -e "s|^COMPOSEBASTION_BACKUP_DIR=.*|COMPOSEBASTION_BACKUP_DIR=$backup_directory|" \
    -e "s|^SECURE_COOKIES=.*|SECURE_COOKIES=$SECURE_COOKIES_VALUE|" \
    "$environment_template" > "$environment_temporary.configured"
  mv "$environment_temporary.configured" "$environment_temporary"
  chmod 600 "$environment_temporary"
  if [ ! -f "$COMPOSE_FILE" ]; then mv "$compose_temporary" "$COMPOSE_FILE"; fi
  chmod 600 "$COMPOSE_FILE"
  mv "$environment_temporary" .env
  unset app_secret postgres_password
  write_state configured
fi

installed_secret=$(read_environment_value APP_SECRET)
installed_postgres_password=$(read_environment_value POSTGRES_PASSWORD)
installed_port=$(read_environment_value COMPOSEBASTION_HTTP_PORT)
installed_bind=$(read_environment_value COMPOSEBASTION_HTTP_BIND_ADDRESS)
installed_secure_cookies=$(read_environment_value SECURE_COOKIES)
[ "${#installed_secret}" -ge 32 ] || fail 'APP_SECRET is missing or shorter than 32 characters.'
[ -n "$installed_postgres_password" ] || fail 'POSTGRES_PASSWORD is missing.'
valid_port "$installed_port" || fail 'the persisted COMPOSEBASTION_HTTP_PORT is invalid.'
valid_env_value "$installed_bind" || fail 'the persisted COMPOSEBASTION_HTTP_BIND_ADDRESS is invalid.'
valid_ipv4_address "$installed_bind" || fail 'the persisted COMPOSEBASTION_HTTP_BIND_ADDRESS is not a valid IPv4 address.'
case "$installed_secure_cookies" in true|false) ;; *) fail 'the persisted SECURE_COOKIES value is invalid.' ;; esac
[ "$HTTP_PORT_WAS_SET" -eq 0 ] || [ "$HTTP_PORT_VALUE" = "$installed_port" ] || fail 'the requested HTTP port differs from the persisted value; edit .env explicitly to change networking.'
[ "$HTTP_BIND_WAS_SET" -eq 0 ] || [ "$HTTP_BIND_VALUE" = "$installed_bind" ] || fail 'the requested bind address differs from the persisted value; edit .env explicitly to change networking.'
[ "$SECURE_COOKIES_WAS_SET" -eq 0 ] || [ "$SECURE_COOKIES_VALUE" = "$installed_secure_cookies" ] || fail 'the requested secure-cookie setting differs from the persisted value; edit .env explicitly to change it.'
chmod 600 .env "$COMPOSE_FILE" "$STATE_FILE"
# storage-init transfers ownership to the runtime UID. A retry may inspect
# the directory but cannot chmod it, even to reapply the existing mode.
[ ! -L backups ] || fail 'the backup directory must not be a symbolic link.'
if [ ! -e backups ]; then
  mkdir -m 750 backups || fail 'could not create the backup directory.'
fi
[ -d backups ] || fail 'the backup directory is not a directory.'
backup_mode=$(stat -c '%a' backups 2>/dev/null || stat -f '%Lp' backups) || fail 'could not verify backup directory permissions.'
if [ "$backup_mode" != 750 ]; then
  chmod 750 backups || fail 'could not enforce backup directory mode 0750.'
fi

if [ "$current_stage" = configured ]; then
  docker compose --env-file .env -f "$COMPOSE_FILE" pull || fail 'container image pull failed. Check GHCR package read access and run docker login ghcr.io before retrying.'
  write_state pulled
fi
if [ "$current_stage" = pulled ] || [ "$current_stage" = started ] || [ "$current_stage" = ready ]; then
  docker compose --env-file .env -f "$COMPOSE_FILE" up -d || fail 'container startup failed.'
  write_state started
fi

case "$installed_bind" in 0.0.0.0|'::'|'[::]') health_host=127.0.0.1 ;; *) health_host=$installed_bind ;; esac
deadline=$(( $(date +%s) + START_TIMEOUT_SECONDS ))
while ! curl --fail --silent --show-error "http://$health_host:$installed_port/api/health/ready" >/dev/null 2>&1; do
  [ "$(date +%s)" -lt "$deadline" ] || fail "the readiness endpoint did not become healthy within ${START_TIMEOUT_SECONDS}s."
  sleep 2
done
write_state ready
docker compose --env-file .env -f "$COMPOSE_FILE" ps

printf '\nComposeBastion v%s is ready.\n' "$IMAGE_VERSION"
printf 'Same machine: http://localhost:%s\n' "$installed_port"
case "$installed_bind" in
  127.*) printf 'Remote access: disabled by the loopback bind address. Use the configured reverse proxy.\n' ;;
  *) printf 'Another machine: http://<Docker-host-IP>:%s\n' "$installed_port" ;;
esac
printf 'Install directory: %s\n' "$INSTALL_DIRECTORY"
