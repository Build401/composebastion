#!/bin/sh

set -eu
umask 077

RELEASE_REF="${COMPOSEBASTION_RELEASE_REF:-v1.3.0}"
IMAGE_VERSION="${COMPOSEBASTION_AGENT_VERSION:-1.3.0}"
INSTALL_DIRECTORY="${COMPOSEBASTION_AGENT_INSTALL_DIR:-${HOME:?HOME is required}/composebastion-agent}"
BIND_VALUE="${COMPOSEBASTION_AGENT_BIND_ADDRESS:-}"
PORT_WAS_SET=0
[ "${COMPOSEBASTION_AGENT_PORT+x}" = x ] && PORT_WAS_SET=1
PORT_VALUE="${COMPOSEBASTION_AGENT_PORT:-8090}"
READ_RATE_VALUE="${AGENT_READ_RATE_LIMIT:-120}"
RUN_RATE_VALUE="${AGENT_RUN_RATE_LIMIT:-30}"
FILE_RATE_VALUE="${AGENT_FILE_RATE_LIMIT:-60}"
STREAM_RATE_VALUE="${AGENT_STREAM_RATE_LIMIT:-10}"
ROTATE_TOKEN="${COMPOSEBASTION_ROTATE_AGENT_TOKEN:-false}"
START_TIMEOUT_SECONDS="${COMPOSEBASTION_AGENT_START_TIMEOUT_SECONDS:-180}"
DOWNLOAD_BASE="${COMPOSEBASTION_DOWNLOAD_BASE:-https://github.com/Build401/composebastion/releases/download/$RELEASE_REF}"
INSTALLER_URL="https://github.com/Build401/composebastion/releases/download/$RELEASE_REF/composebastion-agent-install.sh"
COMPOSE_ASSET="agent-compose.image.yml"
COMPOSE_FILE="agent-compose.yml"
STATE_FILE=".composebastion-agent-install-state"

fail() {
  printf 'ComposeBastion agent installation failed: %s\n' "$1" >&2
  if [ -f "$INSTALL_DIRECTORY/.env" ]; then
    printf '\nThe agent configuration and token were preserved. Retry safely with:\n  curl -fsSL %s | COMPOSEBASTION_AGENT_INSTALL_DIR='"'"'%s'"'"' sh\n' "$INSTALLER_URL" "$INSTALL_DIRECTORY" >&2
    printf 'Inspect the agent with:\n  cd %s && docker compose --env-file .env -f %s ps\n' "$INSTALL_DIRECTORY" "$COMPOSE_FILE" >&2
    printf 'Recent logs:\n  cd %s && docker compose --env-file .env -f %s logs --tail=100 composebastion-agent\n' "$INSTALL_DIRECTORY" "$COMPOSE_FILE" >&2
  fi
  exit 1
}

valid_port() { case "$1" in ''|*[!0-9]*) return 1 ;; esac; [ "$1" -ge 1 ] 2>/dev/null && [ "$1" -le 65535 ] 2>/dev/null; }
valid_integer() { case "$1" in ''|*[!0-9]*) return 1 ;; esac; [ "$1" -ge 1 ] 2>/dev/null; }
valid_env_value() { case "$1" in ''|*[!A-Za-z0-9._:-]*) return 1 ;; esac; }
valid_secret() { [ "${#1}" -ge 24 ] && case "$1" in *[!A-Za-z0-9._~-]*) return 1 ;; *) return 0 ;; esac; }
valid_ipv4_address() {
  address=$1 previous_ifs=$IFS
  case "$address" in ''|*[!0-9.]*) return 1 ;; esac
  IFS=.
  # shellcheck disable=SC2086 # Intentional IPv4-octet splitting after the character allow-list.
  set -- $address
  IFS=$previous_ifs
  [ "$#" -eq 4 ] || return 1
  for octet do case "$octet" in ''|*[!0-9]*) return 1 ;; esac; [ "$octet" -le 255 ] 2>/dev/null || return 1; done
}
hash_file() { openssl dgst -sha256 "$1" | sed 's/^.*= //'; }
expected_hash() {
  expected=
  while read -r digest filename; do filename=${filename#\*}; if [ "$filename" = "$1" ]; then expected=$digest; break; fi; done < "$checksums_temporary"
  case "$expected" in ''|*[!0-9a-fA-F]*) return 1 ;; esac
  [ "${#expected}" -eq 64 ] || return 1
  printf '%s\n' "$expected"
}
verify_asset() { expected=$(expected_hash "$1") || fail "SHA256SUMS has no valid entry for $1."; [ "$(hash_file "$2")" = "$expected" ] || fail "checksum verification failed for $1."; }
read_environment_value() { sed -n "s/^$1=//p" .env | tail -n 1; }
replace_environment_value() {
  key=$1 value=$2
  environment_temporary=$(mktemp "$INSTALL_DIRECTORY/.env.XXXXXX")
  sed "s|^$key=.*|$key=$value|" .env > "$environment_temporary"
  chmod 600 "$environment_temporary"
  mv "$environment_temporary" .env
}
write_state() {
  state_temporary=$(mktemp "$INSTALL_DIRECTORY/$STATE_FILE.XXXXXX")
  compose_hash=$(hash_file "$COMPOSE_FILE")
  printf 'release=%s\nimage=%s\ncompose_sha256=%s\ntoken_pending=%s\nstage=%s\n' "$RELEASE_REF" "$IMAGE_VERSION" "$compose_hash" "$token_pending" "$1" > "$state_temporary"
  chmod 600 "$state_temporary"
  mv "$state_temporary" "$STATE_FILE"
  current_stage=$1
}

if [ "$#" -ne 0 ]; then printf 'Usage: curl -fsSL %s | COMPOSEBASTION_AGENT_BIND_ADDRESS=<trusted-LAN-address> sh\n' "$INSTALLER_URL" >&2; exit 64; fi
case "$ROTATE_TOKEN" in true|false) ;; *) printf '%s\n' 'COMPOSEBASTION_ROTATE_AGENT_TOKEN must be true or false.' >&2; exit 64 ;; esac
valid_port "$PORT_VALUE" || { printf '%s\n' 'COMPOSEBASTION_AGENT_PORT must be an integer from 1 to 65535.' >&2; exit 64; }
valid_integer "$START_TIMEOUT_SECONDS" || { printf '%s\n' 'COMPOSEBASTION_AGENT_START_TIMEOUT_SECONDS must be a positive integer.' >&2; exit 64; }
for rate_value in "$READ_RATE_VALUE" "$RUN_RATE_VALUE" "$FILE_RATE_VALUE" "$STREAM_RATE_VALUE"; do valid_integer "$rate_value" || { printf '%s\n' 'Agent rate limits must be positive integers.' >&2; exit 64; }; done
valid_env_value "$IMAGE_VERSION" || { printf '%s\n' 'COMPOSEBASTION_AGENT_VERSION contains unsupported characters.' >&2; exit 64; }
if [ -n "$BIND_VALUE" ]; then
  valid_env_value "$BIND_VALUE" || { printf '%s\n' 'COMPOSEBASTION_AGENT_BIND_ADDRESS contains unsupported characters.' >&2; exit 64; }
  valid_ipv4_address "$BIND_VALUE" || { printf '%s\n' 'COMPOSEBASTION_AGENT_BIND_ADDRESS must be a valid IPv4 address.' >&2; exit 64; }
  case "$BIND_VALUE" in 0.0.0.0|'::'|'[::]'|'*') printf '%s\n' 'The agent bind address must not be a wildcard.' >&2; exit 64 ;; esac
fi

for required_command in docker curl openssl sed tail mktemp; do command -v "$required_command" >/dev/null 2>&1 || { printf 'Required command is not installed: %s\n' "$required_command" >&2; exit 1; }; done
docker compose version >/dev/null 2>&1 || fail 'Docker Compose v2 is required.'
docker info >/dev/null 2>&1 || fail 'the Docker daemon is unavailable or the current user cannot access it.'

mkdir -p "$INSTALL_DIRECTORY"
chmod 700 "$INSTALL_DIRECTORY"
cd "$INSTALL_DIRECTORY"
download_directory=$(mktemp -d "$INSTALL_DIRECTORY/.agent-install-download.XXXXXX")
checksums_temporary="$download_directory/SHA256SUMS"
compose_temporary="$download_directory/$COMPOSE_ASSET"
cleanup() { rm -rf -- "$download_directory"; }
trap cleanup EXIT HUP INT TERM
curl --fail --silent --show-error --location "$DOWNLOAD_BASE/SHA256SUMS" --output "$checksums_temporary" || fail 'could not download SHA256SUMS.'
curl --fail --silent --show-error --location "$DOWNLOAD_BASE/$COMPOSE_ASSET" --output "$compose_temporary" || fail "could not download $COMPOSE_ASSET."
verify_asset "$COMPOSE_ASSET" "$compose_temporary"

current_stage=
managed_install=0
token_pending=none
if [ -f "$STATE_FILE" ]; then
  current_stage=$(sed -n 's/^stage=//p' "$STATE_FILE" | tail -n 1)
  managed_compose_hash=$(sed -n 's/^compose_sha256=//p' "$STATE_FILE" | tail -n 1)
  token_pending=$(sed -n 's/^token_pending=//p' "$STATE_FILE" | tail -n 1)
  case "$current_stage" in configured|pulled|started|ready) ;; *) fail 'the agent installer state file is invalid.' ;; esac
  case "$token_pending" in none|initial|rotated) ;; *) fail 'the agent installer state file has an invalid token disclosure flag.' ;; esac
  [ "${#managed_compose_hash}" -eq 64 ] || fail 'the agent installer state file has no valid Compose checksum.'
  managed_install=1
fi

if [ -f .env ]; then
  [ "$managed_install" -eq 1 ] || {
    [ -f "$COMPOSE_FILE" ] && [ "$(hash_file "$COMPOSE_FILE")" = "$(hash_file "$compose_temporary")" ] || fail 'the existing agent installation is not managed and its Compose file differs from this release.'
  }
  if [ "$managed_install" -eq 1 ]; then
    [ -f "$COMPOSE_FILE" ] && [ "$(hash_file "$COMPOSE_FILE")" = "$managed_compose_hash" ] || fail 'agent-compose.yml was customized and will not be overwritten.'
  fi
  installed_bind=$(read_environment_value COMPOSEBASTION_AGENT_BIND_ADDRESS)
  [ -n "$installed_bind" ] || fail 'the existing agent bind address is missing.'
  if [ -n "$BIND_VALUE" ] && [ "$BIND_VALUE" != "$installed_bind" ]; then fail 'the requested bind address differs from the persisted value; edit .env explicitly to change networking.'; fi
  installed_port=$(read_environment_value COMPOSEBASTION_AGENT_PORT)
  if [ "$PORT_WAS_SET" -eq 1 ] && [ "$PORT_VALUE" != "$installed_port" ]; then fail 'the requested agent port differs from the persisted value; edit .env explicitly to change networking.'; fi
  installed_token=$(read_environment_value AGENT_TOKEN)
  valid_secret "$installed_token" || fail 'the persisted agent token is missing, unsafe, or too short.'
  if [ "$ROTATE_TOKEN" = true ]; then
    new_token="${AGENT_TOKEN:-$(openssl rand -hex 32)}"
    valid_secret "$new_token" || fail 'AGENT_TOKEN must contain at least 24 URL-safe characters.'
    replace_environment_value AGENT_TOKEN "$new_token"
    installed_token=$new_token
    token_pending=rotated
    printf '%s\n' 'Agent token rotation is persisted. Update the manager-side credential after this agent is healthy.'
  elif [ -n "${AGENT_TOKEN:-}" ] && [ "$AGENT_TOKEN" != "$installed_token" ]; then
    fail 'AGENT_TOKEN differs from the persisted token; set COMPOSEBASTION_ROTATE_AGENT_TOKEN=true for intentional rotation.'
  fi
  replace_environment_value COMPOSEBASTION_AGENT_VERSION "$IMAGE_VERSION"
  if [ "$managed_install" -eq 1 ]; then
    mv "$compose_temporary" "$COMPOSE_FILE"
    chmod 600 "$COMPOSE_FILE"
  fi
  write_state configured
else
  [ "$managed_install" -eq 0 ] || fail '.env is missing from a managed agent installation; restore it before continuing.'
  [ -n "$BIND_VALUE" ] || { printf '%s\n' 'COMPOSEBASTION_AGENT_BIND_ADDRESS is required for the first installation.' >&2; exit 64; }
  if [ -e "$COMPOSE_FILE" ] && [ "$(hash_file "$COMPOSE_FILE")" != "$(hash_file "$compose_temporary")" ]; then fail "$COMPOSE_FILE already exists and differs from the signed release asset."; fi
  installed_token="${AGENT_TOKEN:-$(openssl rand -hex 32)}"
  valid_secret "$installed_token" || fail 'AGENT_TOKEN must contain at least 24 URL-safe characters.'
  environment_temporary=$(mktemp "$INSTALL_DIRECTORY/.env.XXXXXX")
  {
    printf 'COMPOSEBASTION_AGENT_VERSION=%s\n' "$IMAGE_VERSION"
    printf 'COMPOSEBASTION_AGENT_BIND_ADDRESS=%s\n' "$BIND_VALUE"
    printf 'COMPOSEBASTION_AGENT_PORT=%s\n' "$PORT_VALUE"
    printf 'AGENT_TOKEN=%s\n' "$installed_token"
    printf 'AGENT_READ_RATE_LIMIT=%s\n' "$READ_RATE_VALUE"
    printf 'AGENT_RUN_RATE_LIMIT=%s\n' "$RUN_RATE_VALUE"
    printf 'AGENT_FILE_RATE_LIMIT=%s\n' "$FILE_RATE_VALUE"
    printf 'AGENT_STREAM_RATE_LIMIT=%s\n' "$STREAM_RATE_VALUE"
  } > "$environment_temporary"
  chmod 600 "$environment_temporary"
  mv "$environment_temporary" .env
  if [ ! -f "$COMPOSE_FILE" ]; then mv "$compose_temporary" "$COMPOSE_FILE"; fi
  chmod 600 "$COMPOSE_FILE"
  token_pending=initial
  write_state configured
fi

installed_bind=$(read_environment_value COMPOSEBASTION_AGENT_BIND_ADDRESS)
installed_port=$(read_environment_value COMPOSEBASTION_AGENT_PORT)
installed_token=$(read_environment_value AGENT_TOKEN)
installed_read_rate=$(read_environment_value AGENT_READ_RATE_LIMIT)
installed_run_rate=$(read_environment_value AGENT_RUN_RATE_LIMIT)
installed_file_rate=$(read_environment_value AGENT_FILE_RATE_LIMIT)
installed_stream_rate=$(read_environment_value AGENT_STREAM_RATE_LIMIT)
valid_ipv4_address "$installed_bind" || fail 'the persisted agent bind address is not a valid IPv4 address.'
case "$installed_bind" in 0.0.0.0|'::'|'[::]'|'*') fail 'the persisted agent bind address must not be a wildcard.' ;; esac
valid_port "$installed_port" || fail 'the persisted agent port is invalid.'
valid_secret "$installed_token" || fail 'the persisted agent token is missing, unsafe, or too short.'
for rate_value in "$installed_read_rate" "$installed_run_rate" "$installed_file_rate" "$installed_stream_rate"; do valid_integer "$rate_value" || fail 'a persisted agent rate limit is invalid.'; done
chmod 600 .env "$COMPOSE_FILE" "$STATE_FILE"

if [ "$current_stage" = configured ]; then docker compose --env-file .env -f "$COMPOSE_FILE" pull || fail 'agent image pull failed. Check GHCR package read access and run docker login ghcr.io before retrying.'; write_state pulled; fi
if [ "$current_stage" = pulled ] || [ "$current_stage" = started ] || [ "$current_stage" = ready ]; then docker compose --env-file .env -f "$COMPOSE_FILE" up -d || fail 'agent startup failed.'; write_state started; fi

deadline=$(( $(date +%s) + START_TIMEOUT_SECONDS ))
while :; do
  health_payload=$(curl --fail --silent --show-error --header "Authorization: Bearer $installed_token" "http://$installed_bind:$installed_port/api/health" 2>/dev/null || true)
  case "$health_payload" in *'"ok":true'*|*'"ok": true'*) break ;; esac
  [ "$(date +%s)" -lt "$deadline" ] || fail "the authenticated health endpoint did not become healthy within ${START_TIMEOUT_SECONDS}s."
  sleep 2
done
write_state ready
docker compose --env-file .env -f "$COMPOSE_FILE" ps

printf '\nComposeBastion agent %s is ready at http://%s:%s.\n' "$IMAGE_VERSION" "$installed_bind" "$installed_port"
printf 'Install directory: %s\n' "$INSTALL_DIRECTORY"
if [ "$token_pending" != none ]; then
  printf '\nAgent token (copy this into the ComposeBastion host settings):\n%s\n' "$installed_token"
  if [ "$token_pending" = rotated ]; then printf 'This token was rotated; update the manager before its next agent request.\n'; fi
  token_pending=none
  write_state ready
fi
