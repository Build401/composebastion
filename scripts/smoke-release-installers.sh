#!/usr/bin/env bash
set -euo pipefail
umask 077
manager_dir=/tmp/composebastion-release-smoke/manager
agent_dir=/tmp/composebastion-release-smoke/agent
cleanup() {
  if [ -f "${agent_dir}/.env" ]; then
    docker compose --env-file "${agent_dir}/.env" -f "${agent_dir}/agent-compose.yml" down -v --remove-orphans || true
  fi
  if [ -f "${manager_dir}/.env" ]; then
    docker compose --env-file "${manager_dir}/.env" -f "${manager_dir}/docker-compose.image.yml" down -v --remove-orphans || true
  fi
  if [ -n "${asset_server_pid:-}" ]; then kill "${asset_server_pid}" || true; fi
}
trap cleanup EXIT
python3 -m http.server 18765 --bind 127.0.0.1 --directory /tmp/release-assets >/tmp/release-assets-http.log 2>&1 &
asset_server_pid=$!
for _ in {1..20}; do curl -fsS http://127.0.0.1:18765/SHA256SUMS >/dev/null && break; sleep 1; done
curl -fsS http://127.0.0.1:18765/SHA256SUMS >/dev/null
COMPOSEBASTION_INSTALL_DIR="${manager_dir}" \
COMPOSEBASTION_HTTP_PORT=18080 \
COMPOSEBASTION_HTTP_BIND_ADDRESS=127.0.0.1 \
COMPOSEBASTION_SECURE_COOKIES=false \
sh /tmp/release-assets/composebastion-install.sh
test "$(stat -c '%a' "${manager_dir}/.env")" = 600
test "$(stat -c '%a' "${manager_dir}/docker-compose.image.yml")" = 600
test "$(stat -c '%a' "${manager_dir}/.composebastion-install-state")" = 600
test "$(stat -c '%a' "${manager_dir}/backups")" = 750
manager_secret="$(sed -n 's/^APP_SECRET=//p' "${manager_dir}/.env")"
manager_password="$(sed -n 's/^POSTGRES_PASSWORD=//p' "${manager_dir}/.env")"
COMPOSEBASTION_INSTALL_DIR="${manager_dir}" sh /tmp/release-assets/composebastion-install.sh
test "$(stat -c '%a' "${manager_dir}/backups")" = 750
test "$(sed -n 's/^APP_SECRET=//p' "${manager_dir}/.env")" = "${manager_secret}"
test "$(sed -n 's/^POSTGRES_PASSWORD=//p' "${manager_dir}/.env")" = "${manager_password}"
curl -fsS http://127.0.0.1:18080/api/health/ready >/dev/null
COMPOSEBASTION_AGENT_INSTALL_DIR="${agent_dir}" \
COMPOSEBASTION_AGENT_BIND_ADDRESS=127.0.0.1 \
COMPOSEBASTION_AGENT_PORT=18090 \
sh /tmp/release-assets/composebastion-agent-install.sh >/dev/null
test "$(stat -c '%a' "${agent_dir}/.env")" = 600
test "$(stat -c '%a' "${agent_dir}/agent-compose.yml")" = 600
test "$(stat -c '%a' "${agent_dir}/.composebastion-agent-install-state")" = 600
agent_token="$(sed -n 's/^AGENT_TOKEN=//p' "${agent_dir}/.env")"
agent_bind="$(sed -n 's/^COMPOSEBASTION_AGENT_BIND_ADDRESS=//p' "${agent_dir}/.env")"
agent_port="$(sed -n 's/^COMPOSEBASTION_AGENT_PORT=//p' "${agent_dir}/.env")"
COMPOSEBASTION_AGENT_INSTALL_DIR="${agent_dir}" sh /tmp/release-assets/composebastion-agent-install.sh
test "$(sed -n 's/^AGENT_TOKEN=//p' "${agent_dir}/.env")" = "${agent_token}"
test "$(sed -n 's/^COMPOSEBASTION_AGENT_BIND_ADDRESS=//p' "${agent_dir}/.env")" = "${agent_bind}"
test "$(sed -n 's/^COMPOSEBASTION_AGENT_PORT=//p' "${agent_dir}/.env")" = "${agent_port}"
curl -fsS -H "Authorization: Bearer ${agent_token}" http://127.0.0.1:18090/api/health | jq -e '.ok == true' >/dev/null
docker compose --env-file "${agent_dir}/.env" -f "${agent_dir}/agent-compose.yml" down -v --remove-orphans
docker compose --env-file "${manager_dir}/.env" -f "${manager_dir}/docker-compose.image.yml" down -v --remove-orphans
kill "${asset_server_pid}"
asset_server_pid=
trap - EXIT
