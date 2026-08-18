#!/bin/sh

set -eu
umask 077

RELEASE_REF="${COMPOSEBASTION_RELEASE_REF:-v1.2.0}"
IMAGE_VERSION="${COMPOSEBASTION_IMAGE_VERSION:-1.2.0}"
INSTALL_DIRECTORY="${COMPOSEBASTION_INSTALL_DIR:-${HOME:?HOME is required}/composebastion}"
SECURE_COOKIES_VALUE="${COMPOSEBASTION_SECURE_COOKIES:-false}"
DOWNLOAD_BASE="${COMPOSEBASTION_DOWNLOAD_BASE:-https://raw.githubusercontent.com/composebastion-admin/composebastion/$RELEASE_REF}"

if [ "$#" -ne 0 ]; then
  printf '%s\n' 'Usage: curl -fsSL https://raw.githubusercontent.com/composebastion-admin/composebastion/main/install.sh | sh' >&2
  exit 64
fi

case "$SECURE_COOKIES_VALUE" in
  true|false) ;;
  *) printf '%s\n' 'COMPOSEBASTION_SECURE_COOKIES must be true or false.' >&2; exit 64 ;;
esac

for required_command in docker curl openssl sed; do
  if ! command -v "$required_command" >/dev/null 2>&1; then
    printf 'Required command is not installed: %s\n' "$required_command" >&2
    exit 1
  fi
done

if ! docker compose version >/dev/null 2>&1; then
  printf '%s\n' 'Docker Compose v2 is required.' >&2
  exit 1
fi

mkdir -p "$INSTALL_DIRECTORY"
cd "$INSTALL_DIRECTORY"

if [ -e .env ]; then
  printf 'ComposeBastion is already configured in %s. Existing installs are not overwritten.\n' "$INSTALL_DIRECTORY" >&2
  exit 1
fi

compose_temporary="$(mktemp "$INSTALL_DIRECTORY/docker-compose.image.yml.XXXXXX")"
cleanup() {
  rm -f -- "$compose_temporary"
  if [ -n "${environment_temporary:-}" ]; then
    rm -f -- "$environment_temporary" "$environment_temporary.configured"
  fi
}
trap cleanup EXIT HUP INT TERM

curl --fail --silent --show-error --location \
  "$DOWNLOAD_BASE/docker-compose.image.yml" \
  --output "$compose_temporary"
chmod 600 "$compose_temporary"
mv "$compose_temporary" docker-compose.image.yml

environment_temporary="$(mktemp "$INSTALL_DIRECTORY/.env.XXXXXX")"
curl --fail --silent --show-error --location \
  "$DOWNLOAD_BASE/.env.example" \
  --output "$environment_temporary"

app_secret="$(openssl rand -hex 48)"
postgres_password="$(openssl rand -hex 32)"
backup_directory="$INSTALL_DIRECTORY/backups"

sed \
  -e "s|^APP_SECRET=.*|APP_SECRET=$app_secret|" \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$postgres_password|" \
  -e 's|^DATABASE_URL=.*|DATABASE_URL=|' \
  -e "s|^COMPOSEBASTION_VERSION=.*|COMPOSEBASTION_VERSION=$IMAGE_VERSION|" \
  -e "s|^COMPOSEBASTION_BACKUP_DIR=.*|COMPOSEBASTION_BACKUP_DIR=$backup_directory|" \
  -e "s|^SECURE_COOKIES=.*|SECURE_COOKIES=$SECURE_COOKIES_VALUE|" \
  "$environment_temporary" > "$environment_temporary.configured"
mv "$environment_temporary.configured" "$environment_temporary"
chmod 600 "$environment_temporary"
mv "$environment_temporary" .env
unset app_secret postgres_password

mkdir -p backups
chmod 750 backups

docker compose --env-file .env -f docker-compose.image.yml pull
docker compose --env-file .env -f docker-compose.image.yml up -d
docker compose --env-file .env -f docker-compose.image.yml ps

printf '\nComposeBastion is starting at http://localhost:8080\n'
printf 'Install directory: %s\n' "$INSTALL_DIRECTORY"
