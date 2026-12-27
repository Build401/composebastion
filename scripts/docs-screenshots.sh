#!/usr/bin/env bash

set -euo pipefail

mode="${1:-}"
case "${mode}" in
  update|check) ;;
  *) echo "Usage: bash scripts/docs-screenshots.sh update|check" >&2; exit 64 ;;
esac

repository_root="$(git rev-parse --show-toplevel)"
screenshot_directory="${repository_root}/docs/assets/screenshots"
playwright_image="mcr.microsoft.com/playwright:v1.61.1-noble@sha256:5b8f294aff9041b7191c34a4bab3ac270157a28774d4b0660e9743297b697e48"
mount_mode=ro
playwright_arguments=(bash)
if [[ "${mode}" == update ]]; then
  mount_mode=rw
  playwright_arguments+=(--update-snapshots)
fi

docker run --rm --pull=always --ipc=host \
  --volume "${repository_root}:/source:ro" \
  --volume "${screenshot_directory}:/screenshots:${mount_mode}" \
  --workdir /tmp \
  --env CI=1 \
  --env DOCS_SCREENSHOT_DIR=/screenshots \
  --env DOCS_SCREENSHOT_MODE="${mode}" \
  --env COMPOSEBASTION_SCREENSHOT_UID="$(id -u)" \
  --env COMPOSEBASTION_SCREENSHOT_GID="$(id -g)" \
  "${playwright_image}" \
  bash -lc 'workspace="$(mktemp -d /tmp/composebastion.XXXXXX)" && export npm_config_cache="${workspace}/.npm-cache" && cd "${workspace}" && tar --exclude=.git --exclude=node_modules --exclude=coverage --exclude=test-results --exclude=dist -C /source -cf - . | tar -xf - && node scripts/bootstrap-npm.mjs && npm ci --engine-strict --strict-allow-scripts --dangerously-allow-all-scripts=false --ignore-scripts=false && result=0 && npm run screenshots:docs:direct -- "$@" || result=$?; if [[ "${DOCS_SCREENSHOT_MODE}" == update ]]; then chown -R "${COMPOSEBASTION_SCREENSHOT_UID}:${COMPOSEBASTION_SCREENSHOT_GID}" /screenshots; fi; exit "${result}"' \
  "${playwright_arguments[@]}"
