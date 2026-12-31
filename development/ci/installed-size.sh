#!/usr/bin/env bash
set -euo pipefail

# Report the whole installation, including Electron, the launcher and icons.
cd "$1"
echo "Installed size (apparent KiB)"
du -sk --apparent-size opt usr | awk '{size += $1} END {print size}'
echo "Ten largest installed files (bytes)"
find opt usr -type f -printf '%s\t%p\n' | LC_ALL=C sort -nr | sed -n '1,10p'
