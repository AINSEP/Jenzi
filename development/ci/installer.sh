#!/usr/bin/env bash
set -euo pipefail
umask 022

# Build on the target Linux architecture. Electron and the native packages
# come from the checkout's locked installation.
output="$PWD/dist"
mkdir -p "$output"
export RUNNER_TEMP
RUNNER_TEMP=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/jenzi-deb.XXXXXXXX")
trap 'rm -rf -- "$RUNNER_TEMP"' EXIT
bash development/ci/package-desktop.sh
bash development/ci/debian.sh "$RUNNER_TEMP/jenzi-linux" "$output/jenzi.deb"
