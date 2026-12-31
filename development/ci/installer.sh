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
resources="$RUNNER_TEMP/jenzi-linux/resources"
install -m 644 apps/shell/app-update.yml "$resources/app-update.yml"
printf 'deb\n' > "$resources/package-type"
bash development/ci/debian.sh "$RUNNER_TEMP/jenzi-linux" "$output/jenzi.deb"

# Use the final Debian archive, including its control data, for the release checksum.
version=$(dpkg-deb -f "$output/jenzi.deb" Version)
size=$(stat -c %s "$output/jenzi.deb")
checksum=$(openssl dgst -sha512 -binary "$output/jenzi.deb" | base64 -w0)
cat > "$output/latest-linux.yml" <<FEED
version: "$version"
files:
  - url: jenzi.deb
    sha512: $checksum
    size: $size
path: jenzi.deb
sha512: $checksum
releaseDate: "$(date -u +%FT%TZ)"
FEED
